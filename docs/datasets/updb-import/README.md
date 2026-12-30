# SKYWATCH — Full UPDB Import Pack

Goal: grow `UAPSIGHTINGS_1.uapsightings_1` from **39,202 rows** to the full
UPDB corpus, so SKYWATCH shows the complete dataset instead of a slice.

**Honest headline first:** this does **not** quite pass 500k on its own.
Site total now 192,259 + ~292k new UPDB rows ≈ **484k–490k**. Still a huge
jump (2.5×), but "500,000+ records" would remain untrue until another
~10–16k records come from somewhere else. Do not put 500k on the site yet.

---

## 1. Where the dataset is

| | |
|---|---|
| Source | Hugging Face mirror: **findjammer/updb** — https://huggingface.co/datasets/findjammer/updb |
| File | `phenom_reportview_all.csv.zip` — **222 MB zipped** (221,945,705 bytes), public, no login |
| Direct download | https://huggingface.co/datasets/findjammer/updb/resolve/main/phenom_reportview_all.csv.zip |
| Uploaded | 16 Apr 2023, 2 commits, no dataset card, no licence metadata |
| Rows | 336,665 CSV rows / ~331,008 reports (12 sources, ~1890–2023; NUFORC ~145k is the biggest) |
| Unzipped | Expect roughly 700 MB–1 GB of CSV (descriptions are long text) |

This is a mirror of the legacy **UPDB.app** "phenom" report view — the same
shape as the table already in TiDB, which is why the columns line up.
Independent analysis of the same corpus: https://github.com/thomhastings/updb-analysis
(331,008 reports, `api.report` 336,665 rows — that gap means ~5.6k rows are
internal duplicates/joins, which the import script dedupes by `id`).

### Schema (CSV header, confirmed from the HF preview)

```
city, country, date, date_detail, description, district, geoname_id, id,
latitude, longitude, location, other, source, source_id, ts, water, word_count
```

The SKYWATCH API (`pages/api/sightings/index.js`) reads only:
`id, city, country, date, date_detail, description, district, latitude,
longitude, source, source_id` — and deliberately excludes the huge `ts`
text-search blob. So the import **drops** `geoname_id, location, other,
water, word_count` and, by default, `ts` too (see §5). Nothing on the site
reads those columns today.

Live API check (30 Dec 2026): `dataset=updb&limit=5` returns `total: 39202`,
ids like `5281816`, `date` as a timestamp, `latitude`/`longitude` as
**strings** (`""` when missing), `source_id` as a number, newest rows are
MUFON April 2022. That matches this CSV's shape and confirms the existing
39,202 are a subset (looks MUFON-heavy / recent slice) of the same corpus.

### Licence / terms — read this

- The HF mirror has **no licence declared** (no card, no licence tag).
  "Publicly downloadable" is not the same as "licensed for reuse".
- UPDB itself aggregated other people's reports (NUFORC, MUFON, government
  archives, etc.). Those sources retain whatever rights they had; MUFON and
  NUFORC material in particular is not public domain just because it was
  scraped into UPDB.
- Practical risk for a free, attributed, non-commercial sightings browser is
  low, but it is not zero. Mitigations: keep the `source` column visible/
  credited on the site (already stored), add a "data: UPDB / original
  sources" credit line, don't sell the dataset, and be ready to remove a
  source if its owner objects. Note SKYWATCH has a Donate/Pro tier — the
  closer it gets to commercial, the more this matters.

---

## 2. Recommended route: local Node script (this pack)

Why: dedupe against existing rows, resume after interruption, dry-run
first, no 250 MiB console limit, credentials never leave your PC.
Estimated time: scanning 336k rows locally is minutes; inserts at
500 rows/batch over a home connection to TiDB Cloud — realistically
**15–60 minutes** depending on upload speed and RU throttling. It is
idempotent: if it dies, re-run it (with or without `--resume`) and it
skips everything already imported.

### Step by step (Michael, on your PC)

1. **Check quota first.** TiDB Cloud console → your Starter instance →
   overview → "Usage this month". Note row storage used / 5 GiB and RUs
   used / 50M. If row storage is already near 5 GiB, stop and tell Muse
   before importing (see §5).
2. **Download** the zip (222 MB) from the link above, unzip it. You get
   `phenom_reportview_all.csv`.
