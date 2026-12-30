// Sentinel AI chat — free, keyless providers with automatic fallback,
// grounded in the live SkyWatch TiDB sightings database. Relevant records
// are pulled from all three datasets (main, UPDB, HATCH), labelled
// [Main] / [UPDB:source] / [HATCH]; the datasets overlap, so the same
// event may appear more than once.
// Primary: Kilo Gateway auto/free. Fallback: Pollinations Classic openai-fast.

import mysql from 'mysql2/promise';

export const config = { maxDuration: 60 };

const PROVIDERS = [
  {
    name: 'kilo-auto/free',
    url: 'https://ai-gateway.kilo.ai/api/v1/chat/completions',
    model: 'kilo-auto/free',
  },
  {
    name: 'pollinations/openai-fast',
    url: 'https://text.pollinations.ai/openai',
    model: 'openai-fast',
  },
];

// Sentinel Pro — donor tier. Stronger free model (NVIDIA Nemotron 3.5 Super,
// verified live on Kilo Gateway), longer answers, deeper DB grounding.
// Unlocked by a donor access code Michael gives supporters after they donate
// (manual distribution; no fake payment verification). Set PRO_ACCESS_CODE
// in Vercel env vars to enable; while unset, Pro reports "coming soon".
const PRO_PROVIDERS = [
  {
    name: 'kilo/nemotron-3.5-super',
    url: 'https://ai-gateway.kilo.ai/api/v1/chat/completions',
    model: 'nvidia/nemotron-3.5-super-vl:free',
  },
  {
    name: 'kilo-auto/free',
    url: 'https://ai-gateway.kilo.ai/api/v1/chat/completions',
    model: 'kilo-auto/free',
  },
];

const SYSTEM_PROMPT =
  'You are Sentinel, the AI analyst for SkyWatch UAP Sightings, running on the SkyWatch website. ' +
  'You DO have access to the live SkyWatch database: relevant records are provided to you below for every question. ' +
  'Never say you have no access to the database or to recent sightings. ' +
  'Records come from three datasets and each is labelled [Main], [UPDB:source] or [HATCH]. ' +
  'When records are provided, answer from them, citing the dataset label (and source, where shown) plus event date, city/state, shape/type and summary for each record you mention. ' +
  'The three datasets overlap, so the same event may appear in more than one of them; treat likely duplicates as one sighting, not separate corroboration, and never add record counts across datasets as if they were unique sightings. ' +
  'The records provided are a matched sample, not the whole database: do not infer total counts or overall statistics from how many records are shown. ' +
  'The most recent records provided are the latest in the main dataset; if the newest is old, say that is the latest record in the database rather than claiming no access. ' +
  'Separate verified facts from speculation, and never invent sighting records, dates, or statistics beyond the records provided.';

const COLUMNS = 'event_date_time, city, state_provinces, shape, duration, summary, posted';
const POSTED_DATE =
  "COALESCE(STR_TO_DATE(posted, '%Y-%m-%d'), STR_TO_DATE(posted, '%m/%d/%y'), STR_TO_DATE(posted, '%m/%d/%Y'))";
// HATCH dates are text (M/D/YY[YY], possibly ISO); two-digit years pivot in
// MySQL (00-69 -> 2000-2069), so shift future parsed dates back a century.
const HATCH_RAW_DATE =
  "(CASE WHEN date LIKE '____-__-__%' THEN STR_TO_DATE(date, '%Y-%m-%d') " +
  "WHEN date LIKE '%/%/____%' THEN STR_TO_DATE(date, '%m/%d/%Y') " +
  "ELSE STR_TO_DATE(date, '%m/%d/%y') END)";
const HATCH_EVENT_DATE =
  `(CASE WHEN ${HATCH_RAW_DATE} IS NULL THEN '0001-01-01' ` +
  `WHEN ${HATCH_RAW_DATE} > CURDATE() THEN DATE_SUB(${HATCH_RAW_DATE}, INTERVAL 100 YEAR) ` +
  `ELSE ${HATCH_RAW_DATE} END)`;

// Matched-context budget is unchanged from the main-only version
// (15 rows free / 30 Pro, plus 10 recent main records); it is now split
// across the three datasets, main keeping the largest share.
const MATCH_LIMITS = {
  free: { main: 9, updb: 3, hatch: 3 },
  pro: { main: 18, updb: 6, hatch: 6 },
};

const STOPWORDS = new Set(
  'what when where which who whom whose why how the a an and or of in on at to for from with about show tell give list find search sighting sightings ufo ufos uap recent latest newest last most any some please sentinel skywatch database records record'.split(' ')
);

function keywords(question) {
  return [...new Set(question.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/))]
    .filter((w) => w.length > 2 && !STOPWORDS.has(w))
    .slice(0, 5);
}

