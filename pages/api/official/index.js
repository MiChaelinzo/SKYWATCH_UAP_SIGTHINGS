// Official UAP releases + government UFO programmes (reference tables).
// GET /api/official?q=
// Missing tables are reported under `unavailable`, never fatal.

import mysql from 'mysql2/promise';

export const config = { maxDuration: 60 };

async function tableColumns(connection, schema, table) {
  const [cols] = await connection.query(
    `SELECT COLUMN_NAME AS name FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
    [schema, table]
  );
  return cols.map((c) => c.name);
}

async function fetchReference(connection, schema, table, q, limit) {
  const names = await tableColumns(connection, schema, table);
  if (!names.length) return null;
  const usable = names.filter((n) => !/blob|raw/i.test(n)).slice(0, 20);
  const textCols = usable.filter((n) =>
    /title|name|country|agency|summary|description|type|period|programme|program|organisation|organization/i.test(n)
  );
  const where = q && textCols.length
    ? ` WHERE (${textCols.map((n) => `\`${n}\` LIKE ?`).join(' OR ')})`
    : '';
  const values = q && textCols.length ? textCols.map(() => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`) : [];
  const orderCol = usable.find((n) => /^date$/i.test(n)) || usable[0];
  const [rows] = await connection.query(
    `SELECT ${usable.map((n) => `\`${n}\``).join(', ')} FROM \`${schema}\`.\`${table}\`${where}
     ORDER BY \`${orderCol}\` DESC LIMIT ${limit}`,
    values
  );
  return rows;
}

export default async function handler(req, res) {
  const q = String(req.query.q || '').slice(0, 100).trim();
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

    const unavailable = [];
    let releases = [];
    let programmes = [];
    try {
      releases = (await fetchReference(connection, 'OFFICIAL', 'official_releases', q, 200)) || [];
      if (!releases.length && !q) unavailable.push('official');
    } catch (error) {
      console.error('Official releases unavailable:', error.message);
      unavailable.push('official');
    }
    try {
      programmes = (await fetchReference(connection, 'GOVERNMENT', 'government_ufo_programmes', q, 200)) || [];
      if (!programmes.length && !q) unavailable.push('government');
    } catch (error) {
      console.error('Government programmes unavailable:', error.message);
      unavailable.push('government');
    }

    res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
    return res.status(200).json({ status: 'success', releases, programmes, unavailable });
  } catch (error) {
    console.error('Official API error:', error.message);
    return res.status(502).json({ status: 'error', error: 'Official releases temporarily unavailable' });
  } finally {
    if (connection) await connection.end().catch(() => {});
  }
}