3. Put the CSV next to `import.mjs` in this folder, open a terminal here:
   ```
   npm install
   ```
4. **Preflight SQL** (optional but recommended): run queries 1–6 in
   `verify.sql` in the TiDB Cloud SQL Editor. Query 1 (`SHOW CREATE TABLE`)
   tells us if `id` is a primary/unique key — the script works either way,
   but we want to know. Screenshot/paste the result to Muse if unsure.
5. **Set env vars locally** (PowerShell example — same values as Vercel;
   get them from Vercel project → Settings → Environment Variables, or
   TiDB console → Connect):
   ```powershell
   $env:DB_HOST = "gateway01.….prod.aws.tidbcloud.com"
   $env:DB_USER = "<prefix>.root"
   $env:DB_PASSWORD = "<paste here, in your terminal only>"
   $env:DB_NAME = "UAPSIGHTINGS_1"
   ```
   ⚠️ Never paste the password into chat with Muse, Discord, or a file
   you commit. Terminal-only, this session only.
6. **Dry-run** (connects, loads existing ids, counts, writes nothing):
   ```
   node import.mjs --file phenom_reportview_all.csv --dry-run
   ```
   Check the summary: `alreadyInDb` should be ≈39,202 (the overlap),
   `inserted` (would-insert) ≈292k, `junk` small. If `alreadyInDb` is 0,
   STOP — that would mean the ids don't match the existing table and we'd
   double everything. Tell Muse.
7. **Import:**
   ```
   node import.mjs --file phenom_reportview_all.csv --write
   ```
   Progress prints every batch. Interrupted? Re-run with `--resume`, or
   just re-run the same command — already-imported ids are skipped.
8. **Verify:** run queries 7–12 in `verify.sql`, then check the site:
   `https://skywatch-uap-sigthings.vercel.app/api/sightings?dataset=updb&limit=1`
   should report the new total (~331k–337k).
9. Clear the env vars / close the terminal when done.

Script safety details: refuses to run if a NOT NULL column it doesn't fill
has no default (e.g. if `ts` is NOT NULL it tells you to re-run with
`--with-ts`); junk rows (no/invalid `id`) are counted and skipped;
non-numeric `source_id` becomes NULL; bad dates become NULL instead of
failing a batch; `INSERT IGNORE` + existing-id skip = double dedupe.

---

## 3. Alternative routes (and why they're second choice)

### A. TiDB Cloud console — Import local CSV
Console → instance → **Data → Import** → upload CSV.
Limits (PingCAP docs): **Starter only, one CSV per task, ≤250 MiB**, into a
**new or empty table only** — it will not merge into the existing
39,202-row table. The raw CSV is far over 250 MiB unzipped.
Workaround this pack supports:
```
node import.mjs --file phenom_reportview_all.csv --export-clean ./clean
```
writes trimmed, deduped chunks <200 MiB (no DB needed). Import each chunk
into a staging table (e.g. `updb_staging`), then merge:
```sql
INSERT IGNORE INTO UAPSIGHTINGS_1.uapsightings_1
  (id, city, country, date, date_detail, description, district,
   latitude, longitude, source, source_id)
SELECT id, city, country, date, date_detail, description, district,
       latitude, longitude, source, source_id
FROM UAPSIGHTINGS_1.updb_staging;
```
(Caveat: `INSERT IGNORE` only dedupes if `id` is PK/unique in the target.
If it isn't, add `WHERE id NOT IN (SELECT id FROM …uapsightings_1)` —
slow but one-off. Then `DROP TABLE updb_staging` to reclaim quota.)
Verdict: workable, but more manual steps and staging doubles storage
during the merge. Use only if running Node locally is a problem.
Docs: https://docs.pingcap.com/tidbcloud/tidb-cloud-import-local-files.md

### B. `LOAD DATA LOCAL INFILE`
TiDB supports the syntax, but on Cloud Starter the `local_infile` capability
is commonly disabled/restricted, CSV parsing of embedded newlines/quotes is
exactly where LOAD DATA bites, and dedupe/resume would be manual.
Verdict: try only if you enjoy debugging; the script does the same job
with guardrails.

