// Live record counts across SkyWatch TiDB sighting datasets, plus
// reference tables (official releases / government programmes).
// Datasets overlap (e.g. NUFORC-derived reports appear in more than one),
// so the total is records across datasets, not unique sightings.
// Missing tables (e.g. an import landing in another cluster) are skipped
// gracefully and reported under `unavailable`.

import mysql from 'mysql2/promise';

export const config = { maxDuration: 60 };

const TABLES = {
  main: { label: 'Main sightings', table: 'UAP_Sightings.UAP_Sightings' },
  updb: { label: 'Beta / UPDB', table: 'UAPSIGHTINGS_1.uapsightings_1' },
  hatch: { label: 'HATCH archive', table: 'UAPSIGHTINGS_hatch_udb.UAPSIGHTINGS_hatch_udb_table' },
  geipan: { label: 'GEIPAN (France, CNES)', table: 'GEIPAN.geipan_cases' },
  bluebook: { label: 'Project Blue Book', table: 'BLUEBOOK.bluebook_cases' },
  // UFOSINT (ufosint.com) fuzzy-deduped import; counted only when the table
  // has rows, and Blue Book-origin rows are excluded to avoid double
  // counting against BLUEBOOK.bluebook_cases.
  ufosint: {
    label: 'UFOSINT (ufosint.com)',
    table: 'UFOSINT.ufosint_sightings',
    where: "COALESCE(source_origin, '') NOT LIKE '%Blue Book%' AND COALESCE(source_origin, '') NOT LIKE '%BlueBook%'",
  },
};

// Reference/context tables: counted separately, never in the sightings total.
const REFERENCE_TABLES = {
  official: { label: 'Official UAP releases', table: 'OFFICIAL.official_releases' },
  government: { label: 'Government UFO programmes', table: 'GOVERNMENT.government_ufo_programmes' },
};

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', ['GET', 'HEAD']);
    return res.status(405).json({ status: 'error', error: 'Method not allowed' });
  }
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

    const count = async (table) => {
      const [[row]] = await connection.query(`SELECT COUNT(*) AS records FROM ${table}`);
      return Number(row.records);
    };

    const datasets = {};
    const unavailable = [];
    let totalRecords = 0;
    for (const [key, { label, table, where }] of Object.entries(TABLES)) {
      try {
        const [[row]] = await connection.query(
          `SELECT COUNT(*) AS records FROM ${table}${where ? ` WHERE ${where}` : ''}`
        );
        const records = Number(row.records);
        if (key === 'ufosint' && records === 0) { unavailable.push(key); continue; }
        datasets[key] = { label, records };
        totalRecords += records;
      } catch (error) {
        console.error(`Stats: ${key} unavailable:`, error.message);
        unavailable.push(key);
      }
    }
    if (!Object.keys(datasets).length) {
      return res.status(502).json({ status: 'error', error: 'Dataset statistics temporarily unavailable' });
    }

    const reference = {};
    for (const [key, { label, table }] of Object.entries(REFERENCE_TABLES)) {
      try {
        reference[key] = { label, records: await count(table) };
      } catch (error) {
        console.error(`Stats: reference ${key} unavailable:`, error.message);
        unavailable.push(key);
      }
    }

    const bySource = {};
    for (const key of ['updb', 'hatch']) {
      if (!datasets[key]) continue;
      try {
        const [rows] = await connection.query(
          `SELECT source, COUNT(*) AS records FROM ${TABLES[key].table}
           WHERE source <> '' GROUP BY source ORDER BY records DESC LIMIT 20`
        );
        bySource[key] = rows;
      } catch (error) {
        console.error(`Stats: bySource ${key} failed:`, error.message);
      }
    }
    if (datasets.geipan) {
      try {
        const [rows] = await connection.query(
          `SELECT classification AS source, COUNT(*) AS records FROM ${TABLES.geipan.table}
           WHERE classification <> '' GROUP BY classification ORDER BY records DESC LIMIT 20`
        );
        bySource.geipan = rows;
      } catch (error) {
        console.error('Stats: bySource geipan failed:', error.message);
      }
    }

    if (datasets.ufosint) {
      try {
        const [rows] = await connection.query(
          `SELECT source_origin AS source, COUNT(*) AS records FROM ${TABLES.ufosint.table}
           WHERE COALESCE(source_origin, '') <> '' GROUP BY source_origin ORDER BY records DESC LIMIT 20`
        );
        bySource.ufosint = rows;
      } catch (error) {
        console.error('Stats: bySource ufosint failed:', error.message);
      }
    }

    const datasetCount = Object.keys(datasets).length;
    res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
    return res.status(200).json({
      status: 'success',
      totalRecords,
      datasetCount,
      datasets,
      reference,
      unavailable,
      bySource,
      note: `Records across ${datasetCount} sighting datasets. Datasets overlap, so this is not a count of unique sightings. Official releases and government programmes are reference tables and are not included in the total. UFOSINT records are credited to UFOSINT (ufosint.com) and Blue Book-origin UFOSINT rows are excluded to avoid double counting.`,
    });
  } catch (error) {
    console.error('Stats error:', error.message);
    return res.status(502).json({ status: 'error', error: 'Dataset statistics temporarily unavailable' });
  } finally {
    if (connection) await connection.end().catch(() => {});
  }
}
