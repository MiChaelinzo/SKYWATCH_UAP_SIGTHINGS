// Unified server-paginated sightings API over all three TiDB datasets.
// GET /api/sightings?dataset=main|updb|hatch|all&q=&city=&shape=&country=&year=&cursor=&limit=50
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
    else like('city', params.city);
  }
  if (params.shape) {
    if (dataset === 'main') like('shape', params.shape);
    else if (dataset === 'hatch') like('type', params.shape);
    // updb has no shape column; filter is ignored for that dataset.
  }
  if (params.country && dataset === 'updb') {
    where.push('country = ?');
    values.push(params.country.toUpperCase());
  }
  if (params.year && /^\d{4}$/.test(params.year)) {
    if (dataset === 'main') {
      where.push('month_year_of_event LIKE ?');
      values.push(`%/${params.year}`);
    } else if (dataset === 'updb') {
      where.push('YEAR(date) = ?');
      values.push(Number(params.year));
    } else if (dataset === 'hatch') {
      where.push('(date LIKE ? OR date LIKE ?)');
      values.push(`%/${params.year.slice(2)}`, `%/${params.year}`);
    }
  }
  return { where, values };
}

// Keyset clause + ORDER BY per dataset. `cursor` is that dataset's cursor object.
function keyset(dataset, cursor) {
  if (dataset === 'updb') {
    return {
      order: 'ORDER BY CAST(id AS SIGNED) DESC',
      clause: cursor && cursor.id != null ? 'CAST(id AS SIGNED) < ?' : null,
      values: cursor && cursor.id != null ? [Number(cursor.id)] : [],
      cursorOf: (row) => ({ id: row.id }),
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
  // main has no id column; TiDB exposes _tidb_rowid on tables without an
  // integer primary key. Keyset on (parsed event date, rowid) so newest
  // sightings come first and junk/undated rows sink to the end.
  // Caller falls back to offset if _tidb_rowid errors.
  const parsedDate =
    "COALESCE(STR_TO_DATE(event_date_time, '%Y-%m-%d'), STR_TO_DATE(event_date_time, '%m/%d/%y'), STR_TO_DATE(event_date_time, '%m/%d/%Y'), '0001-01-01')";
  return {
    order: `ORDER BY ${parsedDate} DESC, _tidb_rowid DESC`,
    clause:
      cursor && cursor.r != null
        ? `(${parsedDate} < ? OR (${parsedDate} = ? AND _tidb_rowid < ?))`
        : null,
    values:
      cursor && cursor.r != null ? [cursor.d || '0001-01-01', cursor.d || '0001-01-01', Number(cursor.r)] : [],
    cursorOf: (row) => ({ d: row._event_date, r: row._rowid }),
    rowid: true,
    parsedDate,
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
       ORDER BY event_date_time DESC LIMIT ${limitPlusOne} OFFSET ${offset}`,
      values
    );
    return { rows, total, cursorOf: null, offset };
  }

  const ks = keyset(dataset, cursor);
  const allWhere = ks.clause ? [...where, ks.clause] : where;
  const selectCols = ks.rowid ? `_tidb_rowid AS _rowid, DATE_FORMAT(${ks.parsedDate}, '%Y-%m-%d') AS _event_date, ${cfg.columns}` : cfg.columns;
  try {
    const [rows] = await connection.query(
      `SELECT ${selectCols} FROM ${cfg.table}${allWhere.length ? ` WHERE ${allWhere.join(' AND ')}` : ''}
       ${ks.order} LIMIT ${limitPlusOne}`,
      [...values, ...ks.values]
    );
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
      country: '', shape: row.shape, description: row.summary, source: 'Main',
    };
  }
  if (dataset === 'updb') {
    return {
      dataset, date: row.date, city: row.city, location: row.district,
      country: row.country, shape: '', description: row.description, source: row.source,
    };
  }
  return {
    dataset, date: row.date, city: '', location: row.location,
    country: '', shape: row.type, description: row.desc, source: row.source,
  };
}

export default async function handler(req, res) {
  const dataset = ['main', 'updb', 'hatch', 'all'].includes(req.query.dataset)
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

    if (dataset !== 'all') {
      const { rows, total, cursorOf, offset } = await fetchDataset(
        connection, dataset, params, cursor, limit + 1
      );
      const page = rows.slice(0, limit);
      let nextCursor = null;
      if (rows.length > limit && page.length) {
        nextCursor = encodeCursor(
          offset != null ? { o: offset + page.length } : cursorOf(page[page.length - 1])
        );
      }
      const clean = page.map(({ _rowid, _event_date, ...rest }) => rest);
      res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=3600');
      return res.status(200).json({ status: 'success', dataset, limit, total, rows: clean, nextCursor });
    }

    // dataset=all: fetch limit+1 from each dataset at its own cursor, merge,
    // advance each dataset's cursor only past rows actually consumed.
    const perDataset = {};
    let total = 0;
    const pool = [];
    for (const ds of Object.keys(DATASETS)) {
      const dsCursor = cursor && cursor[ds] ? cursor[ds] : null;
      const result = await fetchDataset(connection, ds, params, dsCursor, limit + 1);
      perDataset[ds] = { ...result, startCursor: dsCursor, consumed: 0 };
      total += result.total;
      result.rows.forEach((row, index) => pool.push({ ds, index, row }));
    }
    pool.sort((a, b) =>
      String(normalize(b.ds, b.row).date || '').localeCompare(String(normalize(a.ds, a.row).date || ''))
    );
    const taken = pool.slice(0, limit);
    // Consumption must be a prefix of each dataset's fetched rows to keep
    // keyset cursors lossless; enforce by taking per-dataset prefixes.
    const takenSet = new Set(taken.map((t) => `${t.ds}:${t.index}`));
    const rows = [];
    const nextCursors = {};
    let hasMore = pool.length > limit;
    for (const ds of Object.keys(DATASETS)) {
      const info = perDataset[ds];
      let consumed = 0;
      while (consumed < info.rows.length && takenSet.has(`${ds}:${consumed}`)) consumed += 1;
      info.consumed = consumed;
      if (consumed < info.rows.length) hasMore = true;
      if (consumed > 0) {
        nextCursors[ds] =
          info.offset != null
            ? { o: info.offset + consumed }
            : info.cursorOf(info.rows[consumed - 1]);
      } else if (info.startCursor) {
        nextCursors[ds] = info.startCursor;
      }
    }
    taken
      .filter((t) => t.index < perDataset[t.ds].consumed)
      .forEach((t) => rows.push(normalize(t.ds, t.row)));

    res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=3600');
    return res.status(200).json({
      status: 'success',
      dataset,
      limit,
      total,
      rows,
      nextCursor: hasMore && rows.length ? encodeCursor(nextCursors) : null,
      note: 'Merged across datasets, which overlap; total is records, not unique sightings.',
    });
  } catch (error) {
    console.error('Sightings error:', error.message);
    return res.status(502).json({ status: 'error', error: 'Sightings data temporarily unavailable' });
  } finally {
    if (connection) await connection.end().catch(() => {});
  }
}
