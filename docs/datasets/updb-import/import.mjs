#!/usr/bin/env node
// SKYWATCH — full UPDB import into TiDB (UAPSIGHTINGS_1.uapsightings_1)
//
// Reads phenom_reportview_all.csv (unzipped from the Hugging Face mirror)
// and inserts rows that are not already present, deduped by `id`.
//
// Safety properties:
//  - Dry-run by default counts only; nothing is written without --write.
//  - Existing ids are loaded from the table first and skipped, so overlap
//    with the current 39,202 rows is handled even if `id` has no unique key.
//  - Duplicate ids inside the CSV itself are also skipped (first wins).
//  - INSERT IGNORE is used as a second line of defence if a PK/unique key
//    does exist on `id`.
//  - Checkpoint file records progress; --resume skips already-scanned rows.
//    Re-running from scratch is also safe (idempotent) because of the
//    existing-id check — it just re-scans.
//  - Credentials come ONLY from environment variables you set locally.
//    Never paste the DB password into chat, a file in git, or this script.
//
// Usage:
//   npm install            (installs mysql2, the only dependency)
//   node import.mjs --file phenom_reportview_all.csv --dry-run
//   node import.mjs --file phenom_reportview_all.csv --write
//   node import.mjs --file phenom_reportview_all.csv --write --resume
//   node import.mjs --file phenom_reportview_all.csv --export-clean ./clean
//
// Env vars (same names as the Vercel project):
//   DB_HOST, DB_USER (TiDB format: <prefix>.root), DB_PASSWORD,
//   DB_NAME (optional, default UAPSIGHTINGS_1), DB_PORT (default 4000),
//   DB_TABLE (optional, default uapsightings_1)

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

// ---------- args ----------
const args = process.argv.slice(2);
const opt = (name, def = null) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def;
};
const flag = (name) => args.includes(name);

const FILE = opt('--file');
const WRITE = flag('--write');
const RESUME = flag('--resume');
const WITH_TS = flag('--with-ts');
const EXPORT_DIR = opt('--export-clean');
const BATCH = parseInt(opt('--batch', '500'), 10);
const LIMIT = parseInt(opt('--limit', '0'), 10); // 0 = all
const CHECKPOINT = opt('--checkpoint', 'checkpoint.json');

if (!FILE) {
  console.error('Missing --file <phenom_reportview_all.csv>');
  process.exit(2);
}
if (!fs.existsSync(FILE)) {
  console.error(`File not found: ${FILE}  (unzip phenom_reportview_all.csv.zip first)`);
  process.exit(2);
}

// Columns the SKYWATCH API actually reads (pages/api/sightings/index.js).
// The CSV has extra columns (geoname_id, location, other, water, word_count,
// ts) which are dropped unless --with-ts is given. `ts` is a huge text-search
// blob the current API deliberately excludes; importing it roughly doubles
// storage and RU burn for no site benefit.
const COLUMNS = ['id', 'city', 'country', 'date', 'date_detail', 'description',
  'district', 'latitude', 'longitude', 'source', 'source_id'];
const INSERT_COLUMNS = WITH_TS ? [...COLUMNS, 'ts'] : COLUMNS;

// ---------- streaming RFC4180 CSV parser (quoted fields, embedded newlines) ----------
async function* csvRows(file) {
  const stream = fs.createReadStream(file, { encoding: 'utf8', highWaterMark: 1 << 20 });
  let field = '', row = [], inQuotes = false, pendingQuote = false;
  for await (const chunk of stream) {
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk[i];
      if (pendingQuote) {
        pendingQuote = false;
        if (c === '"') { field += '"'; continue; }
        inQuotes = false; // fall through, c is a delimiter/newline
      }
      if (inQuotes) {
        if (c === '"') pendingQuote = true;
        else field += c;
      } else if (c === '"') {
        inQuotes = true;
      } else if (c === ',') {
        row.push(field); field = '';
      } else if (c === '\n') {
        row.push(field); field = '';
        yield row; row = [];
      } else if (c !== '\r') {
        field += c;
      }
    }
  }
  if (field.length || row.length) { row.push(field); yield row; }
}

