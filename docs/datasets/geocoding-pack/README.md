# SKYWATCH geocoding pack — UFOSINT coordinates, without importing UFOSINT

Prepared 30 Dec 2026. **Nothing has been imported or written to TiDB.**

Yes, the geocoding can be extracted on its own: instead of importing
UFOSINT's 702,572 sightings (which duplicate SKYWATCH's Main/UPDB/HATCH
data), this pack takes only its place → coordinate knowledge and uses it to
fill missing latitude/longitude in SKYWATCH's own tables.

## What's in this folder

| File | What it is |
|---|---|
| `city_geocode_lookup.csv` | **73,001 deduped places** (city, state, country → median lat/lng), 4.4 MB |
| `extract_lookup.py` | Regenerates the lookup from `ufo_public.db` (read-only) |
| `enrich.mjs` | Fills missing coords in TiDB — **dry-run by default** |
| `package.json` | `npm install` gets `mysql2` |
| `verify.sql` | Before/after checks for the TiDB SQL Editor |

The 699 MB `ufo_public.db` itself is **not** kept here (Michael already has
it; re-download below if needed).

## Source, verified 30 Dec 2026

- `ufo_public.db` from GitHub `UFOSINT/ufosint-explorer` latest release
  (**v0.17.0**, 699 MB, SHA-256
  `0200337eb1eadabd337ac4f479fceceb5a810eec8ab072cd7a206523703820e0`).
  Re-download: `curl -LO https://github.com/UFOSINT/ufosint-explorer/releases/latest/download/ufo_public.db`
- Schema inspected: `sighting` 702,572 rows × 99 cols (493,879 with
  `lat`/`lng`); **`location` 203,331 rows** (`id, raw_text, city, county,
  state, country, region, latitude, longitude, geoname_id, geocode_src,
  country_iso2`), of which 104,686 have both a city and coordinates.
- Quirk found: `location.country` is mostly NULL — the real country is in
  `country_iso2`; `state` sometimes holds a country code (`FRA` for French
  towns). The extractor handles both.
- Lookup build: group by normalized (city, state, country), median
  coordinates, `sample_count` = sightings behind that place.
  Result: **73,001 places, 226 countries**, 15,559 places backed by ≥5
  sightings. Largest: US, GB, CA, FR (3,186 French places).

### Licence note — read this

UFOSINT publishes the snapshot freely, but its source datasets
(UFOCAT/UPDB/UFO-search/Capella) were paid/licensed by UFOSINT, and
republishing the database as your own is a grey area. This pack deliberately
extracts **only city-level coordinates** (facts about where towns are, largely
GeoNames-derived per `geocode_src`), no sighting records or narratives, and
does not add UFOSINT rows to SKYWATCH's counter. Credit "geocoding:
UFOSINT/GeoNames" on the site, don't sell the lookup, and be ready to swap it
for a pure GeoNames extract if ever challenged — the script works the same.

## Expected coverage (offline test against the actual files, 30 Dec 2026)

- **GEIPAN** (`geipan_slim.csv`, 3,267 cases): **993 matched (30%)**,
  0 ambiguous, 2,274 no match. GEIPAN towns are mostly small French
  communes that never appear in UFOSINT's sighting-derived places, so
  UFOSINT alone cannot geocode most of GEIPAN. A GeoNames France supplement
  is the obvious next step if full GEIPAN map coverage matters.
  (Matcher handles GEIPAN's `LIMOGES (87) 11.04.1953` city format,
  overseas departments 971–988, `LE/LA` prefixes, SAINT-/ST- variants;
  flight-route cases containing "VERS" are skipped, not guessed.)
- **HATCH** (`hatch_udb.json`, 18,116 rows): **10,831 matched (60%)**,
  1,516 ambiguous (skipped), 5,769 no match.
  ⚠️ The site map already serves 18,051 HATCH points from the precomputed
  extract, which is more precise than city centroids. Enriching the HATCH
  table adds queryable `latitude`/`longitude` columns (useful for
  Sentinel/hotspots and the ~65 extract gaps) — do **not** switch the map
  to these city-level coords for rows the extract already covers.

Coordinates written are **city centroids** (`geocode_precision = 'city'`,
`geocode_source = 'ufosint-lookup'`), never presented as exact sighting
locations. Ambiguous city names are skipped and counted, never guessed.
Existing coordinates are never overwritten.

## Run it (Michael, on your PC)

Prerequisite: GEIPAN imported into the **SKYWATCH cluster** (the one with
`UAP_Sightings` etc.) as `GEIPAN.geipan_cases`. The script skips any table
it cannot find and says so.

```powershell
cd <this folder>
npm install
$env:DB_HOST = "gateway01.….prod.aws.tidbcloud.com"
$env:DB_USER = "<prefix>.root"
$env:DB_PASSWORD = "…"     # your terminal only — never paste into chat
node enrich.mjs            # DRY-RUN: counts only, writes nothing
```

Check the dry-run counts against the expectations above (GEIPAN ≈993
matched of 3,267; HATCH ≈10,831 of 18,116 if its table has no coord columns
yet). If a count is wildly different, stop and tell Muse before writing.

```powershell
node enrich.mjs --write              # both tables
node enrich.mjs --write --only geipan
node enrich.mjs --write --only hatch
```

`--write` first adds `latitude`, `longitude`, `geocode_source`,
`geocode_precision` columns where missing (GEIPAN and HATCH tables have no
lat/lng columns today), then updates only rows still missing coordinates,
in batches of 500. Safe to re-run: filled rows are skipped.

Verify afterwards with `verify.sql`, then tell Muse the counts so GEIPAN
can be wired into the map/API with honest coverage labelling
(e.g. "993 of 3,267 GEIPAN cases mapped").

## Regenerating the lookup

```powershell
python extract_lookup.py ufo_public.db city_geocode_lookup.csv
```

Read-only against the SQLite file; prints the full schema and counts.
