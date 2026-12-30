#!/usr/bin/env python3
"""Extract a slim city/state/country -> lat/lng lookup from UFOSINT ufo_public.db.

Read-only against the SQLite file. One row per normalized
(city, state, country): median latitude/longitude of all sightings at that
place, plus the sample count behind it. No narratives, no sighting rows —
coordinates only, which is the part SKYWATCH actually needs.

Usage:
    python3 extract_lookup.py [ufo_public.db] [city_geocode_lookup.csv]
"""
import csv
import sqlite3
import statistics
import sys
import unicodedata
from collections import defaultdict


def norm(value):
    """Accent-fold, uppercase, collapse punctuation/space for matching."""
    if value is None:
        return ""
    text = unicodedata.normalize("NFKD", str(value))
    text = "".join(c for c in text if not unicodedata.combining(c))
    text = text.upper()
    for ch in ".'’`":
        text = text.replace(ch, "")
    for ch in "-_/(),":
        text = text.replace(ch, " ")
    return " ".join(text.split())


def main():
    db_path = sys.argv[1] if len(sys.argv) > 1 else "ufo_public.db"
    out_path = sys.argv[2] if len(sys.argv) > 2 else "city_geocode_lookup.csv"

    con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    cur = con.cursor()

    tables = [r[0] for r in cur.execute(
        "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")]
    print("tables:", ", ".join(tables))
    for table in tables:
        cols = [r[1] for r in cur.execute(f"PRAGMA table_info({table})")]
        count = cur.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
        print(f"{table}: {count:,} rows, {len(cols)} cols: {', '.join(cols)}")

    # Prefer the deduplicated `location` table (one row per place); fall back
    # to aggregating sighting rows if its shape ever changes.
    groups = defaultdict(lambda: {"lat": [], "lng": [], "city": "", "state": "", "country": "", "sightings": 0})
    # UFOSINT puts the real country in country_iso2; `country` is mostly NULL
    # and `state` sometimes holds a country code (e.g. FRA for French towns).
    ISO3_TO_ISO2 = {"FRA": "FR", "GBR": "GB", "USA": "US", "CAN": "CA", "AUS": "AU",
                    "DEU": "DE", "ITA": "IT", "ESP": "ES", "BRA": "BR", "ARG": "AR",
                    "MEX": "MX", "NZL": "NZ", "RUS": "RU", "SWE": "SE", "ZAF": "ZA",
                    "CHN": "CN", "IND": "IN", "CHL": "CL", "JPN": "JP"}
    source_rows = 0
    loc_cols = {r[1].lower() for r in cur.execute("PRAGMA table_info(location)")}
    if {"city", "latitude", "longitude"} <= loc_cols:
        state_col = "l.state" if "state" in loc_cols else "NULL"
        country_col = ("COALESCE(NULLIF(TRIM(l.country_iso2), ''), l.country)"
                       if "country_iso2" in loc_cols else "l.country")
        query = (f"SELECT l.city, {state_col}, {country_col}, l.latitude, l.longitude, "
                 "COALESCE(sc.n, 0) FROM location l "
                 "LEFT JOIN (SELECT location_id, COUNT(*) AS n FROM sighting "
                 "GROUP BY location_id) sc ON sc.location_id = l.id "
                 "WHERE l.latitude IS NOT NULL AND l.longitude IS NOT NULL "
                 "AND l.city IS NOT NULL AND TRIM(l.city) <> ''")
        print("source: location table")
    else:
        query = ("SELECT city, state, country, latitude, longitude, 1 FROM sighting "
                 "WHERE latitude IS NOT NULL AND longitude IS NOT NULL "
                 "AND city IS NOT NULL AND TRIM(city) <> ''")
        print("source: sighting table (location table shape unexpected)")

    for city, state, country, lat, lng, sighting_n in cur.execute(query):
        try:
            lat, lng = float(lat), float(lng)
        except (TypeError, ValueError):
            continue
        if not (-90 <= lat <= 90 and -180 <= lng <= 180) or (lat == 0 and lng == 0):
            continue
        source_rows += 1
        state_n, country_n = norm(state), norm(country)
        if ISO3_TO_ISO2.get(state_n) == country_n or state_n == country_n:
            state, state_n = "", ""
        key = (norm(city), state_n, country_n)
        if not key[0]:
            continue
        g = groups[key]
        g["lat"].append(lat)
        g["lng"].append(lng)
        g["sightings"] += int(sighting_n or 0)
        # Keep the most human-readable spelling seen for display.
        if len(str(city)) > len(g["city"]):
            g["city"] = str(city).strip()
        if state and not g["state"]:
            g["state"] = str(state).strip()
        if country and not g["country"]:
            g["country"] = str(country).strip()

    rows = []
    for (city_n, state_n, country_n), g in groups.items():
        rows.append({
            "city": g["city"],
            "state": g["state"],
            "country": g["country"],
            "city_norm": city_n,
            "state_norm": state_n,
            "country_norm": country_n,
            "latitude": f"{statistics.median(g['lat']):.6f}",
            "longitude": f"{statistics.median(g['lng']):.6f}",
            "sample_count": g["sightings"],
            "location_rows": len(g["lat"]),
        })
    rows.sort(key=lambda r: (r["country_norm"], r["state_norm"], r["city_norm"]))

    with open(out_path, "w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(fh, fieldnames=list(rows[0].keys()))
        writer.writeheader()
        writer.writerows(rows)

    countries = {r["country_norm"] for r in rows if r["country_norm"]}
    print(f"source coordinate rows used: {source_rows:,}")
    print(f"lookup rows written: {len(rows):,} -> {out_path}")
    print(f"distinct countries: {len(countries)}")
    print(f"places with sample_count >= 5: {sum(1 for r in rows if r['sample_count'] >= 5):,}")


if __name__ == "__main__":
    main()
