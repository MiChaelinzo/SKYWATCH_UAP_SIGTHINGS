-- SKYWATCH UPDB import: preflight + verification queries.
-- Run in TiDB Cloud console SQL Editor (or mysql client) as Michael.
-- Table: UAPSIGHTINGS_1.uapsightings_1

-- ============ BEFORE IMPORT (preflight) ============

-- 1. Real schema: is `id` a PRIMARY KEY / UNIQUE? What types are
--    latitude/longitude/source_id? Is `ts` NOT NULL?
SHOW CREATE TABLE UAPSIGHTINGS_1.uapsightings_1;

-- 2. Current count (expect 39,202 as of 30 Dec 2026)
SELECT COUNT(*) AS updb_rows FROM UAPSIGHTINGS_1.uapsightings_1;

-- 3. Duplicate ids already in the table? (expect 0 rows back)
SELECT id, COUNT(*) AS n
FROM UAPSIGHTINGS_1.uapsightings_1
GROUP BY id HAVING n > 1
LIMIT 20;

-- 4. How big is the table now, and how much is the `ts` blob?
--    (helps judge the 5 GiB free row-storage quota)
SELECT
  ROUND(SUM(LENGTH(COALESCE(description,''))) / 1048576, 1) AS description_mb,
  ROUND(SUM(LENGTH(COALESCE(ts,''))) / 1048576, 1)          AS ts_mb
FROM UAPSIGHTINGS_1.uapsightings_1;

-- 5. Current source mix (the existing 39,202 look MUFON-heavy;
--    full UPDB adds NUFORC ~145k and 10 other sources)
SELECT source, COUNT(*) AS n
FROM UAPSIGHTINGS_1.uapsightings_1
GROUP BY source ORDER BY n DESC;

-- 6. Junk already present: empty descriptions / missing coordinates
SELECT
  SUM(description IS NULL OR TRIM(description) = '') AS empty_description,
  SUM(latitude IS NULL OR latitude = '')             AS no_latitude,
  SUM(date IS NULL)                                  AS no_date
FROM UAPSIGHTINGS_1.uapsightings_1;

-- ============ AFTER IMPORT (verification) ============

-- 7. New count. Expect roughly 331k-337k depending on how many CSV rows
--    are internal duplicates / junk (336,665 CSV rows vs 331,008 reports).
SELECT COUNT(*) AS updb_rows_after FROM UAPSIGHTINGS_1.uapsightings_1;

-- 8. Still no duplicate ids?
SELECT COUNT(*) AS duplicated_ids FROM (
  SELECT id FROM UAPSIGHTINGS_1.uapsightings_1
  GROUP BY id HAVING COUNT(*) > 1
) t;

-- 9. Source mix after (NUFORC should now dominate)
SELECT source, COUNT(*) AS n
FROM UAPSIGHTINGS_1.uapsightings_1
GROUP BY source ORDER BY n DESC;

-- 10. Date range sanity (UPDB spans ~1890-2023; watch for junk years)
SELECT MIN(date) AS earliest, MAX(date) AS latest
FROM UAPSIGHTINGS_1.uapsightings_1;

-- 11. Spot-check an old report the site could not show before
SELECT id, city, country, date, source
FROM UAPSIGHTINGS_1.uapsightings_1
WHERE date < '1950-01-01'
ORDER BY date ASC
LIMIT 10;

-- 12. Site total cross-check (run against each dataset, then add):
--     main 134,941 + updb (above) + hatch = site total.
--     Also compare with:
--     curl "https://skywatch-uap-sigthings.vercel.app/api/sightings?dataset=updb&limit=1"
SELECT COUNT(*) AS main_rows  FROM UAP_Sightings.UAP_Sightings;
SELECT COUNT(*) AS hatch_rows FROM UAPSIGHTINGS_hatch_udb.UAPSIGHTINGS_hatch_udb_table;
