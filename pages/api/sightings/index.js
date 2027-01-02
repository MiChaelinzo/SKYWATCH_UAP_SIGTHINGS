// Unified server-paginated sightings API over the TiDB sighting datasets.
// GET /api/sightings?dataset=main|updb|hatch|geipan|bluebook|ufosint|all&q=&city=&shape=&country=&year=&cursor=&limit=50
// Missing tables are skipped gracefully in dataset=all.
// Keyset (cursor) pagination, displayed columns only, server-side search/filter.
// Returns { rows, total, nextCursor, dataset, limit }.

import mysql from 'mysql2/promise';

export const config = { maxDuration: 60 };

const DATASETS = {
  main: {
    table: 'UAP_Sightings.UAP_Sightings',
    columns: 'month_year_of_event, event_date_time, city, state_provinces, shape, duration, summary, posted',
    searchColumns: ['city', 'state_provinces', 'shape', 'summary'],
  },
  updb: {
    table: 'UAPSIGHTINGS_1.uapsightings_1',
    // Deliberately excludes the huge `ts` text-search blob.
    columns: 'id, city, country, date, date_detail, description, district, latitude, longitude, source, source_id',
    searchColumns: ['city', 'country', 'description', 'source'],
  },
  hatch: {
    table: 'UAPSIGHTINGS_hatch_udb.UAPSIGHTINGS_hatch_udb_table',
    // Deliberately excludes the huge `key_vals` / `attributes` blobs.
    columns: 'date, time, location, `desc`, type, ref, source, source_id',
    searchColumns: ['location', '`desc`', 'source', 'type'],
  },
  geipan: {
    table: 'GEIPAN.geipan_cases',
    columns:
      'case_id, classification, observation_date, city, department, region, summary, description, shape, colour, observation_time, witness_count',
    searchColumns: ['city', 'department', 'region', 'summary', 'description', 'shape', 'classification'],
  },
  // UFOSINT fuzzy-deduped import (credit: UFOSINT, ufosint.com). Blue
  // Book-origin rows are excluded so they are not double counted against
  // the BLUEBOOK dataset. Missing/empty table is skipped gracefully.
  ufosint: {
    table: 'UFOSINT.ufosint_sightings',
    columns:
      'id, event_date, event_year, city, state, country, latitude, longitude, shape, classification, source_origin, source_database, quality_score, hoax_likelihood',
    searchColumns: ['city', 'state', 'country', 'shape', 'classification', 'source_origin', 'source_database'],
    baseWhere: "COALESCE(source_origin, '') NOT LIKE '%Blue Book%' AND COALESCE(source_origin, '') NOT LIKE '%BlueBook%'",
  },
  // bluebook is resolved at runtime (see resolveBluebook): the imported
  // file's exact column names are not assumed.
};

