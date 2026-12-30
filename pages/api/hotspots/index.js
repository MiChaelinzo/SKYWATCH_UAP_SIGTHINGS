// Hotspot forecast — honest statistics, NOT alien prediction.
// Aggregates historical sighting reports in the SkyWatch TiDB database by
// state/province and calendar month. Places/months with more past reports
// are where reports have clustered historically; that says nothing about
// where or when anything will appear next.
//
// Covers all three datasets (main, UPDB, HATCH). The datasets overlap
// (e.g. NUFORC-derived reports appear in more than one), so cross-dataset
// figures are records, not unique sightings, and per-dataset breakdowns
// are reported side by side rather than summed. totalReports stays the
// main-dataset count for backward compatibility; totalRecords is the sum
// across all three datasets.

import mysql from 'mysql2/promise';

export const config = { maxDuration: 60 };

const EVENT_DATE =
  "COALESCE(STR_TO_DATE(event_date_time, '%Y-%m-%d'), STR_TO_DATE(event_date_time, '%m/%d/%y'), STR_TO_DATE(event_date_time, '%m/%d/%Y'))";

// Main event dates are text (ISO or M/D/YY[YY]). Two-digit years pivot in
// MySQL (00-69 -> 2000-2069), so a 1947 report written 6/24/47 would parse
// as 2047; shift future parsed dates back a century, as /api/sightings does.
const MAIN_RAW_DATE =
  "(CASE WHEN event_date_time LIKE '____-__-__%' THEN STR_TO_DATE(event_date_time, '%Y-%m-%d') " +
  "WHEN event_date_time LIKE '%/%/____%' THEN STR_TO_DATE(event_date_time, '%m/%d/%Y') " +
  "ELSE STR_TO_DATE(event_date_time, '%m/%d/%y') END)";
const MAIN_EVENT_DATE =
  `(CASE WHEN ${MAIN_RAW_DATE} IS NULL THEN NULL ` +
  `WHEN ${MAIN_RAW_DATE} > CURDATE() THEN DATE_SUB(${MAIN_RAW_DATE}, INTERVAL 100 YEAR) ` +
  `ELSE ${MAIN_RAW_DATE} END)`;

// HATCH dates are likewise text (M/D/YY[YY], possibly ISO); same fix.
const HATCH_RAW_DATE =
  "(CASE WHEN date LIKE '____-__-__%' THEN STR_TO_DATE(date, '%Y-%m-%d') " +
  "WHEN date LIKE '%/%/____%' THEN STR_TO_DATE(date, '%m/%d/%Y') " +
  "ELSE STR_TO_DATE(date, '%m/%d/%y') END)";
const HATCH_EVENT_DATE =
  `(CASE WHEN ${HATCH_RAW_DATE} IS NULL THEN NULL ` +
  `WHEN ${HATCH_RAW_DATE} > CURDATE() THEN DATE_SUB(${HATCH_RAW_DATE}, INTERVAL 100 YEAR) ` +
  `ELSE ${HATCH_RAW_DATE} END)`;

// UPDB `date` is a real DATE column; just drop future-dated junk.
const UPDB_EVENT_DATE =
  "(CASE WHEN date IS NULL OR date > CURDATE() THEN NULL ELSE date END)";

const TABLES = {
  main: { label: 'Main sightings', table: 'UAP_Sightings.UAP_Sightings', eventDate: MAIN_EVENT_DATE },
  updb: { label: 'Beta / UPDB', table: 'UAPSIGHTINGS_1.uapsightings_1', eventDate: UPDB_EVENT_DATE },
  hatch: { label: 'HATCH archive', table: 'UAPSIGHTINGS_hatch_udb.UAPSIGHTINGS_hatch_udb_table', eventDate: HATCH_EVENT_DATE },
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
    const [byState] = await connection.query(
      `SELECT state_provinces AS state, COUNT(*) AS reports
       FROM UAP_Sightings.UAP_Sightings
       WHERE state_provinces <> ''
       GROUP BY state_provinces ORDER BY reports DESC LIMIT 15`
    );
    const [byMonth] = await connection.query(
      `SELECT MONTH(${EVENT_DATE}) AS month, COUNT(*) AS reports
       FROM UAP_Sightings.UAP_Sightings
       WHERE ${EVENT_DATE} IS NOT NULL
       GROUP BY month ORDER BY month ASC`
    );
    const [byShape] = await connection.query(
      `SELECT shape, COUNT(*) AS reports
       FROM UAP_Sightings.UAP_Sightings
       WHERE shape <> ''
       GROUP BY shape ORDER BY reports DESC LIMIT 10`
    );

    // Per-dataset totals. totalReports (below) remains the main count.
    const datasets = {};
    let totalRecords = 0;
    for (const [key, { label, table }] of Object.entries(TABLES)) {
      const [[row]] = await connection.query(`SELECT COUNT(*) AS records FROM ${table}`);
      const records = Number(row.records);
      datasets[key] = { label, records };
      totalRecords += records;
    }

    const [byCountry] = await connection.query(
      `SELECT country, COUNT(*) AS records
       FROM ${TABLES.updb.table}
       WHERE country <> ''
       GROUP BY country ORDER BY records DESC LIMIT 15`
    );
    const [updbBySource] = await connection.query(
      `SELECT source, COUNT(*) AS records FROM ${TABLES.updb.table}
       WHERE source <> '' GROUP BY source ORDER BY records DESC LIMIT 20`
    );
    const [hatchBySource] = await connection.query(
      `SELECT source, COUNT(*) AS records FROM ${TABLES.hatch.table}
       WHERE source <> '' GROUP BY source ORDER BY records DESC LIMIT 20`
    );
    const [byType] = await connection.query(
      `SELECT type, COUNT(*) AS records
       FROM ${TABLES.hatch.table}
       WHERE type <> ''
       GROUP BY type ORDER BY records DESC LIMIT 10`
    );

    // Reports per decade, per dataset (not summed: datasets overlap).
    // Only rows with a parseable event date in a plausible range count,
    // so these need not add up to the dataset totals.
    const byDecade = {};
    for (const [key, { table, eventDate }] of Object.entries(TABLES)) {
      const [rows] = await connection.query(
        `SELECT FLOOR(YEAR(${eventDate}) / 10) * 10 AS decade, COUNT(*) AS records
         FROM ${table}
         WHERE ${eventDate} IS NOT NULL AND YEAR(${eventDate}) BETWEEN 1700 AND YEAR(CURDATE())
         GROUP BY decade ORDER BY decade ASC`
      );
      byDecade[key] = rows;
    }

    res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
    return res.status(200).json({
      status: 'success',
      disclaimer:
        'Historical report patterns only. This is statistics on past reports, not a prediction of future sightings or alien activity.',
      totalReports: datasets.main.records,
      totalRecords,
      datasets,
      byState,
      byMonth,
      byShape,
      byCountry,
      bySource: { updb: updbBySource, hatch: hatchBySource },
      byType,
      byDecade,
      note: 'totalRecords counts records across three datasets, which overlap, so it is not a count of unique sightings. byDecade is per dataset for the same reason and only covers records with a parseable event date.',
    });
  } catch (error) {
    console.error('Hotspots error:', error.message);
    return res.status(502).json({ status: 'error', error: 'Hotspot statistics temporarily unavailable' });
  } finally {
    if (connection) await connection.end().catch(() => {});
  }
}
