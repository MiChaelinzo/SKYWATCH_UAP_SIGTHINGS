// Live record counts across all three SkyWatch TiDB datasets.
// Datasets overlap (e.g. NUFORC-derived reports appear in more than one),
// so the total is records across datasets, not unique sightings.

import mysql from 'mysql2/promise';

export const config = { maxDuration: 60 };

const TABLES = {
  main: { label: 'Main sightings', table: 'UAP_Sightings.UAP_Sightings' },
  updb: { label: 'Beta / UPDB', table: 'UAPSIGHTINGS_1.uapsightings_1' },
  hatch: { label: 'HATCH archive', table: 'UAPSIGHTINGS_hatch_udb.UAPSIGHTINGS_hatch_udb_table' },
};

export default async function handler(req, res) {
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

    const datasets = {};
    let totalRecords = 0;
    for (const [key, { label, table }] of Object.entries(TABLES)) {
      const [[row]] = await connection.query(`SELECT COUNT(*) AS records FROM ${table}`);
      const records = Number(row.records);
      datasets[key] = { label, records };
      totalRecords += records;
    }

    const [updbBySource] = await connection.query(
      `SELECT source, COUNT(*) AS records FROM ${TABLES.updb.table}
       WHERE source <> '' GROUP BY source ORDER BY records DESC LIMIT 20`
    );
    const [hatchBySource] = await connection.query(
      `SELECT source, COUNT(*) AS records FROM ${TABLES.hatch.table}
       WHERE source <> '' GROUP BY source ORDER BY records DESC LIMIT 20`
    );

    res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
    return res.status(200).json({
      status: 'success',
      totalRecords,
      datasets,
      bySource: { updb: updbBySource, hatch: hatchBySource },
      note: 'Records across three datasets. Datasets overlap, so this is not a count of unique sightings.',
    });
  } catch (error) {
    console.error('Stats error:', error.message);
    return res.status(502).json({ status: 'error', error: 'Dataset statistics temporarily unavailable' });
  } finally {
    if (connection) await connection.end().catch(() => {});
  }
}
