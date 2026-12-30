-- SKYWATCH geocoding enrichment — before/after checks (TiDB SQL Editor)
-- Run in the SKYWATCH cluster (the one containing UAP_Sightings).

-- 1. Which databases are here? GEIPAN must be in this cluster.
SHOW DATABASES;

-- 2. GEIPAN row count (expect 3267 after the slim import).
SELECT COUNT(*) AS geipan_rows FROM GEIPAN.geipan_cases;

-- 3. GEIPAN coordinate coverage (after enrich.mjs --write;
--    expect roughly 993 mapped of 3267 from the UFOSINT lookup alone).
SELECT
  COUNT(*) AS total,
  SUM(latitude IS NOT NULL AND longitude IS NOT NULL) AS mapped,
  SUM(latitude IS NULL OR longitude IS NULL) AS unmapped
FROM GEIPAN.geipan_cases;

-- 4. Spot-check a few mapped GEIPAN cases.
SELECT case_id, city, department, latitude, longitude, geocode_source, geocode_precision
FROM GEIPAN.geipan_cases
WHERE latitude IS NOT NULL
LIMIT 10;

-- 5. HATCH coordinate coverage (expect roughly 10831 mapped of 18116;
--    the map's precomputed extract remains the precise source).
SELECT
  COUNT(*) AS total,
  SUM(latitude IS NOT NULL AND longitude IS NOT NULL) AS mapped,
  SUM(latitude IS NULL OR longitude IS NULL) AS unmapped
FROM UAPSIGHTINGS_hatch_udb.UAPSIGHTINGS_hatch_udb_table;

-- 6. Spot-check a few mapped HATCH rows.
SELECT source_id, location, latitude, longitude, geocode_source, geocode_precision
FROM UAPSIGHTINGS_hatch_udb.UAPSIGHTINGS_hatch_udb_table
WHERE latitude IS NOT NULL
LIMIT 10;

-- 7. Sanity: no impossible coordinates anywhere.
SELECT COUNT(*) AS bad_geipan FROM GEIPAN.geipan_cases
WHERE latitude NOT BETWEEN -90 AND 90 OR longitude NOT BETWEEN -180 AND 180;
SELECT COUNT(*) AS bad_hatch FROM UAPSIGHTINGS_hatch_udb.UAPSIGHTINGS_hatch_udb_table
WHERE latitude NOT BETWEEN -90 AND 90 OR longitude NOT BETWEEN -180 AND 180;
