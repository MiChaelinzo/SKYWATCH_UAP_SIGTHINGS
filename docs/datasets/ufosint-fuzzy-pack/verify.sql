-- SKYWATCH UFOSINT fuzzy-dedupe import: preflight + verification.
-- Run in TiDB Cloud console SQL Editor as Michael.
-- Target: UFOSINT.ufosint_sightings (created by import.py --write only)

-- ============ BEFORE IMPORT (preflight) ============

-- 1. Confirm this is the SKYWATCH cluster: all three existing tables
--    must be visible. If any is missing, STOP — wrong cluster.
SHOW DATABASES;
SELECT COUNT(*) AS main_rows  FROM UAP_Sightings.UAP_Sightings;              -- expect 134,941 (30 Dec 2026)
SELECT COUNT(*) AS updb_rows  FROM UAPSIGHTINGS_1.uapsightings_1;            -- expect 39,202 (more if UPDB full import ran)
SELECT COUNT(*) AS hatch_rows FROM UAPSIGHTINGS_hatch_udb.UAPSIGHTINGS_hatch_udb_table; -- expect 18,116

-- 2. Other datasets if imported (counter context; import.py does NOT
--    dedupe against these — see README licence/overlap warning,
--    especially BLUEBOOK vs UFOSINT Blue Book-origin rows).
-- SELECT COUNT(*) AS geipan_rows   FROM GEIPAN.geipan_cases;       -- expect 3,267
-- SELECT COUNT(*) AS bluebook_rows FROM BLUEBOOK.bluebook_cases;   -- expect 10,622

-- 3. Has a previous UFOSINT import already run?
--    (Error "table doesn't exist" = no, that's fine.)
-- SELECT COUNT(*) AS ufosint_rows FROM UFOSINT.ufosint_sightings;

-- 4. Quota sanity: rough size of existing sightings data.
--    Also check TiDB console -> instance -> Usage this month:
--    5 GiB row storage + 50M RU/month free; at quota, connections are
--    denied and the SKYWATCH API goes down. Import early in a billing
--    month, not at the end of one.
SELECT TABLE_SCHEMA, TABLE_NAME,
       ROUND((DATA_LENGTH + INDEX_LENGTH) / 1048576, 1) AS size_mb,
       TABLE_ROWS
FROM INFORMATION_SCHEMA.TABLES
WHERE TABLE_SCHEMA IN ('UAP_Sightings','UAPSIGHTINGS_1',
                       'UAPSIGHTINGS_hatch_udb','GEIPAN','BLUEBOOK','UFOSINT')
ORDER BY size_mb DESC;

-- ============ AFTER IMPORT (verification) ============

-- 5. Imported count + match-status mix.
--    Default run: only 'new'. 'ambiguous'/'unkeyed' appear only if you
--    passed --include-ambiguous / --include-unkeyed.
SELECT match_status, COUNT(*) AS n
FROM UFOSINT.ufosint_sightings
GROUP BY match_status;

-- 6. No duplicate UFOSINT ids (id is PK, expect 0).
SELECT COUNT(*) AS duplicated_ids FROM (
  SELECT id FROM UFOSINT.ufosint_sightings GROUP BY id HAVING COUNT(*) > 1
) t;

-- 7. Source mix of what was added (expect UFOCAT-heavy; NUFORC/MUFON
--    origins mostly matched existing Main/UPDB and were held out).
SELECT source_database, source_origin, COUNT(*) AS n
FROM UFOSINT.ufosint_sightings
GROUP BY source_database, source_origin
ORDER BY n DESC
LIMIT 25;

-- 8. Coverage sanity: dates, coordinates, quality.
SELECT MIN(event_date) AS earliest, MAX(event_date) AS latest,
       SUM(latitude IS NOT NULL AND longitude IS NOT NULL) AS geocoded,
       SUM(event_date IS NULL) AS no_date,
       ROUND(AVG(quality_score), 1) AS avg_quality,
       ROUND(AVG(hoax_likelihood), 3) AS avg_hoax
FROM UFOSINT.ufosint_sightings;

-- 9. Spot-check: oldest imported rows (pre-1900 historical cases are
--    mostly UFO-search/Hatch territory — eyeball for junk years).
SELECT id, event_date, city, state, country, shape, source_origin
FROM UFOSINT.ufosint_sightings
ORDER BY event_date ASC
LIMIT 20;

-- 10. Duplicate smell-test vs UPDB: same date+city+country in both.
--     Some hits are expected (fuzzy dedupe is imperfect, and distinct
--     sightings share date+city), but a huge number means matching
--     failed — tell Muse before wiring this into the site counter.
SELECT COUNT(*) AS overlap_smell_test
FROM UFOSINT.ufosint_sightings u
JOIN UAPSIGHTINGS_1.uapsightings_1 p
  ON p.date = u.event_date
 AND UPPER(TRIM(p.city)) = UPPER(TRIM(u.city))
 AND UPPER(TRIM(p.country)) = UPPER(TRIM(u.country));

-- 11. Projected site counter (records across datasets, NOT unique
--     sightings). Add GEIPAN/BLUEBOOK lines if those are imported and
--     wired into the counter.
SELECT
  (SELECT COUNT(*) FROM UAP_Sightings.UAP_Sightings) +
  (SELECT COUNT(*) FROM UAPSIGHTINGS_1.uapsightings_1) +
  (SELECT COUNT(*) FROM UAPSIGHTINGS_hatch_udb.UAPSIGHTINGS_hatch_udb_table) +
  (SELECT COUNT(*) FROM UFOSINT.ufosint_sightings) AS projected_counter;
