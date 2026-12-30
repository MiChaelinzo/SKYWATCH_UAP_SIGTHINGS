// Map clustering API — bbox/zoom aggregation, replaces downloading the
// 23.7 MB public/map/hatch_udb.json in the browser.
//
// GET /api/map?bbox=minLng,minLat,maxLng,maxLat&zoom=2&dataset=updb|hatch|all
//
// Datasets:
// - updb: live TiDB UAPSIGHTINGS_1.uapsightings_1 (has latitude/longitude),
//   aggregated in SQL with GROUP BY ROUND(lat, p), ROUND(lng, p).
// - hatch: the HATCH table has no known lat/lng columns (coords live in its
//   unverified `key_vals` blob), so hatch is served from the precomputed
//   compact extract in ./hatch-points.json (18,051 points, built from
//   hatch_udb.json by scripts/build-hatch-map-points.py) and aggregated in
//   memory with the same precision rules. Regenerate that file if the HATCH
//   source data changes; it is not live.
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
function bboxSql(bbox) {
  const lng =
    bbox.minLng <= bbox.maxLng
      ? 'longitude BETWEEN ? AND ?'
      : '(longitude >= ? OR longitude <= ?)';
  return {
    sql: `latitude BETWEEN ? AND ? AND ${lng}`,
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
                source, LEFT(description, 240) AS description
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
  const bbox = parseBbox(req.query.bbox);
  if (!bbox) {
    return res.status(400).json({
      status: 'error',
      error: 'bbox must be minLng,minLat,maxLng,maxLat',
    });
  }
  const zoom = Math.max(0, Math.min(16, parseInt(req.query.zoom, 10) || 2));
  const dataset = ['updb', 'hatch', 'all'].includes(req.query.dataset)
    ? req.query.dataset
    : 'all';
  const mode = zoom >= POINT_ZOOM ? 'points' : 'clusters';
  const totalCap = mode === 'points' ? POINT_CAP : CLUSTER_CAP;
  const cap = dataset === 'all' ? Math.floor(totalCap / 2) : totalCap;

  const datasets = {};
  const items = [];
  let warning;

  if (dataset !== 'updb') {
    const hatch = fetchHatch(bbox, zoom, cap);
    datasets.hatch = {
      total: hatch.total,
      inView: hatch.inView,
      returned: hatch[mode].length,
      truncated: hatch.truncated,
    };
    items.push(...hatch[mode]);
  }

  if (dataset !== 'hatch') {
    try {
      const updb = await fetchUpdb(bbox, zoom, cap);
      datasets.updb = {
        total: updb.total,
        inView: updb.inView,
        returned: updb[mode].length,
        truncated: updb.truncated,
      };
      items.push(...updb[mode]);
    } catch (error) {
      console.error('Map updb error:', error.message);
      if (dataset === 'updb') {
        return res
          .status(502)
          .json({ status: 'error', error: 'Map data temporarily unavailable' });
      }
      // dataset=all: degrade to hatch-only rather than failing the map.
      warning = 'UPDB dataset temporarily unavailable; showing HATCH only.';
      datasets.updb = { total: null, inView: null, returned: 0, truncated: false };
    }
  }

  res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
  return res.status(200).json({
    status: 'success',
    dataset,
    zoom,
    mode,
    bbox,
    datasets,
    ...(warning ? { warning } : {}),
    note:
      'UPDB is live from TiDB; HATCH coordinates are a precomputed extract ' +
      'of hatch_udb.json (the HATCH table has no lat/lng columns). ' +
      'Datasets overlap, so counts are records, not unique sightings.',
    [mode]: items,
  });
}