### C. TiDB Lightning / Dumpling / `IMPORT INTO`
Lightning and Dumpling are for self-managed TiDB / Dedicated clusters.
On Starter, `IMPORT INTO … FROM FILE` only accepts files in **S3 or
Alibaba OSS** (not your PC, not a URL), and imports into empty tables.
That means creating an S3 bucket + cross-account IAM for a one-off job.
Verdict: overkill; not recommended for Starter.
Docs: https://docs.pingcap.com/tidbcloud/import-csv-files-serverless/

### D. Server-side import endpoint on Vercel (using existing env creds)
Idea: add a temporary API route that downloads the zip, parses, inserts,
guarded by a secret header; trigger once; delete the route.
Pros: no password handling by Michael; creds stay in Vercel.
Cons — and they're decisive:
- **Vercel function limits**: 60s max duration on this project
  (`maxDuration: 60`), memory caps, no persistent disk. 336k rows /
  ~1 GB CSV cannot be parsed+inserted in one invocation; you'd need a
  chunked, resumable, multi-trigger design — a lot of new code whose only
  job is to be deleted.
- **Security surface**: a public endpoint that writes to the production DB
  and fetches a remote file. One leaked/guessed secret or one forgotten
  deletion = anyone can re-trigger writes or point it at junk. It would
  need a long random secret in env, constant-time compare, and prompt
  removal — all doable, all risk for zero benefit over running locally.
- RU/storage burn is identical either way.
Verdict: **not recommended.** The local script is safer and simpler.
If Michael truly can't run Node locally, route A (console + clean chunks)
is the fallback, still without exposing any endpoint.

---

## 4. Overlap, dedupe, junk — what to expect

- Existing 39,202 rows should be an id-subset of the CSV (same corpus,
  same id space — live ids ~5.28M). Dry-run proves it: `alreadyInDb`
  ≈ 39,202 expected. Anything far off = stop and investigate.
- CSV internal duplicates: ~5.6k (336,665 rows vs 331,008 reports).
  Script keeps first occurrence per `id`.
- Junk rows: missing/invalid `id` (skipped), empty descriptions (kept —
  the existing table already has some, e.g. a 2022 MUFON row with blank
  description and no coordinates), missing lat/lon (kept as `""`, matching
  existing rows — those reports just won't plot on the map), non-numeric
  `source_id` (→ NULL), zero/garbled dates (→ NULL).
- Net new rows: **≈287k–292k**. New UPDB total ≈331k–337k.
  New site total ≈479k–490k. **Not 500k** (see headline).

## 5. TiDB Starter (ex-Serverless) free-tier reality

- Free quota per instance: **5 GiB row storage + 5 GiB columnar +
  50M Request Units/month**, up to 5 instances. At quota, the instance
  **denies new connections** until the month resets or you set a spending
  limit — i.e. blowing the quota takes SKYWATCH's API down, not just the
  import. This is the main risk of the whole job.
- Storage estimate: ~292k new rows × ~1–2 KB description each ≈
  **0.3–0.6 GB** of text, plus indexes/overhead. Comfortably inside 5 GiB
  *if* current usage (main 134,941 + hatch + UPDB 39,202 with `ts` blobs)
  isn't already most of the quota — hence step 1 in §2. Importing `ts`
  as well would roughly double the new data for a column the site doesn't
  read: don't, unless preflight shows `ts` is NOT NULL with no default.
- RU estimate: writes of ~0.5 GB plus index maintenance will spike RU
  usage (PingCAP explicitly warns import causes RU spikes). Against a
  50M/month budget it should fit in a fresh month, but don't run the
  import in the last days of a month where the site has already burned
  most of the 50M — check "Usage this month" first, ideally import early
  in a billing month. If RU runs out mid-import, the script errors,
  connections get denied, and you wait for reset (site down meanwhile) or
  add a spending limit. Mitigation: check usage, import early-month,
  keep batch size at 500 (don't crank it).
- Columnar replica: if TiFlash replication is on for this table, columnar
  storage grows too (separate 5 GiB quota). Same check covers it.

## 6. Files in this pack

- `README.md` — this file
- `import.mjs` — importer (dry-run / write / resume / export-clean)
- `package.json` — one dependency: `mysql2` (same driver the site uses)
- `verify.sql` — preflight + post-import verification queries

Nothing here has been pushed to GitHub, and no dataset was downloaded to
build this pack (222 MB zip noted, not fetched; script tested on a small
synthetic sample covering quoted newlines, duplicates, junk ids and
non-numeric `source_id`).
