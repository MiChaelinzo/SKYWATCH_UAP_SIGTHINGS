#!/usr/bin/env node
// SKYWATCH geocoding enrichment — fills missing latitude/longitude in TiDB
// from city_geocode_lookup.csv (extracted from UFOSINT ufo_public.db).
//
// Targets:
//   GEIPAN.geipan_cases                              (city + department, France)
//   UAPSIGHTINGS_hatch_udb.UAPSIGHTINGS_hatch_udb_table (free-text `location`)
//
// Safety:
//   - DRY-RUN BY DEFAULT. Nothing is written unless you pass --write.
//   - Only rows with NULL/empty latitude are touched; existing coords are
//     never overwritten.
//   - Ambiguous matches (same city name, several distinct coordinates in
//     the same country) are SKIPPED and counted, never guessed.
//   - Password comes from the DB_PASSWORD environment variable in YOUR
//     terminal only. Never paste it into chat or commit it to a file.
//
// Usage (PowerShell, in this folder):
//   npm install
//   $env:DB_HOST = "gateway01.….prod.aws.tidbcloud.com"
//   $env:DB_USER = "<prefix>.root"
//   $env:DB_PASSWORD = "…"          # typed only in your terminal
//   node enrich.mjs                 # dry-run: report only
//   node enrich.mjs --write         # add columns if needed + update
//   node enrich.mjs --write --only geipan
//   node enrich.mjs --write --only hatch
//
// Optional env: DB_PORT (default 4000), DB_SSL_CA (path to CA cert if your
// TiDB connection requires it; TiDB Cloud Starter usually works with the
// default TLS settings below).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const WRITE = args.includes('--write');
const onlyIdx = args.indexOf('--only');
const ONLY = onlyIdx >= 0 ? String(args[onlyIdx + 1] || '').toLowerCase() : 'all';
const LOOKUP_FILE = path.join(here, 'city_geocode_lookup.csv');