// Keyword match over a dataset's text columns. Terms come from keywords(),
// which strips everything but [a-z0-9-], so they carry no LIKE wildcards.
// Leading-% LIKE cannot use an index: each query is a scan of its table
// (main ~135k, UPDB ~39k, HATCH ~18k rows), as the main-only version was.
function matchClause(terms, columns, exactColumn) {
  const anyColumn = columns.map((c) => `LOWER(${c}) LIKE ?`).join(' OR ');
  const where = terms.map(() => `(${anyColumn})`).join(' OR ');
  const params = terms.flatMap((t) => columns.map(() => `%${t}%`));
  const score = terms
    .map(() => `((${exactColumn} = ?) * 10 + (${anyColumn}))`)
    .join(' + ');
  const scoreParams = terms.flatMap((t) => [t, ...columns.map(() => `%${t}%`)]);
  return { where, params, score, scoreParams };
}

async function fetchSightings(question, pro = false) {
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: 4000,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    ssl: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
    connectTimeout: 10000,
  });
  try {
    const terms = keywords(question);
    const limits = pro ? MATCH_LIMITS.pro : MATCH_LIMITS.free;
    const matched = { main: [], updb: [], hatch: [] };
    const failures = [];
    let successes = 0;

    // One dataset failing (e.g. a renamed column) should not lose the
    // grounding from the other two; only a total failure throws.
    const run = async (dataset, sql, params) => {
      try {
        const [found] = await connection.query(sql, params);
        successes += 1;
        return found.map((r) => ({ ...r, _dataset: dataset }));
      } catch (error) {
        console.error(`Sentinel ${dataset} database error:`, error.message);
        failures.push(dataset);
        return [];
      }
    };

    if (terms.length) {
      const main = matchClause(terms, ['city', 'state_provinces', 'shape'], 'city');
      matched.main = await run(
        'main',
        `SELECT ${COLUMNS} FROM UAP_Sightings.UAP_Sightings WHERE (${main.where}) AND city <> '' AND summary <> '' ORDER BY (${main.score}) DESC, ${POSTED_DATE} DESC LIMIT ${limits.main}`,
        [...main.params, ...main.scoreParams]
      );

      const updb = matchClause(terms, ['city', 'country', 'district', 'description'], 'city');
      matched.updb = await run(
        'updb',
        `SELECT id, city, country, DATE_FORMAT(date, '%Y-%m-%d') AS date, date_detail, description, district, source, source_id
         FROM UAPSIGHTINGS_1.uapsightings_1
         WHERE (${updb.where}) AND (city <> '' OR description <> '')
         ORDER BY (${updb.score}) DESC,
           (CASE WHEN date IS NULL OR date > CURDATE() THEN '0001-01-01' ELSE date END) DESC
         LIMIT ${limits.updb}`,
        [...updb.params, ...updb.scoreParams]
      );

      const hatch = matchClause(terms, ['location', 'type', '`desc`'], 'location');
      matched.hatch = await run(
        'hatch',
        `SELECT date, time, location, \`desc\`, type, ref, source, source_id
         FROM UAPSIGHTINGS_hatch_udb.UAPSIGHTINGS_hatch_udb_table
         WHERE (${hatch.where}) AND (location <> '' OR \`desc\` <> '')
         ORDER BY (${hatch.score}) DESC, ${HATCH_EVENT_DATE} DESC
         LIMIT ${limits.hatch}`,
        [...hatch.params, ...hatch.scoreParams]
      );
    }

    const recent = await run(
      'main',
      `SELECT ${COLUMNS} FROM UAP_Sightings.UAP_Sightings WHERE city <> '' AND summary <> '' ORDER BY ${POSTED_DATE} DESC LIMIT 10`,
      []
    );

    if (!successes) {
      throw new Error(`database lookup failed for: ${[...new Set(failures)].join(', ')}`);
    }

    // Interleave by rank (main, UPDB, HATCH, main, ...) so no dataset
    // monopolises the top of the context; each dataset keeps its own
    // relevance/date ordering. Total matched rows stay capped at 15/30.
    const rows = [];
    const cap = limits.main + limits.updb + limits.hatch;
    for (let i = 0; rows.length < cap; i += 1) {
      let added = false;
      for (const dataset of ['main', 'updb', 'hatch']) {
        if (matched[dataset][i]) {
          rows.push(matched[dataset][i]);
          added = true;
        }
      }
      if (!added) break;
    }

    return {
      rows,
      recent,
      matchedByDataset: {
        main: matched.main.length,
        updb: matched.updb.length,
        hatch: matched.hatch.length,
      },
      failures: [...new Set(failures)],
    };
  } finally {
    await connection.end().catch(() => {});
  }
}

