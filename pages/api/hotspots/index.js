// Hotspot forecast — honest statistics, NOT alien prediction.
// Aggregates historical sighting reports in the SkyWatch TiDB database by
// state/province and calendar month. Places/months with more past reports
// are where reports have clustered historically; that says nothing about
// where or when anything will appear next.

import mysql from 'mysql2/promise';

export const config = { maxDuration: 60 };

const EVENT_DATE =
  "COALESCE(STR_TO_DATE(event_date_time, '%Y-%m-%d'), STR_TO_DATE(event_date_time, '%m/%d/%y'), STR_TO_DATE(event_date_time, '%m/%d/%Y'))";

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
    const [[total]] = await connection.query(
      'SELECT COUNT(*) AS reports FROM UAP_Sightings.UAP_Sightings'
    );
    res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
    return res.status(200).json({
      status: 'success',
      disclaimer:
        'Historical report patterns only. This is statistics on past reports, not a prediction of future sightings or alien activity.',
      totalReports: total.reports,
      byState,
      byMonth,
      byShape,
    });
  } catch (error) {
    console.error('Hotspots error:', error.message);
    return res.status(502).json({ status: 'error', error: 'Hotspot statistics temporarily unavailable' });
  } finally {
    if (connection) await connection.end().catch(() => {});
  }
}
