#!/usr/bin/env python3
"""Build the compact HATCH map-points file used by pages/api/map/index.js.

Why: the HATCH TiDB table (UAPSIGHTINGS_hatch_udb.UAPSIGHTINGS_hatch_udb_table)
has no known latitude/longitude columns -- coordinates only exist inside its
`key_vals` blob, whose exact DB-side format is unverified, so parsing it in SQL
would be fragile. The same data is in public/map/hatch_udb.json (23.7 MB,
key_vals.LatLong = "lat lng"), which the map used to download whole.

This script extracts just what the map needs into
pages/api/map/hatch-points.json (~2 MB raw, columnar arrays), which the API
route imports server-side and aggregates per bbox/zoom. The browser never
downloads it. Re-run after replacing hatch_udb.json:

    python3 scripts/build-hatch-map-points.py
"""
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "public", "map", "hatch_udb.json")
DST = os.path.join(ROOT, "pages", "api", "map", "hatch-points.json")

with open(SRC, encoding="utf-8-sig") as f:
    entries = json.load(f)["Hatch_UDB_Timeline"]

cols = {"lat": [], "lng": [], "date": [], "loc": [], "desc": []}
skipped = 0
for entry in entries:
    latlong = (entry.get("key_vals") or {}).get("LatLong")
    try:
        lat, lng = map(float, str(latlong).split())
    except (TypeError, ValueError):
        skipped += 1
        continue
    if abs(lat) > 90 or abs(lng) > 180 or (lat == 0 and lng == 0):
        skipped += 1
        continue
    cols["lat"].append(round(lat, 4))
    cols["lng"].append(round(lng, 4))
    cols["date"].append(str(entry.get("date") or "")[:12])
    cols["loc"].append(str(entry.get("location") or "")[:32])
    cols["desc"].append(str(entry.get("desc") or "")[:60])

with open(DST, "w", encoding="utf-8") as f:
    json.dump(cols, f, separators=(",", ":"), ensure_ascii=False)

print(f"{len(cols['lat'])} points with coords, {skipped} skipped, "
      f"{os.path.getsize(DST)} bytes -> {DST}")
