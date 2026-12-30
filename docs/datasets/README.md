# SKYWATCH — extra datasets to honestly pass 500k records

Prepared 30 Dec 2026. Nothing downloaded or imported.

## Where we stand
- Live now: **192,259 records** (Main 134,941 + Beta/UPDB subset 39,202 + HATCH 18,116)
- After full UPDB import: **~484,000–490,000 records**
- Gap to 500k: **~10,000–16,000+ net-new records**

Honest rule: count *records across datasets* with source labels, dedupe within a dataset by its own ID, and never claim unique sightings until cross-dataset dedupe is done. Do not pad with synthetic data.

## Ranked recommendations

### 1. Canadian UFO Survey (Ufology Research) — best single addition
- **Rows:** 17,170 Canadian reports 1989–2025 (Encounter Atlas tally); survey itself reports 24,000+ catalogued since 1989 — verify exact row count in the consolidated Excel file before claiming.
- **Download:** data tables at https://www.canadianuforeport.com/survey/tables.html (yearly PDFs/HTML; consolidated 1989–2025 Excel linked from canadianuforeport.ca)
- **Format/size:** Excel/PDF, small (<10 MB est.)
- **Licence:** no explicit open licence found — credit Ufology Research / Canadian UFO Survey, non-commercial research use; ask permission for commercial use.
- **Overlap:** low–moderate. Canada-specific; some cases may appear in UPDB (MUFON Canada/NICAP) and Main. Estimate most rows net-new.
- **Import difficulty:** medium — Excel/PDF tables, coded fields (type/shape/strangeness/reliability), needs column mapping + geocoding city/province.
- **Maths:** 484–490k + ~17k ≈ **501–507k records** — passes 500k on its own if overlap is small. Verify after dedupe.

### 2. Project Blue Book case files (Encounter Atlas / Zenodo) — cleanest licence
- **Rows:** 10,622 case files (1947–1969), 9,754 geocoded. Note: one row per case *file*, not per sighting; National Archives reports 12,618 sightings / 701 unidentified.
- **Download:** https://zenodo.org/records/24081358 or https://encounteratlas.com/datasets/
- **Format/size:** CSV 2.7 MB / JSON 4.6 MB
- **Licence:** US federal records public domain; cleaning/matching CC BY 4.0 — credit Encounter Atlas.
- **Overlap:** moderate with HATCH/UPDB historical cases (same famous cases), but as a labelled government dataset it is a distinct record set.
- **Import difficulty:** easy — clean CSV with coordinates.
- **Maths:** alone may not close the gap (10.6k vs 10–16k needed); combined with GEIPAN or Canadian Survey it does comfortably.

### 3. GEIPAN (CNES, France) — official, structured
- **Rows:** 3,404 classified cases, ~8,000+ eyewitness testimonies (Nov 2026 stats). Two CSVs: cases + testimonies.
- **Download:** bulk CSVs via https://www.geipan.fr (case/testimony database files); mirror: https://huggingface.co/datasets/pepouze5/geipan_case_ovni/tree/main (CSV 15.7 MB)
- **Format/size:** CSV, ~16 MB mirror
- **Licence:** GEIPAN legal notice reserves rights / restricts extraction beyond private/educational copies per Encounter Atlas — credit GEIPAN/CNES, check terms before commercial use. Summaries in French.
- **Overlap:** low (France-specific, official investigations).
- **Import difficulty:** medium — French fields, anonymised coordinates rounded to 0.1°.
- **Maths:** cases+testimonies ≈ 11k rows if both tables imported as labelled records; better counted as 3.4k cases. Use as supplement, not sole gap-closer.

### 4. NUFORC full scrape (Hugging Face kjsorenson/NUFORC) — huge but risky
- **Rows:** 147,890 sightings scraped 16 Jan 2024.
- **Download:** https://huggingface.co/datasets/kjsorenson/NUFORC (JSON + CSV variants); older Kaggle complete.csv 88,875 rows / scrubbed 80,332: https://huggingface.co/datasets/jason1966/NUFORC_ufo-sightings/tree/main
- **Format/size:** JSON/CSV, 15 MB+ (Kaggle files 13.9–15.3 MB)
- **Licence:** **restrictive** — NUFORC claims copyright, terms forbid scraping/redistribution without written consent (webmaster@ufocenter.com). Repo MIT label does not override that.
- **Overlap:** **very high** — Main and UPDB already contain large NUFORC portions (UPDB NUFORC alone 11,172 in current subset; full UPDB far more). Importing raw would double-count massively.
- **Import difficulty:** easy technically, hard legally/ethically. **Not recommended** without NUFORC written permission + cross-dataset dedupe. Only net-new slice would be post-UPDB-cutoff reports.

### 5. UFOSINT Unified Database — largest, licence unclear
- **Rows:** 702,572 deduplicated sightings (UFOCAT 320,412 + UPDB 296,956 + Capella 30,453 + UFO-search).
- **Download:** public SQLite snapshot via GitHub releases: https://github.com/ufosint/ufosint-explorer/blob/HEAD/README.md
- **Format/size:** SQLite .db, narratives stripped (description/summary NULL).
- **Licence:** source datasets were paid/licensed by UFOSINT; redistribution terms for the snapshot not clearly open — **check before importing into a public site**.
- **Overlap:** very high with UPDB/HATCH; value is UFOCAT/Capella net-new rows, but extracting only net-new requires dedupe pipeline.
- **Import difficulty:** hard (SQLite → TiDB, dedupe, licence check). Future option, not quick win.

### 6. UK MoD UFO files (National Archives) — prestige, poor structure
- **Rows:** ~60,000 *pages* 1978–2009, not structured rows.
- **Download:** National Archives tranches; overview https://disclosurearchives.com/government-archives/united-kingdom-mod-ufo-files
- **Licence:** Open Government Licence typically, check per file.
- **Overlap:** low. **Import difficulty:** very hard — PDFs need OCR/extraction. Not a row-count solution.

### Not recommended
- **Kaggle “Global UFO Sightings 1900–2024” 100k** (https://www.kaggle.com/datasets/paruljain1024pp/global-ufo-sightings-1900-2024): provenance unclear, suspiciously round 100,000, likely synthetic/derived — would break honest-count rule.
- **Enigma Labs 270k+**: proprietary app database, no public bulk download.
- **MUFON standalone dumps** (e.g. LeroyDyer/MUFON2): mislabelled NUFORC JSON, overlap + licence issues.
- **UFO-MNIST / image sets**: not sighting records.

## Recommended path to 500k+
1. Full UPDB import → ~484–490k.
2. Canadian UFO Survey consolidated Excel → +~17k → **~501–507k records**.
3. Project Blue Book CSV → +10,622 labelled government case files → buffer + prestige + clean licence.
4. GEIPAN cases as fourth official dataset if desired.
5. Update homepage counter from live /api/stats only; label “records across N datasets”, list sources, note overlap.

## TiDB caution
Check TiDB Starter usage (5 GiB / 50M RU/month) before each import; import early in billing month; drop text blobs; dedupe by source ID; dry-run counts first.
