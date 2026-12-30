# GEIPAN slim — TiDB console import

Prepared 30 Dec 2026. **Not imported.**

## File
- `geipan_slim.csv` — **3,267 rows** (one per unique GEIPAN case), **15 columns**, ~4.6 MB, UTF-8, comma-separated.
- Source: Hugging Face `pepouze5/geipan_case_ovni` / `geipan_case_ovni.csv` (14.9 MiB, pipe `|` separated, 62 columns, 5,954 witness-level rows).
- The source has no latitude/longitude columns, so none are included; city/department/region are kept for later geocoding.
- Dedupe: source rows repeat a case per witness; slim file keeps one row per `case_id` and records the source-row count in `witness_count`.
- Dates converted DD/MM/YYYY → YYYY-MM-DD. `summary` truncated to 500 chars, `description` to 2,000 chars, whitespace/newlines collapsed. Text remains in French, as in the source. Credit GEIPAN / CNES as source.

## Columns
`case_id, classification, observation_date, publication_date, city, department, region, geographic_zone, location_title, summary, description, shape, colour, observation_time, witness_count`

Classification counts: A 898, B 1,266, C 999, D 70, D1 32, NC 2.

## Exact TiDB Cloud console import settings
In the SKYWATCH cluster (verify it contains `UAP_Sightings`, `UAPSIGHTINGS_1`, `UAPSIGHTINGS_hatch_udb` first — Michael was in Cluster0):
1. Data → Import → Import Local Data → upload `geipan_slim.csv`.
2. **Database:** `GEIPAN`
3. **Table:** `geipan_cases`
4. Use first row as column name: **ON**. Primary Key: select `case_id` if offered.
5. Edit CSV configuration:
   - **Separator:** `,`
   - **Delimiter:** `"`
   - **Null Value:** `\N`
   - Backslash Escape: leave as-is (on).
6. Define Table → Start Import.
7. Verify afterwards: `SELECT COUNT(*) FROM GEIPAN.geipan_cases;` should return **3267**.

## Why the original failed
The original is pipe-separated with 62 columns; TiDB console reported “too many columns” / separator syntax errors. This slim comma CSV avoids both.

## After import (site wiring, separate step)
Add GEIPAN as a fourth dataset in `/api/stats`, `/api/sightings` (dataset=geipan + all), Access Database, hotspots and Sentinel with `[GEIPAN]` source labels. Map needs geocoding city/department first (no coordinates in source).