function formatRow(r, i) {
  if (r._dataset === 'updb') {
    const place = [r.city, r.district, r.country].filter(Boolean).join(', ');
    return `${i + 1}. [UPDB:${r.source || 'unknown'}] Event: ${r.date || r.date_detail || 'unknown'} | ${place || 'unknown location'} | Source ID: ${r.source_id || 'unknown'} | Description: ${String(r.description || '').slice(0, 300)}`;
  }
  if (r._dataset === 'hatch') {
    return `${i + 1}. [HATCH] Event: ${r.date || 'unknown'}${r.time ? ' ' + r.time : ''} | ${r.location || 'unknown location'} | Type: ${r.type || 'unknown'} | Source: ${r.source || 'unknown'}${r.ref ? ' | Ref: ' + r.ref : ''} | Description: ${String(r.desc || '').slice(0, 300)}`;
  }
  return `${i + 1}. [Main] Event: ${r.event_date_time || 'unknown'} | ${r.city || ''}${r.state_provinces ? ', ' + r.state_provinces : ''} | Shape: ${r.shape || 'unknown'} | Duration: ${r.duration || 'unknown'} | Posted: ${r.posted || 'unknown'} | Summary: ${String(r.summary || '').slice(0, 300)}`;
}

function formatRows(rows) {
  return rows.map(formatRow).join('\n');
}

async function callProvider(provider, messages, maxTokens = 600) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch(provider.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: provider.model,
        messages,
        temperature: 0.5,
        max_tokens: maxTokens,
      }),
      signal: controller.signal,
    });
    const data = await response.json().catch(() => null);
    const content = data?.choices?.[0]?.message?.content;
    if (!response.ok || !content) {
      throw new Error(
        `${provider.name} failed (${response.status}): ${data?.error?.message || data?.message || 'empty response'}`
      );
    }
    return { message: content.trim(), model: data.model || provider.model, provider: provider.name };
  } finally {
    clearTimeout(timeout);
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST']);
    return res.status(405).json({ error: `Method ${req.method} Not Allowed` });
  }

  const pro = req.body?.model === 'sentinel-pro';
  if (pro) {
    const expected = process.env.PRO_ACCESS_CODE;
    if (!expected) {
      return res.status(403).json({
        error: 'Sentinel Pro is coming soon. Donate via the Donate page to support SkyWatch and get access when it launches.',
        proLocked: true,
      });
    }
    if (typeof req.body?.proCode !== 'string' || req.body.proCode.trim() !== expected) {
      return res.status(403).json({
        error: 'Sentinel Pro needs a donor access code. Donate via the Donate page, then enter the code Michael sends you.',
        proLocked: true,
      });
    }
  }

  const question = req.body?.question ?? req.body?.message;
  if (typeof question !== 'string' || question.trim() === '') {
    return res.status(400).json({ error: 'Please enter a question.' });
  }
  if (question.length > 4000) {
    return res.status(400).json({ error: 'Question is too long (max 4000 characters).' });
  }

  const history = Array.isArray(req.body?.messages)
    ? req.body.messages
        .filter(
          (m) =>
            m &&
            (m.role === 'user' || m.role === 'assistant') &&
            typeof m.content === 'string' &&
            m.content.trim() !== ''
        )
        .slice(-10)
        .map((m) => ({ role: m.role, content: m.content.slice(0, 2000) }))
    : [];

  let dbContext = 'Database lookup failed this time; answer generally and say the database lookup failed, not that you have no access.';
  let grounded = false;
  let matched = 0;
  let matchedByDataset = { main: 0, updb: 0, hatch: 0 };
  try {
    const { rows, recent, matchedByDataset: byDataset, failures } = await fetchSightings(question, pro);
    grounded = true;
    matched = rows.length;
    matchedByDataset = byDataset;
    dbContext =
      (rows.length
        ? `Records matching the question, from three overlapping datasets (Main: ${byDataset.main}, UPDB: ${byDataset.updb}, HATCH: ${byDataset.hatch}; the same event may appear in more than one dataset):\n${formatRows(rows)}\n`
        : 'No records matched the question keywords in any of the three datasets (Main, UPDB, HATCH).\n') +
      (failures.length
        ? `Note: the ${failures.join(', ')} dataset lookup failed this time, so coverage may be incomplete; mention that if it matters to the answer.\n`
        : '') +
      `Most recent records in the main dataset (newest first):\n${formatRows(recent)}`;
  } catch (error) {
    console.error('Sentinel database error:', error.message);
  }

  const messages = [
    {
      role: 'system',
      content:
        SYSTEM_PROMPT +
        (pro
          ? ' You are running as Sentinel Pro for a SkyWatch supporter: give deeper analysis, compare patterns across the records provided, and structure longer answers clearly. Historical patterns are statistics, never predictions of future sightings.'
          : '') +
        `\n\n${dbContext}`,
    },
    ...history,
    { role: 'user', content: question.trim() },
  ];

  const errors = [];
  for (const provider of pro ? PRO_PROVIDERS : PROVIDERS) {
    try {
      const result = await callProvider(provider, messages, pro ? 1500 : 600);
      return res.status(200).json({ ...result, grounded, matched, matchedByDataset, pro });
    } catch (error) {
      console.error('Sentinel provider error:', error.message);
      errors.push(error.message);
    }
  }

  return res.status(502).json({
    error: 'Sentinel is temporarily unavailable on the free models. Please try again in a minute.',
    detail: errors.join(' | '),
  });
}
