// Map clustering API — bbox/zoom aggregation, replaces downloading the
// 23.7 MB public/map/hatch_udb.json in the browser.
//
// GET /api/map?bbox=minLng,minLat,maxLng,maxLat&zoom=2&dataset=updb,hatch,bluebook
// (dataset=all selects every mappable dataset; ?recentOnly=1 returns the
// latest UPDB reports with coordinates for the recent-sightings panel.)
//
// Datasets with coordinates:
// - updb: live TiDB UAPSIGHTINGS_1.uapsightings_1 (latitude/longitude),
//   aggregated in SQL with GROUP BY ROUND(lat, p), ROUND(lng, p).
// - hatch: the HATCH table has no known lat/lng columns (coords live in its
//   unverified `key_vals` blob), so hatch is served from the precomputed
//   compact extract in ./hatch-points.json (18,051 points, built from
//   hatch_udb.json by scripts/build-hatch-map-points.py) and aggregated in
//   memory with the same precision rules. Regenerate that file if the HATCH
//   source data changes; it is not live.
// - bluebook: live TiDB BLUEBOOK.bluebook_cases (lat/lon, place, admin1,
//   country_code, year/month, title), aggregated in SQL like updb.
// Main and GEIPAN have no coordinate columns, so they cannot be plotted.
// Datasets overlap, so counts are records per dataset, not unique sightings.
//
// zoom < 10  -> { mode: 'clusters', clusters: [{ lat, lng, count, dataset }] }
// zoom >= 10 -> { mode: 'points',   points: [{ lat, lng, city, country, date,
//                source, description, dataset }] }
// Caps: 2,000 clusters / 500 points total (split evenly when dataset=all);
// `truncated` per dataset says whether the cap dropped anything — zoom in.
// A wrapped bbox (minLng > maxLng) crosses the antimeridian.

import mysql from 'mysql2/promise';
import hatchPoints from './hatch-points.json';

export const config = { maxDuration: 60 };

const UPDB_TABLE = 'UAPSIGHTINGS_1.uapsightings_1';
const BLUEBOOK_TABLE = 'BLUEBOOK.bluebook_cases';
const MAPPABLE = ['updb', 'hatch', 'bluebook'];
const CLUSTER_CAP = 2000;
const POINT_CAP = 500;
const POINT_ZOOM = 10;

// Grid precision (decimal places) per zoom. Cell ~1/25 of the visible span
// for the ~800px map iframe: 10deg cells at world view down to 0.01deg
// (~1 km) just before switching to individual points.
function precisionForZoom(zoom) {
  if (zoom <= 2) return -1;
  if (zoom <= 5) return 0;
  if (zoom <= 7) return 1;
  return 2; // zoom 8-9; >= POINT_ZOOM returns points instead
}

function parseBbox(raw) {
  const parts = String(raw || '').split(',').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
  let [minLng, minLat, maxLng, maxLat] = parts;
  minLat = Math.max(-90, Math.min(90, minLat));
  maxLat = Math.max(-90, Math.min(90, maxLat));
  if (minLat > maxLat) [minLat, maxLat] = [maxLat, minLat];
  const span = maxLng - minLng;
  if (span >= 360) return { minLng: -180, minLat, maxLng: 180, maxLat };
  if (span <= 0) return null;
  // Wrap into [-180, 180]; a result with minLng > maxLng crosses the
  // antimeridian (Leaflet with worldCopyJump can report lng beyond +-180).
  minLng = ((((minLng + 180) % 360) + 360) % 360) - 180;
  maxLng = minLng + span;
  if (maxLng > 180) maxLng -= 360;
  return { minLng, minLat, maxLng, maxLat };
}

function inBbox(lat, lng, bbox) {
  if (lat < bbox.minLat || lat > bbox.maxLat) return false;
  return bbox.minLng <= bbox.maxLng
    ? lng >= bbox.minLng && lng <= bbox.maxLng
    : lng >= bbox.minLng || lng <= bbox.maxLng;
}

