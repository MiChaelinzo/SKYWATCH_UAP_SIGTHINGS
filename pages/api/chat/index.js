// Sentinel AI chat — free, keyless providers with automatic fallback,
// grounded in the live SkyWatch TiDB sightings database.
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
  'When records are provided, answer from them, citing event date, city/state, shape and summary. ' +
  'The most recent records provided are the latest in the database; if the newest is old, say that is the latest record in the database rather than claiming no access. ' +
  'Separate verified facts from speculation, and never invent sighting records, dates, or statistics beyond the records provided.';

const COLUMNS = 'event_date_time, city, state_provinces, shape, duration, summary, posted';
const POSTED_DATE =
  "COALESCE(STR_TO_DATE(posted, '%Y-%m-%d'), STR_TO_DATE(posted, '%m/%d/%y'), STR_TO_DATE(posted, '%m/%d/%Y'))";

const STOPWORDS = new Set(
  'what when where which who whom whose why how the a an and or of in on at to for from with about show tell give list find search sighting sightings ufo ufos uap recent latest newest last most any some please sentinel skywatch database records record'.split(' ')
);

function keywords(question) {
  return [...new Set(question.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/))]
    .filter((w) => w.length > 2 && !STOPWORDS.has(w))
    .slice(0, 5);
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
    let rows = [];
    if (terms.length) {
      const where = terms
        .map(() => '(LOWER(city) LIKE ? OR LOWER(state_provinces) LIKE ? OR LOWER(shape) LIKE ?)')
        .join(' OR ');
      const params = terms.flatMap((t) => [`%${t}%`, `%${t}%`, `%${t}%`]);
      const score = terms
        .map(() => '((city = ?) * 10 + (LOWER(city) LIKE ? OR LOWER(state_provinces) LIKE ? OR LOWER(shape) LIKE ?))')
        .join(' + ');
      const scoreParams = terms.flatMap((t) => [t, `%${t}%`, `%${t}%`, `%${t}%`]);
      const [found] = await connection.query(
        `SELECT ${COLUMNS} FROM UAP_Sightings.UAP_Sightings WHERE (${where}) AND city <> '' AND summary <> '' ORDER BY (${score}) DESC, ${POSTED_DATE} DESC LIMIT ${pro ? 30 : 15}`,
        [...params, ...scoreParams]
      );
      rows = found;
    }
    const [recent] = await connection.query(
      `SELECT ${COLUMNS} FROM UAP_Sightings.UAP_Sightings WHERE city <> '' AND summary <> '' ORDER BY ${POSTED_DATE} DESC LIMIT 10`
    );
    return { rows, recent };
  } finally {
    await connection.end().catch(() => {});
  }
}

function formatRows(rows) {
  return rows
    .map(
      (r, i) =>
        `${i + 1}. Event: ${r.event_date_time || 'unknown'} | ${r.city || ''}${r.state_provinces ? ', ' + r.state_provinces : ''} | Shape: ${r.shape || 'unknown'} | Duration: ${r.duration || 'unknown'} | Posted: ${r.posted || 'unknown'} | Summary: ${String(r.summary || '').slice(0, 300)}`
    )
    .join('\n');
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
  try {
    const { rows, recent } = await fetchSightings(question, pro);
    grounded = true;
    matched = rows.length;
    dbContext =
      (rows.length
        ? `Records matching the question (newest first):\n${formatRows(rows)}\n`
        : 'No records matched the question keywords.\n') +
      `Most recent records in the database (newest first):\n${formatRows(recent)}`;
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
      return res.status(200).json({ ...result, grounded, matched, pro });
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
