# SKYWATCH — UFOSINT fuzzy-dedupe import pack

Goal: add UFOSINT sightings that SKYWATCH does **not** already have, so the
counter grows past 700k **without** simply double-counting Main/UPDB/HATCH.

**Honest headline first:** fuzzy dedupe cannot prove uniqueness. UFOSINT rows
share no IDs with SKYWATCH tables, so "already have it" can only be inferred
from date + city + country, or date + coordinates. Some duplicates will slip
through, some genuinely new sightings will be held out as ambiguous, and the
resulting counter is **records across datasets, not unique sightings** — the
site must keep saying so. The dry-run counts are the authority; the offline
estimate below is only a planning range.

**Nothing has been imported or written to TiDB by building this pack.**
The 699 MB `ufo_public.db` used for schema inspection was deleted afterwards;
Michael already has his own copy.

---

## 1. Source, verified 30 Dec 2026

| | |
|---|---|
| File | `ufo_public.db`, UFOSINT Explorer release **v0.17.0**, 699 MB |
| Download | https://github.com/UFOSINT/ufosint-explorer/releases/download/v0.17.0/ufo_public.db |
| SHA-256 | `0200337eb1eadabd337ac4f479fceceb5a810eec8ab072cd7a206523703820e0` (verified on the inspected copy) |
| Sightings | **702,572** rows × 99 columns in `sighting`; narratives stripped (no description/summary columns at all) |
| Sources | UFOCAT 320,412 · UPDB 296,956 · UFO-search 54,751 · Capella 30,453 |
| Origins | NUFORC 260,482 · MUFON 95,683 · UFODNA 38,269 · Blue Book 15,544 · Italy 12,202 · 252,034 with no origin label |
| Geocoded | 493,799 with lat/lng (sighting or location row) |
| Dates | 667,613 full dates · 16,392 year-month · 13,605 year-only · 4,171 none · remainder ancient/junk years |
| City / country | 644,870 with a city; country known or derivable for 659,359 after the state-code derivation in `import.py` (raw `country_iso2` alone covers only ~476k sightings) |

Schema mapping used by the script (probed at runtime and printed, so a future
UFOSINT schema change fails loudly instead of silently):

```
sighting.id, date_event, standardized_shape (fallback shape), hynek
(fallback vallee), quality_score, hoax_likelihood, lat, lng
  LEFT JOIN location       ON location.id = sighting.location_id
    -> city, state, country_iso2 (fallback country), latitude, longitude
  LEFT JOIN source_origin  ON source_origin.id  = sighting.origin_id   -> name
  LEFT JOIN source_database ON source_database.id = sighting.source_db_id -> name
```

Imported slim table `UFOSINT.ufosint_sightings`:
`id (PK), event_date, event_year, city, state, country, latitude, longitude,
shape, classification, source_origin, source_database, quality_score,
hoax_likelihood, match_status, imported_at` + indexes on date/city/country/
coords. No narratives exist to import — Sentinel grounding from these rows is
structured fields only, thinner than Main/UPDB descriptions. Say so on the
site if these rows are shown (`[UFOSINT:origin]` citations, like UPDB/HATCH).

### Licence warning — read this

UFOSINT publishes the snapshot freely, but its source datasets
(UFOCAT/UPDB/UFO-search/Capella) were **paid for / licensed by UFOSINT**, and
NUFORC/MUFON material inside it is not public domain. Republishing several
hundred thousand of those records as SKYWATCH's own public database is a
**licence grey area**, materially more exposed than the geocoding pack
(coordinates only) — especially with Donate/Pro tiers making SKYWATCH look
commercial. Mitigations, all required if this goes live:

- Credit visibly: "Additional records: UFOSINT (UFOCAT/UPDB/UFO-search/
  Capella), deduplicated against SKYWATCH datasets" + keep `source_origin` /
  `source_database` stored and shown per row.
- Don't sell or bulk-export the table; don't offer it as a download.
- Be ready to drop the whole `UFOSINT` database if UFOSINT or a source owner
  objects — it is deliberately a separate database so removal is one
  `DROP DATABASE` and a counter/API change, nothing else breaks.
- Consider asking UFOSINT for permission first. That converts the grey area
  into a yes/no before the site depends on the number.

---

## 2. Matching rules (what counts as "already have it")

Existing keys are loaded from the three SKYWATCH tables (columns verified
from `pages/api/sightings/index.js`, 30 Dec 2026; optional columns probed):