// SQL fragment + values for the bbox against latitude/longitude columns.
function bboxSql(bbox, latCol = 'latitude', lngCol = 'longitude') {
  const lng =
    bbox.minLng <= bbox.maxLng
      ? `${lngCol} BETWEEN ? AND ?`
      : `(${lngCol} >= ? OR ${lngCol} <= ?)`;
  return {
    sql: `${latCol} BETWEEN ? AND ? AND ${lng}`,
    values: [bbox.minLat, bbox.maxLat, bbox.minLng, bbox.maxLng],
  };
}

const VALID_COORDS =
  'latitude IS NOT NULL AND longitude IS NOT NULL ' +
  'AND latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180 ' +
  'AND NOT (latitude = 0 AND longitude = 0)';

async function fetchUpdb(bbox, zoom, cap) {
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
    const box = bboxSql(bbox);
    const [[counts]] = await connection.query(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN ${box.sql} THEN 1 ELSE 0 END) AS inView
       FROM ${UPDB_TABLE} WHERE ${VALID_COORDS}`,
      box.values
    );
    const base = {
      total: Number(counts.total),
      inView: Number(counts.inView || 0),
    };

    if (zoom >= POINT_ZOOM) {
      const [rows] = await connection.query(
        `SELECT ROUND(latitude, 5) AS lat, ROUND(longitude, 5) AS lng,
                city, country, DATE_FORMAT(date, '%Y-%m-%d') AS date,
                source, '' AS shape, LEFT(description, 240) AS description
         FROM ${UPDB_TABLE}
         WHERE ${VALID_COORDS} AND ${box.sql}
         ORDER BY date DESC LIMIT ${cap + 1}`,
        box.values
      );
      return {
        ...base,
        truncated: rows.length > cap,
        // Number(): ROUND/AVG can come back as DECIMAL strings via mysql2.
        points: rows
          .slice(0, cap)
          .map((r) => ({ ...r, lat: Number(r.lat), lng: Number(r.lng), dataset: 'updb' })),
      };
    }

    // Precision comes from the fixed zoom table above, never from user input,
    // so interpolating it is safe (ROUND's 2nd arg can't be a placeholder
    // in GROUP BY on all MySQL/TiDB versions).
    const p = precisionForZoom(zoom);
    const [rows] = await connection.query(
      `SELECT ROUND(AVG(latitude), 5) AS lat, ROUND(AVG(longitude), 5) AS lng,
              COUNT(*) AS count
       FROM ${UPDB_TABLE}
       WHERE ${VALID_COORDS} AND ${box.sql}
       GROUP BY ROUND(latitude, ${p}), ROUND(longitude, ${p})
       ORDER BY count DESC LIMIT ${cap + 1}`,
      box.values
    );
    return {
      ...base,
      truncated: rows.length > cap,
      clusters: rows
        .slice(0, cap)
        .map((r) => ({
          lat: Number(r.lat),
          lng: Number(r.lng),
          count: Number(r.count),
          dataset: 'updb',
        })),
    };
  } finally {
    if (connection) await connection.end().catch(() => {});
  }
}


const BB_LAT = 'CAST(lat AS DECIMAL(10,6))';
const BB_LNG = 'CAST(lon AS DECIMAL(10,6))';
const BB_VALID =
  "lat IS NOT NULL AND lat <> '' AND lon IS NOT NULL AND lon <> '' " +
  `AND ${BB_LAT} BETWEEN -90 AND 90 AND ${BB_LNG} BETWEEN -180 AND 180 ` +
  `AND NOT (${BB_LAT} = 0 AND ${BB_LNG} = 0)`;

function dbConnection() {
  return mysql.createConnection({
    host: process.env.DB_HOST,
    port: 4000,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    ssl: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
    connectTimeout: 10000,
  });
}

async function fetchBluebook(bbox, zoom, cap) {
  let connection;
  try {
    connection = await dbConnection();
    const box = bboxSql(bbox, BB_LAT, BB_LNG);
    const [[counts]] = await connection.query(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN ${box.sql} THEN 1 ELSE 0 END) AS inView
       FROM ${BLUEBOOK_TABLE} WHERE ${BB_VALID}`,
      box.values
    );
    const base = { total: Number(counts.total), inView: Number(counts.inView || 0) };
    if (zoom >= POINT_ZOOM) {
      const [rows] = await connection.query(
        `SELECT ROUND(${BB_LAT}, 5) AS lat, ROUND(${BB_LNG}, 5) AS lng,
                place AS city, admin1 AS location, country_code AS country,
                CONCAT_WS('-', year, LPAD(month, 2, '0')) AS date,
                'Project Blue Book' AS source, '' AS shape,
                LEFT(title, 240) AS description
         FROM ${BLUEBOOK_TABLE}
         WHERE ${BB_VALID} AND ${box.sql}
         ORDER BY year DESC, month DESC LIMIT ${cap + 1}`,
        box.values
      );
      return {
        ...base,
        truncated: rows.length > cap,
        points: rows.slice(0, cap).map((r) => ({
          ...r, lat: Number(r.lat), lng: Number(r.lng), dataset: 'bluebook',
        })),
      };
    }
    const p = precisionForZoom(zoom);
    const [rows] = await connection.query(
      `SELECT ROUND(AVG(${BB_LAT}), 5) AS lat, ROUND(AVG(${BB_LNG}), 5) AS lng,
              COUNT(*) AS count
       FROM ${BLUEBOOK_TABLE}
       WHERE ${BB_VALID} AND ${box.sql}
       GROUP BY ROUND(${BB_LAT}, ${p}), ROUND(${BB_LNG}, ${p})
       ORDER BY count DESC LIMIT ${cap + 1}`,
      box.values
    );
    return {
      ...base,
      truncated: rows.length > cap,
      clusters: rows.slice(0, cap).map((r) => ({
        lat: Number(r.lat), lng: Number(r.lng),
        count: Number(r.count), dataset: 'bluebook',
      })),
    };
  } finally {
    if (connection) await connection.end().catch(() => {});
  }
}