// ---------- value cleaning ----------
// Live API shows latitude/longitude as strings ("" when missing), so they are
// passed through as text. id/source_id come back as numbers.
function cleanRow(rec) {
  const id = Number(rec.id);
  if (!Number.isInteger(id) || id <= 0) return null; // junk row
  const sid = rec.source_id === '' || rec.source_id == null ? null : Number(rec.source_id);
  return {
    id,
    city: rec.city || null,
    country: rec.country || null,
    // CSV date looks like "2000-09-19 03:00:00.0" — strip fractional part.
    // Junk/zero dates become NULL rather than failing the batch.
    date: /^\d{4}-\d{2}-\d{2}/.test(rec.date || '') && !rec.date.startsWith('0000')
      ? rec.date.replace(/\.\d+$/, '') : null,
    date_detail: rec.date_detail || null,
    description: rec.description || null,
    district: rec.district || null,
    latitude: rec.latitude ?? '',
    longitude: rec.longitude ?? '',
    source: rec.source || null,
    source_id: Number.isInteger(sid) ? sid : null,
    ts: rec.ts || null,
  };
}

const csvEscape = (v) => {
  if (v == null) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

// ---------- main ----------
const stats = { scanned: 0, junk: 0, dupInFile: 0, alreadyInDb: 0, inserted: 0, ignoredByDb: 0, exported: 0 };
const seen = new Set();
const started = Date.now();
const elapsed = () => ((Date.now() - started) / 1000).toFixed(0) + 's';

let skipRows = 0;
if (RESUME && fs.existsSync(CHECKPOINT)) {
  skipRows = JSON.parse(fs.readFileSync(CHECKPOINT, 'utf8')).scanned || 0;
  console.log(`Resuming: skipping first ${skipRows} data rows from checkpoint.`);
}
const saveCheckpoint = () => fs.writeFileSync(CHECKPOINT, JSON.stringify(
  { file: FILE, scanned: stats.scanned, inserted: stats.inserted, at: new Date().toISOString() }, null, 2));

// Export-clean mode: no DB needed. Writes trimmed, deduped CSV chunks of
// <200 MiB for the TiDB Cloud console local-file import (250 MiB limit,
// empty/new table only — see README).
let exportStream = null, exportBytes = 0, exportPart = 0;
function exportRow(values) {
  const line = values.map(csvEscape).join(',') + '\n';
  if (!exportStream || exportBytes + line.length > 200 * 1024 * 1024) {
    if (exportStream) exportStream.end();
    exportPart++;
    const name = path.join(EXPORT_DIR, `updb_clean.${String(exportPart).padStart(3, '0')}.csv`);
    exportStream = fs.createWriteStream(name);
    const header = INSERT_COLUMNS.join(',') + '\n';
    exportStream.write(header);
    exportBytes = header.length;
    console.log(`Exporting to ${name}`);
  }
  exportStream.write(line);
  exportBytes += line.length;
  stats.exported++;
}

let conn = null;
const existingIds = new Set();

if (!EXPORT_DIR) {
  const { DB_HOST, DB_USER, DB_PASSWORD } = process.env;
  if (!DB_HOST || !DB_USER || !DB_PASSWORD) {
    console.error('Set DB_HOST, DB_USER and DB_PASSWORD in your environment first (see README).');
    console.error('Do NOT paste the password into chat or commit it anywhere.');
    process.exit(2);
  }
  const mysql = (await import('mysql2/promise')).default;
  conn = await mysql.createConnection({
    host: DB_HOST,
    port: parseInt(process.env.DB_PORT || '4000', 10),
    user: DB_USER,
    password: DB_PASSWORD,
    database: process.env.DB_NAME || 'UAPSIGHTINGS_1',
    ssl: { minVersion: 'TLSv1.2', rejectUnauthorized: true }, // same as the site API
    connectTimeout: 30000,
  });
  const table = process.env.DB_TABLE || 'uapsightings_1';

  // Preflight: show the real schema so type/PK assumptions are verified,
  // and fail early if a NOT NULL column we don't fill has no default.
  const [createRows] = await conn.query(`SHOW CREATE TABLE \`${table}\``);
  console.log('\n--- SHOW CREATE TABLE (check id PK/unique + column types) ---');
  console.log(Object.values(createRows[0])[1]);
  console.log('----------------------------------------------------------------\n');

  const [cols] = await conn.query(
    `SELECT COLUMN_NAME, IS_NULLABLE, COLUMN_DEFAULT, EXTRA
       FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`, [table]);
  const blockers = cols.filter(c =>
    c.IS_NULLABLE === 'NO' && c.COLUMN_DEFAULT == null &&
    !String(c.EXTRA).includes('auto_increment') &&
    !INSERT_COLUMNS.includes(c.COLUMN_NAME));
  if (blockers.length) {
    console.error('STOP: NOT NULL columns with no default that this script does not fill:',
      blockers.map(c => c.COLUMN_NAME).join(', '));
    console.error('If that is `ts`, re-run with --with-ts. Otherwise ask Muse before forcing it.');
    await conn.end();
    process.exit(1);
  }

  const [[{ total }]] = await conn.query(`SELECT COUNT(*) AS total FROM \`${table}\``);
  console.log(`Table ${table} currently has ${total} rows. Loading existing ids for dedupe...`);
  const [idRows] = await conn.query(`SELECT id FROM \`${table}\` WHERE id IS NOT NULL`);
  for (const r of idRows) existingIds.add(Number(r.id));
  console.log(`Loaded ${existingIds.size} existing ids. Mode: ${WRITE ? 'WRITE' : 'DRY-RUN (no writes)'}`);
} else {
  fs.mkdirSync(EXPORT_DIR, { recursive: true });
  console.log('Export-clean mode: no DB connection, writing trimmed CSV chunks.');
}

const table = process.env.DB_TABLE || 'uapsightings_1';
let batch = [];
async function flush() {
  if (!batch.length) return;
  if (WRITE && conn) {
    const placeholders = batch.map(() => `(${INSERT_COLUMNS.map(() => '?').join(',')})`).join(',');
    const values = batch.flatMap(r => INSERT_COLUMNS.map(c => r[c]));
    const [res] = await conn.query(
      `INSERT IGNORE INTO \`${table}\` (${INSERT_COLUMNS.join(',')}) VALUES ${placeholders}`, values);
    stats.inserted += res.affectedRows;
    stats.ignoredByDb += batch.length - res.affectedRows;
  } else {
    stats.inserted += batch.length; // would-insert count in dry-run/export
  }
  batch = [];
  saveCheckpoint();
  console.log(`[${elapsed()}] scanned=${stats.scanned} inserted/would-insert=${stats.inserted} ` +
    `alreadyInDb=${stats.alreadyInDb} dupInFile=${stats.dupInFile} junk=${stats.junk}`);
}

let header = null;
for await (const row of csvRows(FILE)) {
  if (!header) {
    header = row.map(h => h.trim());
    const missing = COLUMNS.filter(c => !header.includes(c));
    if (missing.length) {
      console.error('CSV is missing expected columns:', missing.join(', '));
      console.error('Header found:', header.join(', '));
      process.exit(1);
    }
    console.log('CSV header:', header.join(', '));
    continue;
  }
  stats.scanned++;
  if (stats.scanned <= skipRows) continue;
  if (LIMIT && stats.scanned > LIMIT) break;

  const rec = {};
  header.forEach((h, i) => { rec[h] = row[i]; });
  const clean = cleanRow(rec);
  if (!clean) { stats.junk++; continue; }
  if (seen.has(clean.id)) { stats.dupInFile++; continue; }
  seen.add(clean.id);
  if (existingIds.has(clean.id)) { stats.alreadyInDb++; continue; }

  if (EXPORT_DIR) {
    exportRow(INSERT_COLUMNS.map(c => clean[c]));
    if (stats.exported % 50000 === 0) { saveCheckpoint(); console.log(`[${elapsed()}] exported=${stats.exported}`); }
  } else {
    batch.push(clean);
    if (batch.length >= BATCH) await flush();
  }
}
await flush();
if (exportStream) exportStream.end();
saveCheckpoint();

console.log('\n=== DONE ===');
console.log(JSON.stringify({ ...stats, uniqueIdsInFile: seen.size, seconds: Math.round((Date.now() - started) / 1000) }, null, 2));
if (!WRITE && !EXPORT_DIR) console.log('Dry-run only — re-run with --write to import.');
if (conn) {
  const [[{ total }]] = await conn.query(`SELECT COUNT(*) AS total FROM \`${table}\``);
  console.log(`Table row count now: ${total}`);
  await conn.end();
}