function escapeLike(value) {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

function encodeCursor(obj) {
  return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
}

function decodeCursor(raw) {
  if (!raw) return null;
  try {
    return JSON.parse(Buffer.from(String(raw), 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

// Filter WHERE (excludes cursor, so it can also drive the COUNT).
function buildFilters(dataset, params) {
  const where = [];
  const values = [];
  const cfg = DATASETS[dataset];
  if (cfg.baseWhere) where.push(cfg.baseWhere);
  const like = (col, val) => {
    where.push(`${col} LIKE ?`);
    values.push(`%${escapeLike(val)}%`);
  };

  if (params.q) {
    const clauses = cfg.searchColumns.map((col) => `${col} LIKE ?`);
    where.push(`(${clauses.join(' OR ')})`);
    cfg.searchColumns.forEach(() => values.push(`%${escapeLike(params.q)}%`));
  }
  if (params.city) {
    if (dataset === 'hatch') like('location', params.city);
    else if (cfg.fields?.city) like(`\`${cfg.fields.city}\``, params.city);
    else if (dataset !== 'bluebook') like('city', params.city);
  }
  if (params.shape) {
    if (dataset === 'main' || dataset === 'geipan' || dataset === 'ufosint') like('shape', params.shape);
    else if (dataset === 'hatch') like('type', params.shape);
    else if (cfg.fields?.shape) like(`\`${cfg.fields.shape}\``, params.shape);
    // updb has no shape column; filter is ignored for that dataset.
  }
  if (params.country && dataset === 'geipan') {
    // GEIPAN is France-only.
    if (!/^(fr|france)$/i.test(params.country)) where.push('1 = 0');
  } else if (params.country && cfg.fields?.country) {
    like(`\`${cfg.fields.country}\``, params.country);
  } else if (params.country && dataset === 'ufosint') {
    like('country', params.country);
  } else if (params.country && dataset === 'updb') {
    where.push('country = ?');
    values.push(params.country.toUpperCase());
  }
  if (params.year && /^\d{4}$/.test(params.year)) {
    if (dataset === 'main') {
      where.push('(month_year_of_event LIKE ? OR event_date_time LIKE ?)');
      values.push(`%/${params.year}`, `${params.year}-%`);
    } else if (dataset === 'updb') {
      where.push('YEAR(date) = ?');
      values.push(Number(params.year));
    } else if (dataset === 'hatch') {
      where.push('(date LIKE ? OR date LIKE ?)');
      values.push(`%/${params.year.slice(2)}`, `%/${params.year}`);
    } else if (dataset === 'ufosint') {
      where.push('(YEAR(event_date) = ? OR event_year = ?)');
      values.push(Number(params.year), Number(params.year));
    } else if (dataset === 'geipan') {
      where.push('YEAR(observation_date) = ?');
      values.push(Number(params.year));
    } else if (cfg.fields?.date) {
      where.push(`CAST(\`${cfg.fields.date}\` AS CHAR) LIKE ?`);
      values.push(`${params.year}%`);
    }
  }
  return { where, values };
}

// Keyset clause + ORDER BY per dataset. `cursor` is that dataset's cursor object.
function keyset(dataset, cursor) {
  if (dataset === 'updb') {
    const eventDate = "(CASE WHEN date IS NULL OR date > CURDATE() THEN '0001-01-01' ELSE date END)";
    return {
      order: 'ORDER BY _pd DESC, CAST(id AS SIGNED) DESC',
      clause:
        cursor && cursor.id != null
          ? '(_pd < ? OR (_pd = ? AND CAST(id AS SIGNED) < ?))'
          : null,
      values:
        cursor && cursor.id != null
          ? [Number(cursor.d) || 10101, Number(cursor.d) || 10101, Number(cursor.id)]
          : [],
      cursorOf: (row) => ({ d: row._pd, id: row.id }),
      rowid: true,
      parsedDate: eventDate,
    };
  }
  if (dataset === 'hatch') {
    const num = "CAST(SUBSTRING_INDEX(source_id, '_', -1) AS UNSIGNED)";
    return {
      order: `ORDER BY ${num} DESC`,
      clause: cursor && cursor.n != null ? `${num} < ?` : null,
      values: cursor && cursor.n != null ? [Number(cursor.n)] : [],
      cursorOf: (row) => ({ n: Number(String(row.source_id).split('_').pop()) }),
    };
  }
  if (dataset === 'geipan') {
    return {
      order: 'ORDER BY observation_date DESC, case_id DESC',
      clause: cursor && cursor.id != null ? '(observation_date, case_id) < (?, ?)' : null,
      values: cursor && cursor.id != null ? [cursor.d || '0001-01-01', String(cursor.id)] : [],
      cursorOf: (row) => ({ d: row.observation_date, id: row.case_id }),
    };
  }
  if (dataset === 'ufosint') {
    return {
      order: 'ORDER BY COALESCE(event_date, MAKEDATE(event_year, 1), \'0001-01-01\') DESC, id DESC',
      clause: cursor && cursor.id != null ? '(COALESCE(event_date, MAKEDATE(event_year, 1), \'0001-01-01\'), id) < (?, ?)' : null,
      values: cursor && cursor.id != null ? [cursor.d || '0001-01-01', Number(cursor.id)] : [],
      cursorOf: (row) => ({ d: row.event_date || (row.event_year ? `${row.event_year}-01-01` : '0001-01-01'), id: row.id }),
    };
  }
  if (dataset === 'bluebook') {
    return {
      order: 'ORDER BY _tidb_rowid DESC',
      clause: cursor && cursor.r != null ? '_tidb_rowid < ?' : null,
      values: cursor && cursor.r != null ? [Number(cursor.r)] : [],
      cursorOf: (row) => ({ r: row._rowid }),
      rowidOnly: true,
    };
  }
  // main has no id column; TiDB exposes _tidb_rowid on tables without an
  // integer primary key (top-level only, not in derived tables).
  // Keyset on (parsed event date, rowid); two-digit years pivot 69 -> 2069
  // in MySQL, so future parsed dates are shifted back a century.
  const rawParsed =
    "(CASE WHEN event_date_time LIKE '____-__-__%' THEN STR_TO_DATE(event_date_time, '%Y-%m-%d') ELSE STR_TO_DATE(event_date_time, '%m/%d/%y') END)";
  const parsedDate = `(CASE WHEN ${rawParsed} IS NULL THEN '0001-01-01' WHEN ${rawParsed} > CURDATE() THEN DATE_SUB(${rawParsed}, INTERVAL 100 YEAR) ELSE ${rawParsed} END)`;
  return {
    order: `ORDER BY ${parsedDate} DESC, _tidb_rowid DESC`,
    clause: cursor && cursor.r != null ? `(${parsedDate}, _tidb_rowid) < (?, ?)` : null,
    values: cursor && cursor.r != null ? [cursor.d || '0001-01-01', Number(cursor.r)] : [],
    cursorOf: (row) => ({ d: row._pd, r: row._rowid }),
    rowid: true,
    parsedDate,
    direct: true,
  };
}

async function fetchDataset(connection, dataset, params, cursor, limitPlusOne) {
  const cfg = DATASETS[dataset];
  const { where, values } = buildFilters(dataset, params);
  const [[countRow]] = await connection.query(
    `SELECT COUNT(*) AS total FROM ${cfg.table}${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`,
    values
  );
  const total = Number(countRow.total);

  // Main-table offset fallback (only if _tidb_rowid is unavailable).
  if (dataset === 'main' && cursor && cursor.o != null) {
    const offset = Math.max(0, Number(cursor.o) || 0);
    const [rows] = await connection.query(
      `SELECT ${cfg.columns} FROM ${cfg.table}${where.length ? ` WHERE ${where.join(' AND ')}` : ''}
       ORDER BY ${keyset('main', null).parsedDate} DESC LIMIT ${limitPlusOne} OFFSET ${offset}`,
      values
    );
    return { rows, total, cursorOf: null, offset };
  }

  const ks = keyset(dataset, cursor);
  try {
    let rows;
    if (ks.direct) {
      const allWhere = ks.clause ? [...where, ks.clause] : where;
      [rows] = await connection.query(
        `SELECT _tidb_rowid AS _rowid, DATE_FORMAT(${ks.parsedDate}, '%Y-%m-%d') AS _pd, ${cfg.columns}
         FROM ${cfg.table}${allWhere.length ? ` WHERE ${allWhere.join(' AND ')}` : ''}
         ${ks.order} LIMIT ${limitPlusOne}`,
        [...values, ...ks.values]
      );
    } else if (ks.rowidOnly) {
      const allWhere = ks.clause ? [...where, ks.clause] : where;
      [rows] = await connection.query(
        `SELECT _tidb_rowid AS _rowid, ${cfg.columns} FROM ${cfg.table}${allWhere.length ? ` WHERE ${allWhere.join(' AND ')}` : ''}
         ${ks.order} LIMIT ${limitPlusOne}`,
        [...values, ...ks.values]
      );
    } else if (ks.rowid) {
      const innerCols = `${dataset === 'main' ? '_tidb_rowid AS _rowid, ' : ''}(YEAR(${ks.parsedDate}) * 10000 + MONTH(${ks.parsedDate}) * 100 + DAY(${ks.parsedDate})) AS _pd, ${cfg.columns}`;
      [rows] = await connection.query(
        `SELECT * FROM (SELECT ${innerCols} FROM ${cfg.table}${where.length ? ` WHERE ${where.join(' AND ')}` : ''}) AS t
         ${ks.clause ? `WHERE ${ks.clause}` : ''} ${ks.order} LIMIT ${limitPlusOne}`,
        [...values, ...ks.values]
      );
    } else {
      const allWhere = ks.clause ? [...where, ks.clause] : where;
      [rows] = await connection.query(
        `SELECT ${cfg.columns} FROM ${cfg.table}${allWhere.length ? ` WHERE ${allWhere.join(' AND ')}` : ''}
         ${ks.order} LIMIT ${limitPlusOne}`,
        [...values, ...ks.values]
      );
    }
    return { rows, total, cursorOf: ks.cursorOf, offset: null };
  } catch (error) {
    if (dataset === 'main' && /_tidb_rowid/i.test(error.message)) {
      return fetchDataset(connection, dataset, params, { o: 0 }, limitPlusOne);
    }
    throw error;
  }
}

function normalize(dataset, row) {
  if (dataset === 'main') {
    return {
      dataset, date: row.event_date_time, city: row.city, location: row.state_provinces,
      country: '', shape: row.shape, description: row.summary, source: 'Main', datasetLabel: 'Main',
    };
  }
  if (dataset === 'updb') {
    return {
      dataset, date: row.date, city: row.city, location: row.district,
      country: row.country, shape: '', description: row.description, source: row.source, datasetLabel: row.source ? `UPDB · ${row.source}` : 'UPDB',
    };
  }
  if (dataset === 'geipan') {
    return {
      dataset, date: row.observation_date, city: row.city,
      location: [row.department, row.region].filter(Boolean).join(', '),
      country: 'France', shape: row.shape,
      description: row.summary || row.description,
      source: `GEIPAN class ${row.classification || '?'}`,
      datasetLabel: `GEIPAN · class ${row.classification || '?'}`,
    };
  }
  if (dataset === 'ufosint') {
    return {
      dataset, date: row.event_date || (row.event_year ? String(row.event_year) : ''),
      city: row.city, location: row.state, country: row.country, shape: row.shape,
      description: [row.classification, row.source_origin ? `Origin: ${row.source_origin}` : '', row.source_database ? `via ${row.source_database}` : ''].filter(Boolean).join(' · '),
      source: row.source_origin || 'UFOSINT',
      datasetLabel: row.source_origin ? `UFOSINT · ${row.source_origin}` : 'UFOSINT',
    };
  }
  if (dataset === 'bluebook') {
    const f = DATASETS.bluebook.fields || {};
    const get = (k) => (f[k] ? row[f[k]] : '');
    return {
      dataset, date: get('date'), city: get('city'),
      location: get('state') || get('location'), country: get('country') || 'USA',
      shape: get('shape'), description: get('description') || get('summary'),
      source: 'Project Blue Book', datasetLabel: 'Blue Book',
    };
  }
  return {
    dataset, date: row.date, city: '', location: row.location,
    country: '', shape: row.type, description: row.desc, source: row.source, datasetLabel: 'HATCH',
  };
}

// Discover BLUEBOOK.bluebook_cases columns at runtime; returns false if the
// table is absent (import may have landed in another cluster).
async function resolveBluebook(connection) {
  if (DATASETS.bluebook) return true;
  try {
    const [cols] = await connection.query(
      `SELECT COLUMN_NAME AS name FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = 'BLUEBOOK' AND TABLE_NAME = 'bluebook_cases'`
    );
    if (!cols.length) return false;
    const names = cols.map((c) => c.name);
    const pick = (...candidates) =>
      names.find((n) => candidates.includes(n.toLowerCase())) ||
      names.find((n) => candidates.some((c) => n.toLowerCase().includes(c)));
    const fields = {
      date: pick('date', 'sighting_date', 'event_date', 'observation_date', 'year'),
      city: pick('city', 'town', 'place'),
      state: pick('state', 'state_provinces', 'province', 'admin1'),
      location: pick('location', 'place'),
      country: pick('country', 'country_code'),
      shape: pick('shape', 'type', 'object_type'),
      description: pick('description', 'desc', 'narrative', 'details', 'title'),
      summary: pick('summary', 'conclusion', 'evaluation', 'notes'),
    };
    const usable = names.filter((n) => !/blob|raw|json|key_vals|attributes/i.test(n)).slice(0, 20);
    DATASETS.bluebook = {
      table: 'BLUEBOOK.bluebook_cases',
      columns: usable.map((n) => `\`${n}\``).join(', '),
      searchColumns: usable
        .filter((n) => /city|state|location|place|admin1|country|shape|type|desc|summary|conclusion|evaluation|title/i.test(n))
        .map((n) => `\`${n}\``),
      fields,
    };
    if (!DATASETS.bluebook.searchColumns.length) {
      DATASETS.bluebook.searchColumns = usable.slice(0, 5).map((n) => `\`${n}\``);
    }
    return true;
  } catch (error) {
    console.error('Sightings: bluebook unavailable:', error.message);
    return false;
  }
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', ['GET', 'HEAD']);
    return res.status(405).json({ status: 'error', error: 'Method not allowed' });
  }
  const dataset = ['main', 'updb', 'hatch', 'geipan', 'bluebook', 'ufosint', 'all'].includes(req.query.dataset)
    ? req.query.dataset
    : 'main';
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
  const params = {
    q: String(req.query.q || '').slice(0, 100).trim(),
    city: String(req.query.city || '').slice(0, 100).trim(),
    shape: String(req.query.shape || '').slice(0, 100).trim(),
    country: String(req.query.country || '').slice(0, 10).trim(),
    year: String(req.query.year || '').trim(),
  };
  const cursor = decodeCursor(req.query.cursor);

  let connection;
  try {
    connection = await mysql.createConnection({
      host: process.env.DB_HOST,
      port: 4000,
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
      ssl: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
      connectTimeout: 10000,
    });

    if (dataset === 'bluebook' || dataset === 'all') await resolveBluebook(connection);

    if (dataset !== 'all') {
      if (!DATASETS[dataset]) {
        return res.status(200).json({
          status: 'success', dataset, limit, total: 0, rows: [], nextCursor: null,
          note: `The ${dataset} dataset is not available yet.`,
        });
      }
      let fetched;
      try {
        fetched = await fetchDataset(connection, dataset, params, cursor, limit + 1);
      } catch (error) {
        // Optional datasets (e.g. UFOSINT before its import) may not exist yet.
        if (dataset === 'ufosint' || dataset === 'geipan') {
          return res.status(200).json({
            status: 'success', dataset, limit, total: 0, rows: [], nextCursor: null,
            note: `The ${dataset} dataset is not available yet.`,
          });
        }
        throw error;
      }
      const { rows, total, cursorOf, offset } = fetched;
      const page = rows.slice(0, limit);
      let nextCursor = null;
      if (rows.length > limit && page.length) {
        nextCursor = encodeCursor(
          offset != null ? { o: offset + page.length } : cursorOf(page[page.length - 1])
        );
      }
      const clean = page.map(({ _rowid, _pd, ...rest }) => rest);
      res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
      return res.status(200).json({ status: 'success', dataset, limit, total, rows: clean, nextCursor });
    }

    // dataset=all: interleaved browsing across all sighting datasets so every
    // dataset (incl. HATCH) is visible from the first page, source-labelled.
    // Each dataset keeps its own keyset cursor; page split ~evenly.
    const order = Object.keys(DATASETS);
    const cursors = (cursor && cursor.c) || {};
    const perDataset = Math.max(1, Math.ceil(limit / order.length));
    const buckets = [];
    let total = 0;
    let anyMore = false;
    const nextCursors = {};
    for (const ds of order) {
      if (cursors[ds] && cursors[ds].done) {
        let doneTotal = 0;
        try {
          const { where, values } = buildFilters(ds, params);
          const [[countRow]] = await connection.query(
            `SELECT COUNT(*) AS total FROM ${DATASETS[ds].table}${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`,
            values
          );
          doneTotal = Number(countRow.total);
        } catch (error) {
          console.error(`Sightings: count skipped for ${ds}:`, error.message);
        }
        buckets.push({ ds, rows: [], total: doneTotal });
        nextCursors[ds] = { done: true };
        continue;
      }
      let result;
      try {
        result = await fetchDataset(connection, ds, params, cursors[ds] || null, perDataset + 1);
      } catch (error) {
        console.error(`Sightings: skipping ${ds}:`, error.message);
        buckets.push({ ds, rows: [], total: 0 });
        nextCursors[ds] = { done: true };
        continue;
      }
      total = result.total; // placeholder overwritten below
      buckets.push({ ds, rows: result.rows.slice(0, perDataset).map((r) => normalize(ds, r)) });
      if (result.rows.length > perDataset) {
        anyMore = true;
        const pageRows = result.rows.slice(0, perDataset);
        nextCursors[ds] = result.offset != null
          ? { o: result.offset + pageRows.length }
          : result.cursorOf(pageRows[pageRows.length - 1]);
      } else {
        nextCursors[ds] = { done: true };
      }
      buckets[buckets.length - 1].total = result.total;
    }
    total = buckets.reduce((sum, b) => sum + b.total, 0);
    const rows = [];
    for (let i = 0; rows.length < limit; i += 1) {
      let added = false;
      for (const b of buckets) {
        if (b.rows[i] && rows.length < limit) { rows.push(b.rows[i]); added = true; }
      }
      if (!added) break;
    }
    const nextCursor = anyMore ? encodeCursor({ c: nextCursors }) : null;
    res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
    return res.status(200).json({
      status: 'success',
      dataset,
      limit,
      total,
      rows,
      nextCursor,
      note: 'Interleaved across the available sighting datasets (main, UPDB, HATCH, GEIPAN, Blue Book, UFOSINT credited to ufosint.com), which overlap; total is records, not unique sightings. Blue Book-origin UFOSINT rows are excluded to avoid double counting.',
    });
  } catch (error) {
    console.error('Sightings error:', error.message);
    return res.status(502).json({ status: 'error', error: 'Sightings data temporarily unavailable' });
  } finally {
    if (connection) await connection.end().catch(() => {});
  }
}