| Dataset | Table | Date | City | Country | Coords | Shape |
|---|---|---|---|---|---|---|
| Main 134,941 | `UAP_Sightings.UAP_Sightings` | `event_date_time` (`MM/DD/YY` or ISO) | `city` | derived from `state_provinces` if a recognised US state / CA province / ISO3 code, else unknown | — | `shape` |
| UPDB 39,202 | `UAPSIGHTINGS_1.uapsightings_1` | `date` | `city` | `country` | `latitude/longitude` | — |
| HATCH 18,116 | `UAPSIGHTINGS_hatch_udb.UAPSIGHTINGS_hatch_udb_table` | `date` | `location` before first comma | inferred from location suffix (`PHOENIX, AZ`→US, `LONDON, ENGLAND`→GB; county suffixes stay unknown) | `latitude/longitude` if geocoding enrichment has run | `type` |

Normalisation both sides: accents/punctuation stripped, uppercased,
SAINT→ST, FORT→FT, MOUNT→MT; country aliases collapsed (`USA`/`United
States`/`US`, `UK`/`England`→GB, ISO3→ISO2, …); shape synonyms collapsed
(LIGHTS→LIGHT, DISK/SAUCER→DISC, BALL/ORB→SPHERE, …); two-digit years pivot
to 19xx when 20xx would be in the future (07/19/52 = 1952 Washington flap).

Each UFOSINT row is classified, in order:

1. **matched** — same date + city + country as an existing row, *or* same
   date + coordinates rounded to 2dp (~1 km cell). Held out.
   Shape guard: if both sides know a shape and they never agree, the row is
   downgraded to ambiguous instead (different sighting, same town, same
   night — flaps and Starlink trains do this).
2. **ambiguous** — weak hit only: date+city with existing country unknown
   (much of Main) or only in a different country; date+coords at 1dp
   (~11 km) only; date±1 day + city + country (timezone/report-vs-event
   date); year or year-month + city + country hit for coarse UFOSINT dates.
   **Held out by default**; `--include-ambiguous` imports them flagged
   `match_status='ambiguous'`.
3. **new** — no hit at any precision above, including year/year-month-only
   UFOSINT dates with no existing row that year in that city+country
   (imported with `event_date` NULL, `event_year` set). Imported.
4. **unkeyed** — nothing to match on: no usable date/year+city, or a date
   but no city and no coordinates (57,919 rows vs an empty index; mostly
   location rows with no city at all). **Held out by default**;
   `--include-unkeyed` imports them flagged `match_status='unkeyed'`.

GEIPAN / BLUEBOOK / OFFICIAL are **not** deduped against (scope: Main/UPDB/
HATCH). Their counts are read for the projected counter if present. Offline
simulation against GEIPAN alone: only 405 UFOSINT rows match + 82 ambiguous,
so GEIPAN overlap is negligible. **BLUEBOOK is not negligible:** UFOSINT
holds 15,544 Blue Book-origin rows vs the 10,622-case BLUEBOOK import, so
wiring both into the counter double-counts that overlap. Pick one Blue Book
source for the counter, or extend the script before counting both.

---

## 3. Risks — false merges and slips

**False merges (new sighting wrongly held out as matched/ambiguous):**

- Same town, same night, genuinely separate reports. This is common:
  382,847 UFOSINT rows share a date+city+country key with another UFOSINT
  row (max 79 rows on one key), so key collisions are normal, not proof of
  duplication. The shape guard and ambiguous bucket catch some; the rest
  are lost records. The counter errs *low* here.
- City-centroid coordinates: many rows carry the town's centroid, so
  date+coords(2dp) can match a different report from the same town.
- Year-precision matching: any existing row that year in that city makes a
  year-only UFOSINT row ambiguous, even if it's a different event.

**Slips (duplicate wrongly imported as new):**

- City spelling variants the normaliser doesn't know (abbreviations,
  renamed towns, "near X" vs X, suburb vs city), country coding differences
  (historical states, overseas territories).
- Date disagreements beyond ±1 day: event date vs report date vs posted
  date differ by weeks in some sources; month/day transposition.
- Existing rows that are themselves unkeyed (no usable date/city in
  Main/UPDB/HATCH) are invisible to the matcher — their UFOSINT twins
  import as new. The dry-run prints keyed/total per existing table; that
  gap is a direct slip estimate.
- `--include-ambiguous` / `--include-unkeyed` import known-risk rows. Every
  ambiguous row imported is a coin-flip duplicate; unkeyed rows cannot be
  checked at all. If either flag is used, the site counter wording must not
  claim deduplication for them.

Net: expect the true unique-sighting count to be **below** the projected
counter, by an amount nobody can measure without ID-level linkage. Anyone
quoting the number should quote it as records.

---

## 4. Offline estimate (planning only — dry-run decides)