// ---------- normalisation (must mirror extract_lookup.py) ----------
function norm(value) {
  if (value == null) return '';
  return String(value)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[.'’`]/g, '')
    .replace(/[-_/(),]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Hatch suffixes that are not ISO country codes / US states.
const SUFFIX_ALIAS = {
  FRANCE: 'FR', FR: 'FR', SWZ: 'CH', SWITZERLAND: 'CH', SP: 'ES', SPAIN: 'ES',
  RSA: 'ZA', 'SOUTH AFRICA': 'ZA', ONT: 'CA', ONTARIO: 'CA', QUE: 'CA',
  QUEBEC: 'CA', BC: 'CA', ALTA: 'CA', MAN: 'CA', SASK: 'CA',
  ENGLAND: 'GB', SCOTLAND: 'GB', WALES: 'GB', UK: 'GB',
  GERMANY: 'DE', ITALY: 'IT', JAPAN: 'JP', MEXICO: 'MX', BRAZIL: 'BR',
  ARGENTINA: 'AR', AUSTRALIA: 'AU', 'NEW ZEALAND': 'NZ', RUSSIA: 'RU',
  SWEDEN: 'SE', CHINA: 'CN', INDIA: 'IN', CHILE: 'CL', PERU: 'PE',
  HOLLAND: 'NL', NETHERLANDS: 'NL', BELGIUM: 'BE', PORTUGAL: 'PT',
  GREECE: 'GR', TURKEY: 'TR', IRAN: 'IR', IRAQ: 'IQ', EGYPT: 'EG',
  POLAND: 'PL', AUSTRIA: 'AT', DENMARK: 'DK', NORWAY: 'NO', FINLAND: 'FI',
  IRELAND: 'IE', ICELAND: 'IS', HUNGARY: 'HU', ROMANIA: 'RO',
  BULGARIA: 'BG', YUGOSLAVIA: 'RS', CZECHOSLOVAKIA: 'CZ',
};
const US_STATES = new Set(('AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC PR VI GU').split(' '));

// ---------- load lookup ----------
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 1; } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const [header, ...body] = rows;
  return body.filter((r) => r.length > 1).map((r) =>
    Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}

const lookupRows = parseCsv(fs.readFileSync(LOOKUP_FILE, 'utf8'));
const byCityCountry = new Map(); // "CITY|CC" -> [rows]
const byCityStateCountry = new Map(); // "CITY|ST|CC" -> row (highest sample_count)
const byCity = new Map(); // "CITY" -> [rows]
for (const r of lookupRows) {
  r.latitude = Number(r.latitude);
  r.longitude = Number(r.longitude);
  r.sample_count = Number(r.sample_count) || 0;
  const cc = `${r.city_norm}|${r.country_norm}`;
  if (!byCityCountry.has(cc)) byCityCountry.set(cc, []);
  byCityCountry.get(cc).push(r);
  const csc = `${r.city_norm}|${r.state_norm}|${r.country_norm}`;
  const prev = byCityStateCountry.get(csc);
  if (!prev || r.sample_count > prev.sample_count) byCityStateCountry.set(csc, r);
  if (!byCity.has(r.city_norm)) byCity.set(r.city_norm, []);
  byCity.get(r.city_norm).push(r);
}
console.log(`lookup: ${lookupRows.length.toLocaleString()} places loaded`);

// Resolve candidates to a single coordinate, or report ambiguity.
// Candidates within ~0.05 degrees (~5 km) of each other count as one place.
function resolve(candidates) {
  const valid = (candidates || []).filter(Boolean);
  if (!valid.length) return { status: 'miss' };
  const clusters = [];
  for (const r of valid) {
    const hit = clusters.find((c) =>
      Math.abs(c.latitude - r.latitude) < 0.05 && Math.abs(c.longitude - r.longitude) < 0.05);
    if (hit) hit.sample_count += r.sample_count;
    else clusters.push({ ...r });
  }
  if (clusters.length > 1) return { status: 'ambiguous', options: clusters.length };
  return { status: 'hit', row: clusters[0] };
}

// GEIPAN department codes for overseas territories -> ISO country.
const GEIPAN_OVERSEAS = {
  971: 'GP', 972: 'MQ', 973: 'GF', 974: 'RE', 975: 'PM', 976: 'YT',
  977: 'BL', 978: 'MF', 984: 'TF', 986: 'WF', 987: 'PF', 988: 'NC',
};

function matchGeipan(row) {
  // GEIPAN city values look like "LIMOGES (87) 11.04.1953",
  // "MARIGOT (LE)", "[AERO] DE X (ES.SCQ) VERS Y (UK.EDI) 24.10.2023".
  let cleaned = String(row.city || '');
  if (/\bVERS\b/i.test(cleaned)) return { status: 'miss' }; // flight route, not a place
  cleaned = cleaned
    .replace(/^\[[^\]]*\]\s*/, '')        // [AERO] / [CD47] tags
    .replace(/^BOLIDE\s*[—-]\s*/i, '')     // meteor reports
    .split('(')[0]                          // drop "(87) 11.04.1953"
    .split(',')[0]                          // first town if several listed
    .trim();
  const dept = String(row.department || '').trim();
  const country = GEIPAN_OVERSEAS[dept] || 'FR';
  const variants = [
    cleaned,
    cleaned.replace(/^(LE|LA|LES)\s+/i, ''),
    cleaned.replace(/\s+(LE|LA|LES)$/i, ''),
    cleaned.replace(/^SAINT-/i, 'ST-'),
    cleaned.replace(/^ST-/i, 'SAINT-'),
  ];
  for (const v of variants) {
    const res = resolve(byCityCountry.get(`${norm(v)}|${country}`));
    if (res.status !== 'miss') return res;
  }
  return { status: 'miss' };
}

function matchHatch(location) {
  const parts = String(location || '').split(',').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return { status: 'miss' };
  const city = norm(parts[0].replace(/^(NEAR|NR\.?)\s+/i, ''));
  if (!city || city.includes('UNKNOWN')) return { status: 'miss' };
  const suffix = parts.length > 1 ? norm(parts[parts.length - 1]) : '';

  if (US_STATES.has(suffix)) {
    const exact = byCityStateCountry.get(`${city}|${suffix}|US`);
    if (exact) return { status: 'hit', row: exact };
    return resolve(byCityCountry.get(`${city}|US`));
  }
  const country = SUFFIX_ALIAS[suffix] || (suffix.length === 2 ? suffix : '');
  if (country) {
    // Suffix might be a state/province/county inside that country.
    const exact = byCityStateCountry.get(`${city}|${suffix}|${country}`);
    if (exact) return { status: 'hit', row: exact };
    return resolve(byCityCountry.get(`${city}|${country}`));
  }
  if (suffix) {
    // County/region suffix (e.g. "DUNSTABLE, BEDFORDS"): try it as a state
    // in any country, then fall back to a globally-unique city name.
    const stateMatches = (byCity.get(city) || []).filter((r) => r.state_norm === suffix);
    const res = resolve(stateMatches);
    if (res.status === 'hit') return res;
  }
  return resolve(byCity.get(city));
}

// ---------- database ----------
const { DB_HOST, DB_USER, DB_PASSWORD } = process.env;
if (!DB_HOST || !DB_USER || !DB_PASSWORD) {
  console.error('Set DB_HOST, DB_USER and DB_PASSWORD in your terminal first (see header).');
  process.exit(1);
}
const conn = await mysql.createConnection({
  host: DB_HOST,
  port: Number(process.env.DB_PORT || 4000),
  user: DB_USER,
  password: DB_PASSWORD,
  ssl: process.env.DB_SSL_CA
    ? { ca: fs.readFileSync(process.env.DB_SSL_CA), minVersion: 'TLSv1.2' }
    : { minVersion: 'TLSv1.2', rejectUnauthorized: true },
});

async function tableColumns(db, table) {
  const [rows] = await conn.query(
    'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?',
    [db, table]);
  return new Set(rows.map((r) => r.COLUMN_NAME));
}

async function ensureCoordColumns(db, table, cols) {
  const wanted = [
    ['latitude', 'DOUBLE NULL'],
    ['longitude', 'DOUBLE NULL'],
    ['geocode_source', 'VARCHAR(64) NULL'],
    ['geocode_precision', 'VARCHAR(32) NULL'],
  ];
  for (const [name, type] of wanted) {
    if (cols.has(name)) continue;
    if (!WRITE) {
      console.log(`  [dry-run] would ALTER TABLE ${db}.${table} ADD COLUMN ${name} ${type}`);
    } else {
      await conn.query(`ALTER TABLE \`${db}\`.\`${table}\` ADD COLUMN \`${name}\` ${type}`);
      console.log(`  added column ${name} to ${db}.${table}`);
      cols.add(name);
    }
  }
}

async function enrich({ label, db, table, idCol, selectCols, matcher }) {
  console.log(`\n=== ${label}: ${db}.${table} ===`);
  const cols = await tableColumns(db, table);
  if (!cols.size) {
    console.log('  table not found — skipping (is it imported yet? right cluster?)');
    return;
  }
  await ensureCoordColumns(db, table, cols);
  const hasLat = cols.has('latitude');
  const whereMissing = hasLat
    ? "WHERE latitude IS NULL OR longitude IS NULL OR latitude = '' OR longitude = ''"
    : '';
  const [rows] = await conn.query(
    `SELECT ${selectCols} FROM \`${db}\`.\`${table}\` ${whereMissing}`);
  console.log(`  rows missing coordinates: ${rows.length.toLocaleString()}`);

  const stats = { hit: 0, ambiguous: 0, miss: 0 };
  const updates = [];
  const missSamples = [];
  for (const row of rows) {
    const res = matcher(row);
    stats[res.status] += 1;
    if (res.status === 'hit') {
      updates.push([res.row.latitude, res.row.longitude, 'ufosint-lookup', 'city', row[idCol]]);
    } else if (missSamples.length < 10) {
      missSamples.push(`${row[idCol]}: ${res.status}`);
    }
  }
  console.log(`  matched: ${stats.hit.toLocaleString()}  ambiguous (skipped): ${stats.ambiguous.toLocaleString()}  no match: ${stats.miss.toLocaleString()}`);
  if (missSamples.length) console.log(`  sample unmatched ids: ${missSamples.join(' · ')}`);

  if (!WRITE) {
    console.log('  [dry-run] no writes. Re-run with --write to apply.');
    return;
  }
  const BATCH = 500;
  let done = 0;
  for (let i = 0; i < updates.length; i += BATCH) {
    const batch = updates.slice(i, i + BATCH);
    // One UPDATE per row, batched in a transaction; idCol is unique per table.
    await conn.beginTransaction();
    try {
      for (const [lat, lng, src, prec, id] of batch) {
        await conn.query(
          `UPDATE \`${db}\`.\`${table}\` SET latitude = ?, longitude = ?, ` +
          `geocode_source = ?, geocode_precision = ? WHERE \`${idCol}\` = ? ` +
          'AND (latitude IS NULL OR longitude IS NULL)',
          [lat, lng, src, prec, id]);
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    }
    done += batch.length;
    console.log(`  updated ${done.toLocaleString()} / ${updates.length.toLocaleString()}`);
  }
}

try {
  if (ONLY === 'all' || ONLY === 'geipan') {
    await enrich({
      label: 'GEIPAN',
      db: 'GEIPAN',
      table: 'geipan_cases',
      idCol: 'case_id',
      selectCols: 'case_id, city, department, region',
      matcher: (row) => matchGeipan(row),
    });
  }
  if (ONLY === 'all' || ONLY === 'hatch') {
    await enrich({
      label: 'HATCH',
      db: 'UAPSIGHTINGS_hatch_udb',
      table: 'UAPSIGHTINGS_hatch_udb_table',
      idCol: 'source_id',
      selectCols: 'source_id, location',
      matcher: (row) => matchHatch(row.location),
    });
  }
  console.log(WRITE ? '\nDone (writes applied).' : '\nDry-run complete — nothing written.');
} finally {
  await conn.end();
}