// Latest UPDB reports that have coordinates (the dataset's most recent
// entries, not live reports) for the recent-sightings pulse/list.
async function fetchRecent(limit = 12) {
  let connection;
  try {
    connection = await dbConnection();
    const [rows] = await connection.query(
      `SELECT ROUND(latitude, 5) AS lat, ROUND(longitude, 5) AS lng,
              city, country, DATE_FORMAT(date, '%Y-%m-%d') AS date,
              source, '' AS shape, LEFT(description, 240) AS description
       FROM ${UPDB_TABLE}
       WHERE ${VALID_COORDS} AND date IS NOT NULL AND date <= CURDATE()
       ORDER BY date DESC LIMIT ${limit}`
    );
    return rows.map((r) => ({
      ...r, lat: Number(r.lat), lng: Number(r.lng), dataset: 'updb',
    }));
  } finally {
    if (connection) await connection.end().catch(() => {});
  }
}

function fetchHatch(bbox, zoom, cap) {
  const { lat, lng, date, loc, desc } = hatchPoints;
  const base = { total: lat.length, inView: 0 };

  if (zoom >= POINT_ZOOM) {
    const matches = [];
    for (let i = 0; i < lat.length; i += 1) {
      if (inBbox(lat[i], lng[i], bbox)) matches.push(i);
    }
    base.inView = matches.length;
    // Even stride sample when capped, so the 500 shown spread across the
    // whole (roughly chronological) file instead of only its oldest entries.
    const stride = Math.max(1, Math.ceil(matches.length / cap));
    const points = [];
    for (let i = 0; i < matches.length && points.length < cap; i += stride) {
      const j = matches[i];
      points.push({
        lat: lat[j],
        lng: lng[j],
        city: loc[j],
        country: '',
        date: date[j],
        source: 'Hatch',
        shape: '',
        description: desc[j],
        dataset: 'hatch',
      });
    }
    return { ...base, truncated: matches.length > cap, points };
  }

  const factor = 10 ** precisionForZoom(zoom);
  const cells = new Map();
  for (let i = 0; i < lat.length; i += 1) {
    if (!inBbox(lat[i], lng[i], bbox)) continue;
    base.inView += 1;
    const key = `${Math.round(lat[i] * factor)},${Math.round(lng[i] * factor)}`;
    const cell = cells.get(key) || { sumLat: 0, sumLng: 0, count: 0 };
    cell.sumLat += lat[i];
    cell.sumLng += lng[i];
    cell.count += 1;
    cells.set(key, cell);
  }
  const clusters = [...cells.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, cap)
    .map((c) => ({
      lat: Math.round((c.sumLat / c.count) * 1e5) / 1e5,
      lng: Math.round((c.sumLng / c.count) * 1e5) / 1e5,
      count: c.count,
      dataset: 'hatch',
    }));
  return { ...base, truncated: cells.size > cap, clusters };
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ status: 'error', error: 'GET only' });
  }
  if (req.query.recentOnly === '1') {
    try {
      const recent = await fetchRecent(12);
      res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
      return res.status(200).json({
        status: 'success',
        recent,
        note: 'Most recent UPDB reports with coordinates in the dataset.',
      });
    } catch (error) {
      console.error('Map recent error:', error.message);
      return res.status(502).json({ status: 'error', error: 'Recent sightings temporarily unavailable' });
    }
  }
  const bbox = parseBbox(req.query.bbox);
  if (!bbox) {
    return res.status(400).json({
      status: 'error',
      error: 'bbox must be minLng,minLat,maxLng,maxLat',
    });
  }
  const zoom = Math.max(0, Math.min(16, parseInt(req.query.zoom, 10) || 2));
  const raw = String(req.query.dataset || 'all');
  const selected = raw === 'all'
    ? MAPPABLE
    : [...new Set(raw.split(',').map((d) => d.trim()).filter((d) => MAPPABLE.includes(d)))];
  if (!selected.length) {
    return res.status(400).json({
      status: 'error',
      error: 'dataset must be all or a comma list of updb,hatch,bluebook',
    });
  }
  const mode = zoom >= POINT_ZOOM ? 'points' : 'clusters';
  const totalCap = mode === 'points' ? POINT_CAP : CLUSTER_CAP;
  const cap = Math.max(50, Math.floor(totalCap / selected.length));

  const datasets = {};
  const items = [];
  const warnings = [];
  const fetchers = { updb: fetchUpdb, hatch: fetchHatch, bluebook: fetchBluebook };

  for (const ds of selected) {
    try {
      const result = await fetchers[ds](bbox, zoom, cap);
      datasets[ds] = {
        total: result.total,
        inView: result.inView,
        returned: result[mode].length,
        truncated: result.truncated,
      };
      items.push(...result[mode]);
    } catch (error) {
      console.error(`Map ${ds} error:`, error.message);
      if (selected.length === 1) {
        return res.status(502).json({ status: 'error', error: 'Map data temporarily unavailable' });
      }
      warnings.push(`${ds.toUpperCase()} temporarily unavailable.`);
      datasets[ds] = { total: null, inView: null, returned: 0, truncated: false };
    }
  }

  res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
  return res.status(200).json({
    status: 'success',
    dataset: selected.join(','),
    zoom,
    mode,
    bbox,
    datasets,
    ...(warnings.length ? { warning: warnings.join(' ') } : {}),
    note:
      'UPDB and Project Blue Book are live from TiDB; HATCH coordinates are ' +
      'a precomputed extract of hatch_udb.json. Main and GEIPAN have no ' +
      'coordinate columns and cannot be plotted. Datasets overlap, so ' +
      'counts are records, not unique sightings.',
    [mode]: items,
  });
}