Known inputs: existing Main+UPDB+HATCH = **192,259**; UFOSINT = 702,572, of
which 644,653 are keyable (new vs an empty index) and 57,919 unkeyed.
GEIPAN 3,267 + Blue Book 10,622 = 13,889 if both imported and counted
(Blue Book overlap warning above).

Held-out (matched + ambiguous) is the unknown. Main is largely NUFORC-shaped
(UFOSINT NUFORC origin pool: 260,482), existing UPDB is a subset of UFOSINT's
UPDB source, HATCH overlaps UFO-search/UFOCAT historical material, and one
existing key can hold out several UFOSINT rows. A plausible held range is
**160k–220k**, giving:

| Scenario | Imported | Projected counter* |
|---|---|---|
| Default (new only) | ~425k–485k | **~617k–677k** — likely *under* 700k |
| + `--include-ambiguous` | + ambiguous share of held (unknown, maybe 30k–80k) | ~650k–740k |
| + `--include-unkeyed` instead | +57,919 | ~675k–735k |
| + both flags | 702,572 − matched-only | ~715k–765k, weakest dedupe claim |

\* Main+UPDB+HATCH+UFOSINT table only; add GEIPAN/Blue Book if wired in.

So passing 700k probably requires accepting ambiguous **or** unkeyed rows,
with the duplicate risk that carries — or doing the **UPDB full import
first** (existing → ~484k with narratives), after which this script's
held-out count rises and its new count falls, but the union is similar and
the data quality is better. **Sequencing warning:** whichever import runs
second must dedupe against the first. This script dedupes against whatever
Main/UPDB/HATCH contain when it runs, so UFOSINT-after-UPDB is safe; but the
UPDB pack dedupes by UPDB id only, so UPDB-after-UFOSINT would double-count
the overlap in the counter. Recommended order: UPDB full → this dry-run →
decide on flags from real counts and `match-samples.csv`.

Storage/RU: ~450k slim rows ≈ 60–120 MB with indexes, well inside the 5 GiB
Starter quota if current usage is sane; writes will spike RU. Check
"Usage this month" first, import early in a billing month — at quota TiDB
denies connections and the SKYWATCH API goes down with it.

---

## 5. Run it (Michael, on your PC)

Prerequisites: Python 3.9+, `ufo_public.db` in this folder (you already have
it; re-download + SHA-256 in §1 if needed), TiDB credentials from Vercel env
vars or TiDB console → Connect. Confirm the cluster is the SKYWATCH one
(`verify.sql` query 1) — importing into the wrong cluster strands the data
where the site cannot read it.

```powershell
cd <this folder>
pip install -r requirements.txt
python import.py --self-test     # offline matcher test, no DB
$env:DB_HOST = "gateway01.….prod.aws.tidbcloud.com"
$env:DB_USER = "<prefix>.root"
$env:DB_PASSWORD = "…"           # typed only in your terminal, never chat
python import.py                 # DRY-RUN: counts + projected counter, writes nothing
```

Dry-run sanity checks before `--write`:

- Existing counts match reality (Main 134,941 / UPDB 39,202 or ~331k after
  full import / HATCH 18,116) and keyed ratios are high. A table loading
  0 rows or keying near 0 means wrong cluster/schema — stop.
- Matched + ambiguous in a plausible range (§4). Matched near 0 means
  matching is broken and `--write` would double-count almost everything.
- Eyeball `match-samples.csv` (200 examples per status): matched rows should
  look like sightings SKYWATCH plausibly already has; ambiguous rows are
  the judgement call for `--include-ambiguous`.

```powershell
python import.py --write                     # create table, import new only
python import.py --write --resume            # if interrupted
python import.py --write --include-ambiguous # only after samples review
```

Batches of 500 (`--batch`), checkpoint in `checkpoint.json` after every
batch, already-imported ids skipped on re-run, `INSERT IGNORE` on the PK —
interruption-safe and idempotent. Estimated time: key loading + scan is
minutes; inserting ~450k rows over a home connection, realistically
**20–90 minutes** depending on upload speed and RU throttling.

Afterwards: run `verify.sql` queries 5–11, then tell Muse the counts.
Wiring into the site (counter, Access Database, search, map, Sentinel) is a
separate change — do not just add the table to the counter without the
labelling in §1/§3. Clear env vars / close the terminal when done.

## 6. Files in this pack

- `README.md` — this file
- `import.py` — importer (dry-run default / `--write` / `--resume` /
  `--include-ambiguous` / `--include-unkeyed` / `--self-test`)
- `requirements.txt` — one dependency: PyMySQL (SQLite is Python stdlib)
- `verify.sql` — preflight + post-import verification queries

Generated when run: `checkpoint.json`, `match-samples.csv`.
