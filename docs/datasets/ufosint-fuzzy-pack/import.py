#!/usr/bin/env python3
"""
SKYWATCH — UFOSINT fuzzy-dedupe import into TiDB.

Reads ufo_public.db (UFOSINT v0.17.0, 702,572 sightings) and imports ONLY
rows that do not fuzzy-match SKYWATCH's existing Main / UPDB / HATCH tables,
into a new slim table UFOSINT.ufosint_sightings.

Why fuzzy: UFOSINT rows share no IDs with SKYWATCH tables. The same sighting
can only be recognised by (date + city + country) or (date + coordinates).
That is imperfect in both directions — see README "Matching rules" and
"Risks" before running with --write.

Safety properties:
  - DRY-RUN BY DEFAULT. Nothing is created or written without --write.
    Dry-run still connects (read-only SELECTs) to load existing keys and
    report matched / ambiguous / new counts + projected counter.
  - Ambiguous rows (weak match only) and unkeyed rows (no usable
    date+city or date+coords) are HELD OUT by default. Importing them is
    opt-in: --include-ambiguous / --include-unkeyed.
  - Checkpoint file records last processed UFOSINT id + counts.
    --resume continues from it. Re-running from scratch is also safe:
    already-imported ids are loaded and skipped, INSERT IGNORE on PK.
  - Credentials come ONLY from environment variables set in YOUR terminal.
    Never paste the DB password into chat, a file, or this script.

Usage (PowerShell, in this folder, ufo_public.db next to this script):
  pip install -r requirements.txt
  $env:DB_HOST = "gateway01.….prod.aws.tidbcloud.com"
  $env:DB_USER = "<prefix>.root"
  $env:DB_PASSWORD = "…"          # typed only in your terminal
  python import.py                # DRY-RUN: counts only, writes nothing
  python import.py --write        # create table + import non-matches
  python import.py --write --resume

Offline sanity check of the matcher (no DB, no UFOSINT file needed):
  python import.py --self-test
"""

import argparse
import csv
import json
import os
import re
import sqlite3
import sys
import unicodedata
from collections import Counter, defaultdict
from datetime import date, timedelta

# --------------------------------------------------------------------------
# Existing SKYWATCH tables (verified from pages/api/sightings/index.js,
# 30 Dec 2026). Column lists are probed at runtime; missing optional
# columns (e.g. HATCH latitude before geocoding enrichment) are tolerated.
# --------------------------------------------------------------------------
EXISTING_TABLES = [
    # label, database, table, date cols (first non-empty wins),
    # city col, state col, country col, lat col, lng col, shape col
    ("main", "UAP_Sightings", "UAP_Sightings",
     ["event_date_time", "month_year_of_event"], "city", "state_provinces",
     None, None, None, "shape"),
    ("updb", "UAPSIGHTINGS_1", "uapsightings_1",
     ["date"], "city", "district", "country", "latitude", "longitude", None),
    ("hatch", "UAPSIGHTINGS_hatch_udb", "UAPSIGHTINGS_hatch_udb_table",
     ["date"], "location", None, None, "latitude", "longitude", "type"),
]

TARGET_DB = "UFOSINT"
TARGET_TABLE = "ufosint_sightings"

DDL = f"""
CREATE DATABASE IF NOT EXISTS `{TARGET_DB}`;
CREATE TABLE IF NOT EXISTS `{TARGET_DB}`.`{TARGET_TABLE}` (
  id              BIGINT       NOT NULL PRIMARY KEY,  -- UFOSINT sighting.id
  event_date      DATE         NULL,  -- NULL if UFOSINT date is year/month precision
  event_year      INT          NULL,
  city            VARCHAR(255) NULL,
  state           VARCHAR(128) NULL,
  country         VARCHAR(128) NULL,
  latitude        DOUBLE       NULL,
  longitude       DOUBLE       NULL,
  shape           VARCHAR(128) NULL,
  classification  VARCHAR(128) NULL,  -- Hynek (fallback: Vallee/event_type)
  source_origin   VARCHAR(128) NULL,  -- e.g. NUFORC / MUFON / Blue Book
  source_database VARCHAR(128) NULL,  -- UFOCAT / UPDB / UFO-search / Capella
  quality_score   DOUBLE       NULL,
  hoax_likelihood DOUBLE       NULL,
  match_status    VARCHAR(16)  NOT NULL DEFAULT 'new',  -- new|ambiguous|unkeyed
  imported_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_date (event_date),
  KEY idx_city (city),
  KEY idx_country (country),
  KEY idx_lat_lng (latitude, longitude)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
"""

# --------------------------------------------------------------------------
# Normalisation
# --------------------------------------------------------------------------

def norm_text(value):
    """Uppercase, strip accents/punctuation, collapse spaces."""
    if value is None:
        return ""
    s = unicodedata.normalize("NFKD", str(value))
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = s.upper()
    s = s.replace("'", "").replace("’", "").replace("`", "").replace(".", "")
    s = re.sub(r"[-_/(),]", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def norm_city(value):
    s = norm_text(value)
    # HATCH location is "CITY, SUFFIX" — city is before the first comma in
    # the RAW value; caller splits first. Here: drop qualifiers.
    s = re.sub(r"^(NEAR|NR|OUTSIDE|OVER|ABOVE)\s+", "", s)
    s = re.sub(r"^SAINT\s", "ST ", s)
    s = re.sub(r"^FORT\s", "FT ", s)
    s = re.sub(r"^MOUNT\s", "MT ", s)
    if s in ("", "UNKNOWN", "UNSPECIFIED", "N A", "NA", "NONE", "VARIOUS"):
        return ""
    return s


# Country name/code aliases -> ISO2 where known. Both sides (existing and
# UFOSINT) go through this, so "USA" / "United States" / "US" collide.
COUNTRY_ALIAS = {
    "US": "US", "USA": "US", "UNITED STATES": "US",
    "UNITED STATES OF AMERICA": "US", "AMERICA": "US",
    "UK": "GB", "GB": "GB", "UNITED KINGDOM": "GB", "ENGLAND": "GB",
    "SCOTLAND": "GB", "WALES": "GB", "GREAT BRITAIN": "GB",
    "CA": "CA", "CANADA": "CA", "FR": "FR", "FRANCE": "FR",
    "DE": "DE", "GERMANY": "DE", "WEST GERMANY": "DE",
    "AU": "AU", "AUSTRALIA": "AU", "NZ": "NZ", "NEW ZEALAND": "NZ",
    "MX": "MX", "MEXICO": "MX", "BR": "BR", "BRAZIL": "BR",
    "AR": "AR", "ARGENTINA": "AR", "CL": "CL", "CHILE": "CL",
    "PE": "PE", "PERU": "PE", "ES": "ES", "SPAIN": "ES", "SP": "ES",
    "IT": "IT", "ITALY": "IT", "CH": "CH", "SWITZERLAND": "CH", "SWZ": "CH",
    "NL": "NL", "NETHERLANDS": "NL", "HOLLAND": "NL",
    "BE": "BE", "BELGIUM": "BE", "SE": "SE", "SWEDEN": "SE",
    "NO": "NO", "NORWAY": "NO", "DK": "DK", "DENMARK": "DK",
    "FI": "FI", "FINLAND": "FI", "IE": "IE", "IRELAND": "IE",
    "IS": "IS", "ICELAND": "IS", "PT": "PT", "PORTUGAL": "PT",
    "GR": "GR", "GREECE": "GR", "TR": "TR", "TURKEY": "TR",
    "RU": "RU", "RUSSIA": "RU", "USSR": "RU", "SOVIET UNION": "RU",
    "CN": "CN", "CHINA": "CN", "JP": "JP", "JAPAN": "JP",
    "IN": "IN", "INDIA": "IN", "ZA": "ZA", "SOUTH AFRICA": "ZA", "RSA": "ZA",
    "PL": "PL", "POLAND": "PL", "AT": "AT", "AUSTRIA": "AT",
    "CZ": "CZ", "CZECHOSLOVAKIA": "CZ", "CZECH REPUBLIC": "CZ",
    "HU": "HU", "HUNGARY": "HU", "RO": "RO", "ROMANIA": "RO",
    "BG": "BG", "BULGARIA": "BG", "YU": "RS", "YUGOSLAVIA": "RS",
    "QA": "QA", "QATAR": "QA", "PH": "PH", "PHILIPPINES": "PH",
    "IR": "IR", "IRAN": "IR", "IQ": "IQ", "IRAQ": "IQ", "EG": "EG",
    "EGYPT": "EG", "IL": "IL", "ISRAEL": "IL", "KR": "KR",
    "SOUTH KOREA": "KR", "ID": "ID", "INDONESIA": "ID", "MY": "MY",
    "MALAYSIA": "MY", "TH": "TH", "THAILAND": "TH", "VN": "VN",
    "VIETNAM": "VN", "PK": "PK", "PAKISTAN": "PK",
}

US_STATES = set(
    "AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN "
    "MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA "
    "WA WV WI WY DC PR VI GU".split()
)
CA_PROVINCES = {"ONT", "ONTARIO", "QUE", "QUEBEC", "BC", "ALTA", "ALBERTA",
                "MAN", "MANITOBA", "SASK", "SASKATCHEWAN", "NB", "NS", "PEI",
                "NL", "YT", "NT", "NU"}


def norm_country(value):
    s = norm_text(value)
    if not s:
        return ""
    if s in COUNTRY_ALIAS:
        return COUNTRY_ALIAS[s]
    if len(s) == 2 and s.isalpha():
        return s  # assume ISO2
    if s in ISO3_COUNTRY:
        return ISO3_COUNTRY[s]
    if len(s) == 3 and s.isalpha():
        return s  # unknown ISO3 kept as-is; only matches same code
    return s  # full name, normalised; matches identical name on other side


ISO3_COUNTRY = {
    "USA": "US", "GBR": "GB", "CAN": "CA", "FRA": "FR", "DEU": "DE",
    "GER": "DE", "AUS": "AU", "NZL": "NZ", "MEX": "MX", "BRA": "BR",
    "ARG": "AR", "CHL": "CL", "PER": "PE", "ESP": "ES", "ITA": "IT",
    "CHE": "CH", "NLD": "NL", "BEL": "BE", "SWE": "SE", "NOR": "NO",
    "DNK": "DK", "FIN": "FI", "IRL": "IE", "ISL": "IS", "PRT": "PT",
    "GRC": "GR", "TUR": "TR", "RUS": "RU", "CHN": "CN", "JPN": "JP",
    "IND": "IN", "ZAF": "ZA", "POL": "PL", "AUT": "AT", "CZE": "CZ",
    "HUN": "HU", "ROU": "RO", "BGR": "BG", "QAT": "QA", "PHL": "PH",
    "IRN": "IR", "IRQ": "IQ", "EGY": "EG", "ISR": "IL", "KOR": "KR",
    "IDN": "ID", "MYS": "MY", "THA": "TH", "VNM": "VN", "PAK": "PK",
}
US_STATE_NAMES = {
    "ALABAMA","ALASKA","ARIZONA","ARKANSAS","CALIFORNIA","COLORADO",
    "CONNECTICUT","DELAWARE","FLORIDA","GEORGIA","HAWAII","IDAHO",
    "ILLINOIS","INDIANA","IOWA","KANSAS","KENTUCKY","LOUISIANA","MAINE",
    "MARYLAND","MASSACHUSETTS","MICHIGAN","MINNESOTA","MISSISSIPPI",
    "MISSOURI","MONTANA","NEBRASKA","NEVADA","NEW HAMPSHIRE","NEW JERSEY",
    "NEW MEXICO","NEW YORK","NORTH CAROLINA","NORTH DAKOTA","OHIO",
    "OKLAHOMA","OREGON","PENNSYLVANIA","RHODE ISLAND","SOUTH CAROLINA",
    "SOUTH DAKOTA","TENNESSEE","TEXAS","UTAH","VERMONT","VIRGINIA",
    "WASHINGTON","WEST VIRGINIA","WISCONSIN","WYOMING",
}
CA_PROVINCE_NAMES = {"ONTARIO","QUEBEC","BRITISH COLUMBIA","ALBERTA",
                     "MANITOBA","SASKATCHEWAN","NEW BRUNSWICK","NOVA SCOTIA",
                     "PRINCE EDWARD ISLAND","NEWFOUNDLAND","YUKON","NUNAVUT"}


def country_from_state(value):
    """Derive country from a state/province/ISO3 value, or ''.
    UFOSINT location.state often holds 'FRA'/'ARG'/'Utah'/'NY' when
    country_iso2 is NULL; Main.state_provinces is similar. A US state
    code/name -> US and a Canadian province -> CA are safe derivations;
    anything unrecognised stays unknown (ambiguous, never guessed)."""
    s = norm_text(value)
    if not s:
        return ""
    if s in US_STATES or s in US_STATE_NAMES:
        return "US"
    if s in CA_PROVINCES or s in CA_PROVINCE_NAMES:
        return "CA"
    if s in ISO3_COUNTRY:
        return ISO3_COUNTRY[s]
    return norm_country(s) if s in COUNTRY_ALIAS else ""


SHAPE_SYNONYMS = {
    "LIGHTS": "LIGHT", "DISK": "DISC", "DOMEDISC": "DISC",
    "SAUCER": "DISC", "FLYING SAUCER": "DISC", "BALL": "SPHERE",
    "ORB": "SPHERE", "GLOBE": "SPHERE", "EGG": "OVAL",
    "TEARDROP": "OVAL", "DELTA": "TRIANGLE", "BOOMERANG": "CHEVRON",
    "V SHAPE": "CHEVRON", "V": "CHEVRON", "RECTANGULAR": "RECTANGLE",
    "CYLINDRICAL": "CYLINDER", "CIGAR SHAPED": "CIGAR",
}


def norm_shape(value):
    s = norm_text(value)
    return SHAPE_SYNONYMS.get(s, s)


def parse_year_month(value):
    """(year, month|None) from '1967', '1967-06', ISO dates; else (None,None).
    UFOSINT has ~13.6k year-only and ~16.4k year-month date_event values;
    those rows can still be deduped at coarser precision (see classify)."""
    if value is None:
        return None, None
    if isinstance(value, date):
        return value.year, value.month
    s = str(value).strip()
    m = re.match(r"^(\d{4})(?:-(\d{2}))?", s)
    if m:
        y = int(m.group(1))
        mo = int(m.group(2)) if m.group(2) else None
        if 1000 <= y <= date.today().year + 1 and (mo is None or 1 <= mo <= 12):
            return y, mo
        return None, None
    dt = parse_date(s)
    return (dt.year, dt.month) if dt else (None, None)


def parse_date(value):
    """Return datetime.date or None. Handles the formats SKYWATCH holds:
    ISO timestamps, MM/DD/YY(YY) (Main/HATCH), YYYY-MM-DD, month/year only
    (-> None: too coarse to dedupe on, row becomes unkeyed)."""
    if value is None:
        return None
    if isinstance(value, date):
        return value if value.year >= 1000 else None
    s = str(value).strip()
    if not s or s.startswith("0000"):
        return None
    m = re.match(r"^(\d{4})-(\d{2})-(\d{2})", s)
    if m:
        y, mo, d = (int(x) for x in m.groups())
        return _safe_date(y, mo, d)
    m = re.match(r"^(\d{1,2})/(\d{1,2})/(\d{2,4})", s)
    if m:
        mo, d, y = (int(x) for x in m.groups())
        if y < 100:
            # Two-digit years in sighting data are overwhelmingly 19xx for
            # values that would otherwise land in the future (e.g. 07/19/52
            # is the 1952 Washington flap, not 2052). Pivot: use 20xx only
            # if that date is not in the future, else 19xx. This mirrors
            # the site API, which shifts future parsed dates back 100 years.
            candidate = _safe_date(2000 + y, mo, d)
            if candidate is not None and candidate <= date.today():
                return candidate
            return _safe_date(1900 + y, mo, d)
        return _safe_date(y, mo, d)
    m = re.match(r"^(\d{4})/(\d{1,2})/(\d{1,2})", s)
    if m:
        y, mo, d = (int(x) for x in m.groups())
        return _safe_date(y, mo, d)
    return None  # e.g. "03/2022" month_year only — not dedupe-grade


def _safe_date(y, mo, d):
    try:
        dt = date(y, mo, d)
    except ValueError:
        return None
    # Junk/future guard: sightings before 1000 or after next year are data
    # errors (two-digit-year slips). Treat as unkeyed, never match on them.
    if dt.year < 1000 or dt > date.today() + timedelta(days=366):
        return None
    return dt


def parse_coord(value):
    if value is None or value == "":
        return None
    try:
        f = float(value)
    except (TypeError, ValueError):
        return None
    return f if f != 0.0 else None  # 0,0 is "missing" in these datasets


def coord_key(dt, lat, lng, places):
    if dt is None or lat is None or lng is None:
        return None
    if not (-90 <= lat <= 90 and -180 <= lng <= 180):
        return None
    return f"{dt.isoformat()}|{round(lat, places):.{places}f}|{round(lng, places):.{places}f}"


# --------------------------------------------------------------------------
# Existing-key index
# --------------------------------------------------------------------------

class ExistingIndex:
    """Keys built from Main/UPDB/HATCH.

    strong_city : date|city|country  -> set of shapes seen ('' = unknown)
    wildcard_city: date|city          -> set of countries ('' = unknown)
                   (Main has no country column; HATCH country is inferred
                   from its location suffix, sometimes unknown)
    strong_geo  : date|lat2|lng2     -> count   (~1 km cells)
    weak_geo    : date|lat1|lng1     -> count   (~11 km cells)
    """

    def __init__(self):
        self.strong_city = defaultdict(set)
        self.wildcard_city = defaultdict(set)
        self.strong_geo = Counter()
        self.weak_geo = Counter()
        self.year_city_country = set()   # YYYY|city|country
        self.yearmonth_city_country = set()
        self.year_city = set()           # YYYY|city (any/unknown country)
        self.per_table = {}

    def add(self, dt, city, country, lat, lng, shape):
        if dt is None:
            return False
        added = False
        if city:
            self.wildcard_city[f"{dt.isoformat()}|{city}"].add(country or "")
            self.year_city.add(f"{dt.year}|{city}")
            if country:
                self.year_city_country.add(f"{dt.year}|{city}|{country}")
                self.yearmonth_city_country.add(
                    f"{dt.year}-{dt.month:02d}|{city}|{country}")
                self.strong_city[f"{dt.isoformat()}|{city}|{country}"].add(shape or "")
            added = True
        k2 = coord_key(dt, lat, lng, 2)
        if k2:
            self.strong_geo[k2] += 1
            self.weak_geo[coord_key(dt, lat, lng, 1)] += 1
            added = True
        return added

    def classify(self, dt, city, country, lat, lng, shape, year=None, month=None):
        """-> (status, reason) status in matched|ambiguous|new|unkeyed"""
        if dt is None:
            # Coarse-precision dates (year or year-month only): dedupe at
            # that precision. A hit is only ambiguous (the existing row
            # that month/year may be a different sighting); no hit at all
            # in that year+city+country is reasonably safe to import as
            # new, with event_date NULL and event_year set.
            if year and city and country:
                if month and f"{year}-{month:02d}|{city}|{country}" in \
                        self.yearmonth_city_country:
                    return "ambiguous", "year-month+city+country hit"
                if f"{year}|{city}|{country}" in self.year_city_country:
                    return "ambiguous", "year+city+country hit"
                return "new", "year(+month)+city+country, no existing hit"
            if year and city and f"{year}|{city}" in self.year_city:
                return "ambiguous", "year+city hit, country unknown/other"
            if year and city:
                return "new", "year+city, no existing hit"
            return "unkeyed", "no usable date/year+city or date+coords"
        if not city and coord_key(dt, lat, lng, 2) is None:
            return "unkeyed", "date but no city or coords to match on"

        # 1) Strong city match: same date + city + country.
        if city and country:
            shapes = self.strong_city.get(f"{dt.isoformat()}|{city}|{country}")
            if shapes is not None:
                # Shape guard: if BOTH sides know a shape and they never
                # agree, this may be a different sighting the same night
                # in the same town (flap / Starlink train). Downgrade to
                # ambiguous rather than silently dropping it.
                known = {s for s in shapes if s}
                if shape and known and shape not in known:
                    return "ambiguous", "date+city+country hit but shape differs"
                return "matched", "date+city+country"

        # 2) Strong geo match: same date + ~1 km cell.
        k2 = coord_key(dt, lat, lng, 2)
        if k2 and self.strong_geo.get(k2):
            return "matched", "date+coords(2dp)"

        # 3) Wildcard city: existing row(s) same date+city, country unknown
        #    (Main) or different. Unknown-country hit is probably the same
        #    sighting but cannot be proven -> ambiguous. A hit only in a
        #    DIFFERENT known country is probably a different town with the
        #    same name -> still ambiguous (held out), never auto-new,
        #    because country coding differs between sources.
        if city:
            countries = self.wildcard_city.get(f"{dt.isoformat()}|{city}")
            if countries:
                if "" in countries:
                    return "ambiguous", "date+city hit, existing country unknown"
                return "ambiguous", "date+city hit only in other country " \
                                     f"({','.join(sorted(countries))})"

        # 4) Weak geo: same date + ~11 km cell only.
        k1 = coord_key(dt, lat, lng, 1)
        if k1 and self.weak_geo.get(k1):
            return "ambiguous", "date+coords(1dp) only"

        # 5) Off-by-one-day city+country (timezone / report-vs-event date).
        if city and country:
            for delta in (-1, 1):
                d2 = dt + timedelta(days=delta)
                if f"{d2.isoformat()}|{city}|{country}" in self.strong_city:
                    return "ambiguous", "date±1+city+country hit"

        return "new", "no existing key hit"


# --------------------------------------------------------------------------
# UFOSINT SQLite reading (schema-probed; column names verified at runtime)
# --------------------------------------------------------------------------

def sqlite_columns(conn, table):
    return [r[1] for r in conn.execute(f"PRAGMA table_info({table})")]


def pick(cols, *candidates):
    lower = {c.lower(): c for c in cols}
    for cand in candidates:
        if cand.lower() in lower:
            return lower[cand.lower()]
    return None


def ufosint_query(conn):
    """Build a SELECT over sighting (+ location / source lookups if present)
    yielding uniform dicts. Prints the mapping so a schema change in a
    future UFOSINT release is obvious instead of silent."""
    s_cols = sqlite_columns(conn, "sighting")
    if not s_cols:
        sys.exit("ufo_public.db has no `sighting` table — wrong file?")
    tables = {r[0] for r in conn.execute(
        "SELECT name FROM sqlite_master WHERE type='table'")}

    m = {
        "id": pick(s_cols, "id", "sighting_id"),
        "date": pick(s_cols, "date_event", "event_date", "date", "datetime"),
        "shape": pick(s_cols, "standardized_shape", "shape"),
        "classification": pick(s_cols, "hynek", "hynek_class", "classification"),
        "classification2": pick(s_cols, "vallee", "event_type"),
        "quality": pick(s_cols, "quality_score", "quality"),
        "hoax": pick(s_cols, "hoax_likelihood", "hoax_score", "hoax"),
        "lat": pick(s_cols, "lat", "latitude"),
        "lng": pick(s_cols, "lng", "lon", "longitude"),
        "city": pick(s_cols, "city"),
        "state": pick(s_cols, "state"),
        "country": pick(s_cols, "country", "country_iso2"),
        "location_id": pick(s_cols, "location_id"),
        "origin_id": pick(s_cols, "origin_id", "source_origin_id"),
        "source_db_id": pick(s_cols, "source_db_id", "source_database_id"),
        "source_origin": pick(s_cols, "source_origin", "origin", "source"),
        "source_database": pick(s_cols, "source_database", "source_db"),
    }
    print("UFOSINT sighting columns mapped:")
    for k, v in m.items():
        print(f"  {k:16s} -> {v}")

    expr = {}
    for key in ("id", "date", "shape", "classification", "classification2",
                "quality", "hoax", "lat", "lng", "city", "state", "country",
                "source_origin", "source_database"):
        expr[key] = f"s.`{m[key]}`" if m[key] else "NULL"

    joins = ""
    if "location" in tables and m["location_id"]:
        l_cols = sqlite_columns(conn, "location")
        l_city = pick(l_cols, "city")
        l_state = pick(l_cols, "state")
        l_country = pick(l_cols, "country_iso2")
        l_country_name = pick(l_cols, "country")
        l_lat = pick(l_cols, "latitude", "lat")
        l_lng = pick(l_cols, "longitude", "lng", "lon")
        joins += " LEFT JOIN location l ON l.id = s.`%s`" % m["location_id"]
        # Prefer sighting-level values, fall back to location row.
        if l_city:
            expr["city"] = f"COALESCE({expr['city']}, l.`{l_city}`)"
        if l_state:
            expr["state"] = f"COALESCE({expr['state']}, l.`{l_state}`)"
        if l_country:
            expr["country"] = f"COALESCE({expr['country']}, l.`{l_country}`)"
        if l_country_name:
            expr["country"] = f"COALESCE({expr['country']}, l.`{l_country_name}`)"
        if l_lat:
            expr["lat"] = f"COALESCE({expr['lat']}, l.`{l_lat}`)"
        if l_lng:
            expr["lng"] = f"COALESCE({expr['lng']}, l.`{l_lng}`)"
        print(f"  location join: city={l_city} state={l_state} "
              f"country={l_country} lat={l_lat} lng={l_lng}")

    for lookup_table, fk_key, out_key in (
            ("source_origin", "origin_id", "source_origin"),
            ("source_database", "source_db_id", "source_database")):
        if lookup_table in tables and m[fk_key]:
            t_cols = sqlite_columns(conn, lookup_table)
            name_col = pick(t_cols, "name", "label", "title", "code")
            if name_col:
                alias = "so" if lookup_table == "source_origin" else "sd"
                joins += (f" LEFT JOIN `{lookup_table}` {alias} "
                          f"ON {alias}.id = s.`{m[fk_key]}`")
                expr[out_key] = f"COALESCE({expr[out_key]}, {alias}.`{name_col}`)"
                print(f"  {lookup_table} join: name={name_col}")

    cols_sql = ", ".join(f"{expr[k]} AS {k}" for k in
                         ("id", "date", "city", "state", "country", "lat",
                          "lng", "shape", "classification",
                          "classification2", "source_origin",
                          "source_database", "quality", "hoax"))
    return f"SELECT {cols_sql} FROM sighting s{joins} WHERE s.`{m['id']}` > ? ORDER BY s.`{m['id']}`"


# --------------------------------------------------------------------------
# TiDB reading
# --------------------------------------------------------------------------

def tidb_connect():
    host = os.environ.get("DB_HOST")
    user = os.environ.get("DB_USER")
    password = os.environ.get("DB_PASSWORD")
    if not (host and user and password):
        sys.exit("Set DB_HOST, DB_USER and DB_PASSWORD in your terminal "
                 "first (see README). Never paste the password into chat.")
    try:
        import pymysql
    except ImportError:
        sys.exit("PyMySQL not installed: pip install -r requirements.txt")
    return pymysql.connect(
        host=host, port=int(os.environ.get("DB_PORT", "4000")),
        user=user, password=password, charset="utf8mb4",
        ssl={"ssl": {}},  # TiDB Cloud requires TLS
        connect_timeout=30, read_timeout=600, autocommit=True,
    )


def table_columns(cur, db, table):
    cur.execute(
        "SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS "
        "WHERE TABLE_SCHEMA=%s AND TABLE_NAME=%s", (db, table))
    return {r[0] for r in cur.fetchall()}


def hatch_city_country(location):
    """'PHOENIX, AZ' -> ('PHOENIX','US'); 'LONDON, ENGLAND' -> ('LONDON','GB');
    'SOMEWHERE, BEDFORDS' -> ('SOMEWHERE','') county suffix, country unknown."""
    parts = [p.strip() for p in str(location or "").split(",") if p.strip()]
    if not parts:
        return "", ""
    city = norm_city(parts[0])
    if len(parts) == 1:
        return city, ""
    suffix = norm_text(parts[-1])
    if suffix in US_STATES:
        return city, "US"
    if suffix in CA_PROVINCES:
        return city, "CA"
    country = norm_country(suffix)
    # Only trust suffix as country if it was a known alias / 2-letter code;
    # otherwise it is a county/region and country stays unknown.
    if suffix in COUNTRY_ALIAS or (len(suffix) == 2 and suffix.isalpha()):
        return city, country
    return city, ""


def load_existing(cur):
    index = ExistingIndex()
    counts = {}
    for label, db, table, date_cols, city_col, state_col, country_col, \
            lat_col, lng_col, shape_col in EXISTING_TABLES:
        cols = table_columns(cur, db, table)
        if not cols:
            print(f"WARNING: {db}.{table} not found — skipping. "
                  f"(Wrong cluster? SKYWATCH tables must be in this cluster.)")
            counts[label] = 0
            continue
        wanted = [c for c in date_cols + [city_col, state_col, country_col,
                                          lat_col, lng_col, shape_col]
                  if c and c in cols]
        cur.execute(f"SELECT COUNT(*) FROM `{db}`.`{table}`")
        total = cur.fetchone()[0]
        counts[label] = total
        print(f"Loading {label}: {db}.{table} ({total:,} rows, "
              f"cols: {', '.join(wanted)}) …")
        cur.execute(f"SELECT {', '.join('`'+c+'`' for c in wanted)} "
                    f"FROM `{db}`.`{table}`")
        keyed = 0
        for row in cur.fetchall():
            rec = dict(zip(wanted, row))
            dt = None
            for dc in date_cols:
                dt = parse_date(rec.get(dc))
                if dt:
                    break
            if label == "hatch":
                city, country = hatch_city_country(rec.get(city_col))
            else:
                city = norm_city(rec.get(city_col))
                country = norm_country(rec.get(country_col)) if country_col else ""
                if not country and state_col:
                    # Main has no country column; derive only from a
                    # recognised US state / Canadian province / ISO3 code
                    # in state_provinces/district. Unrecognised stays
                    # unknown -> ambiguous, the safe side.
                    country = country_from_state(rec.get(state_col))
            lat = parse_coord(rec.get(lat_col)) if lat_col else None
            lng = parse_coord(rec.get(lng_col)) if lng_col else None
            shape = norm_shape(rec.get(shape_col)) if shape_col else ""
            if index.add(dt, city, country, lat, lng, shape):
                keyed += 1
        index.per_table[label] = (total, keyed)
        print(f"  keyed {keyed:,} / {total:,} rows "
              f"({total-keyed:,} had no usable date+city/coords)")
    print(f"Index: {len(index.strong_city):,} date+city+country keys, "
          f"{len(index.wildcard_city):,} date+city keys, "
          f"{len(index.strong_geo):,} date+coords(2dp) keys")
    return index, counts


def existing_ufosint_ids(cur):
    if not table_columns(cur, TARGET_DB, TARGET_TABLE):
        return set(), 0
    cur.execute(f"SELECT id FROM `{TARGET_DB}`.`{TARGET_TABLE}`")
    ids = {r[0] for r in cur.fetchall()}
    return ids, len(ids)


def extra_dataset_counts(cur):
    """GEIPAN / Blue Book / Official counts if present — for the projected
    counter only. NOTE: this script does not dedupe against them (task
    scope: Main/UPDB/HATCH); UFOSINT contains Blue Book-origin rows, so
    if BLUEBOOK is imported, some overlap may double-count. See README."""
    out = {}
    for label, db, table in (("geipan", "GEIPAN", "geipan_cases"),
                             ("bluebook", "BLUEBOOK", "bluebook_cases"),
                             ("official", "OFFICIAL", "official_releases")):
        if table_columns(cur, db, table):
            cur.execute(f"SELECT COUNT(*) FROM `{db}`.`{table}`")
            out[label] = cur.fetchone()[0]
    return out


# --------------------------------------------------------------------------
# Main scan
# --------------------------------------------------------------------------

def clean_ufosint_row(rec):
    dt = parse_date(rec["date"])
    city_raw = rec["city"]
    # Some UFOSINT city values may embed ", ST" — split like HATCH.
    country = norm_country(rec["country"])
    if city_raw and "," in str(city_raw):
        c, inferred = hatch_city_country(city_raw)
        city = c
        country = country or inferred
    else:
        city = norm_city(city_raw)
    if not country:
        country = country_from_state(rec.get("state"))
    lat = parse_coord(rec["lat"])
    lng = parse_coord(rec["lng"])
    shape = norm_shape(rec["shape"])
    year, month = parse_year_month(rec["date"])
    return dt, city, country, lat, lng, shape, year, month


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[2])
    ap.add_argument("--db-file", default="ufo_public.db",
                    help="path to UFOSINT ufo_public.db (default: ./ufo_public.db)")
    ap.add_argument("--write", action="store_true",
                    help="actually create UFOSINT.ufosint_sightings and import "
                         "(default: dry-run, writes nothing)")
    ap.add_argument("--resume", action="store_true",
                    help="continue from checkpoint.json")
    ap.add_argument("--checkpoint", default="checkpoint.json")
    ap.add_argument("--batch", type=int, default=500)
    ap.add_argument("--limit", type=int, default=0,
                    help="stop after N UFOSINT rows (testing)")
    ap.add_argument("--include-ambiguous", action="store_true",
                    help="also import ambiguous rows (default: held out)")
    ap.add_argument("--include-unkeyed", action="store_true",
                    help="also import unkeyed rows (default: held out)")
    ap.add_argument("--samples", default="match-samples.csv",
                    help="write up to 200 example rows per status here")
    ap.add_argument("--self-test", action="store_true",
                    help="offline matcher test, no DB needed")
    args = ap.parse_args()

    if args.self_test:
        return self_test()

    if not os.path.exists(args.db_file):
        sys.exit(f"{args.db_file} not found. Download: curl -LO "
                 "https://github.com/UFOSINT/ufosint-explorer/releases/"
                 "download/v0.17.0/ufo_public.db")

    sqlite = sqlite3.connect(f"file:{args.db_file}?mode=ro", uri=True)
    sqlite.row_factory = sqlite3.Row
    total_ufosint = sqlite.execute("SELECT COUNT(*) FROM sighting").fetchone()[0]
    print(f"UFOSINT sightings in file: {total_ufosint:,}")
    query = ufosint_query(sqlite)

    conn = tidb_connect()
    cur = conn.cursor()
    index, counts = load_existing(cur)
    already_ids, already_count = existing_ufosint_ids(cur)
    extras = extra_dataset_counts(cur)
    if already_count:
        print(f"UFOSINT.{TARGET_TABLE} already has {already_count:,} rows; "
              "those ids will be skipped.")
    if extras:
        print(f"Other datasets present (counter only, NOT deduped against): "
              + ", ".join(f"{k}={v:,}" for k, v in extras.items()))

    stats = Counter()
    reasons = Counter()
    by_origin_new = Counter()
    samples = defaultdict(list)
    last_id = 0
    if args.resume and os.path.exists(args.checkpoint):
        ck = json.load(open(args.checkpoint))
        last_id = ck.get("last_id", 0)
        stats.update(ck.get("stats", {}))
        print(f"Resuming after UFOSINT id {last_id:,} "
              f"(checkpoint stats: {dict(stats)})")

    def save_checkpoint():
        json.dump({"last_id": last_id, "stats": dict(stats),
                   "write": args.write}, open(args.checkpoint, "w"), indent=2)

    if args.write:
        for stmt in DDL.split(";"):
            if stmt.strip():
                cur.execute(stmt)
        print(f"Target ready: {TARGET_DB}.{TARGET_TABLE}")
    else:
        print("DRY-RUN: no table created, nothing written.")

    insert_sql = (
        f"INSERT IGNORE INTO `{TARGET_DB}`.`{TARGET_TABLE}` "
        "(id, event_date, event_year, city, state, country, latitude, longitude, shape, "
        "classification, source_origin, source_database, quality_score, "
        "hoax_likelihood, match_status) VALUES "
        "(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)")
    batch = []

    def flush():
        nonlocal batch
        if batch and args.write:
            cur.executemany(insert_sql, batch)
            stats["inserted"] += cur.rowcount
            stats["ignored_by_db"] += len(batch) - cur.rowcount
        batch = []
        save_checkpoint()

    scanned_this_run = 0
    for rec in sqlite.execute(query, (last_id,)):
        rec = dict(rec)
        last_id = rec["id"]
        scanned_this_run += 1
        stats["scanned"] += 1
        if rec["id"] in already_ids:
            stats["already_imported"] += 1
            continue
        dt, city, country, lat, lng, shape, year, month = clean_ufosint_row(rec)
        status, reason = index.classify(dt, city, country, lat, lng, shape, year, month)
        stats[status] += 1
        reasons[f"{status}: {reason}"] += 1
        if len(samples[status]) < 200:
            samples[status].append({
                "id": rec["id"], "date": rec["date"], "city": rec["city"],
                "state": rec["state"], "country": rec["country"],
                "lat": rec["lat"], "lng": rec["lng"], "shape": rec["shape"],
                "source_origin": rec["source_origin"],
                "source_database": rec["source_database"],
                "status": status, "reason": reason})
        importable = (
            status == "new"
            or (status == "ambiguous" and args.include_ambiguous)
            or (status == "unkeyed" and args.include_unkeyed))
        if importable:
            stats["would_import"] += 1
            by_origin_new[str(rec["source_origin"] or "?")] += 1
            batch.append((
                rec["id"], dt.isoformat() if dt else None,
                dt.year if dt else year,
                (str(rec["city"]).strip()[:255] if rec["city"] else None),
                (str(rec["state"]).strip()[:128] if rec["state"] else None),
                (str(rec["country"]).strip()[:128] if rec["country"] else (country or None)),
                lat, lng,
                (str(rec["shape"]).strip()[:128] if rec["shape"] else None),
                (str(rec["classification"] or rec["classification2"] or "")
                 .strip()[:128] or None),
                (str(rec["source_origin"]).strip()[:128]
                 if rec["source_origin"] else None),
                (str(rec["source_database"]).strip()[:128]
                 if rec["source_database"] else None),
                rec["quality"], rec["hoax"], status))
            if len(batch) >= args.batch:
                flush()
                print(f"  …scanned {stats['scanned']:,} matched "
                      f"{stats['matched']:,} ambiguous {stats['ambiguous']:,} "
                      f"new {stats['new']:,} unkeyed {stats['unkeyed']:,}")
        if args.limit and scanned_this_run >= args.limit:
            print(f"--limit {args.limit} reached, stopping scan.")
            break
    flush()

    if args.samples:
        with open(args.samples, "w", newline="", encoding="utf-8") as fh:
            writer = csv.DictWriter(fh, fieldnames=[
                "id", "date", "city", "state", "country", "lat", "lng",
                "shape", "source_origin", "source_database", "status",
                "reason"])
            writer.writeheader()
            for status in ("matched", "ambiguous", "new", "unkeyed"):
                writer.writerows(samples[status])
        print(f"Samples written to {args.samples} "
              "(eyeball matched/ambiguous before --write)")

    existing_total = sum(counts.values())
    projected = existing_total + sum(extras.values()) + already_count \
        + stats["would_import"]
    print("\n=== SUMMARY ===")
    print(f"UFOSINT rows scanned:      {stats['scanned']:,} / {total_ufosint:,}")
    print(f"  matched (existing):      {stats['matched']:,}")
    print(f"  ambiguous (held out"
          f"{'' if args.include_ambiguous else ', default'}): "
          f"{stats['ambiguous']:,}")
    print(f"  unkeyed (held out"
          f"{'' if args.include_unkeyed else ', default'}): "
          f"{stats['unkeyed']:,}")
    print(f"  new:                     {stats['new']:,}")
    print(f"  already imported:        {stats['already_imported']:,}")
    print(f"Would import / imported:   {stats['would_import']:,}"
          + (f" (inserted {stats['inserted']:,}, "
             f"ignored {stats['ignored_by_db']:,})" if args.write else ""))
    print("\nMatch reasons:")
    for reason, n in reasons.most_common():
        print(f"  {n:>9,}  {reason}")
    print("\nNew rows by source_origin (top 15):")
    for origin, n in by_origin_new.most_common(15):
        print(f"  {n:>9,}  {origin}")
    print(f"\nExisting Main+UPDB+HATCH:  {existing_total:,} "
          f"({', '.join(f'{k}={v:,}' for k, v in counts.items())})")
    if extras:
        print(f"Other datasets:            {sum(extras.values()):,} "
              f"({', '.join(f'{k}={v:,}' for k, v in extras.items())})")
    print(f"Already in UFOSINT table:  {already_count:,}")
    print(f"PROJECTED COUNTER:         {projected:,} records across datasets")
    print("(Records, not unique sightings: fuzzy dedupe cannot prove "
          "uniqueness. See README.)")
    if not args.write:
        print("\nDry-run only — re-run with --write to import.")
    conn.close()
    sqlite.close()
    return 0


# --------------------------------------------------------------------------
# Offline self-test
# --------------------------------------------------------------------------

def self_test():
    idx = ExistingIndex()
    # Main-style row: no country. UPDB-style: country + coords.
    # HATCH-style: inferred country.
    idx.add(date(2020, 6, 15), "PHOENIX", "", None, None, "LIGHT")
    idx.add(date(2019, 3, 2), "DOHA", "QA", 25.29, 51.53, "")
    idx.add(date(1952, 7, 19), "WASHINGTON", "US", None, None, "DISK")
    cases = [
        # (dt, city, country, lat, lng, shape, expected)
        (date(2019, 3, 2), "DOHA", "QA", None, None, "", "matched"),
        (date(2019, 3, 2), "ELSEWHERE", "QA", 25.291, 51.531, "", "matched"),
        (date(2020, 6, 15), "PHOENIX", "US", None, None, "LIGHT", "ambiguous"),
        (date(1952, 7, 19), "WASHINGTON", "US", None, None, "TRIANGLE", "ambiguous"),
        (date(1952, 7, 20), "WASHINGTON", "US", None, None, "DISK", "ambiguous"),
        (date(2021, 1, 1), "LACHUTE", "CA", 45.65, -74.33, "SPHERE", "new"),
        (None, "PHOENIX", "US", None, None, "", "unkeyed"),
        (date(2021, 1, 1), "", "", None, None, "", "unkeyed"),
    ]
    failed = 0
    for dt, city, country, lat, lng, shape, expected in cases:
        status, reason = idx.classify(dt, city, country, lat, lng, shape)
        ok = status == expected
        failed += 0 if ok else 1
        print(f"{'OK ' if ok else 'FAIL'} {city or '-':10s} {dt} -> "
              f"{status} ({reason}) expected {expected}")
    assert parse_date("06/15/20") == date(2020, 6, 15)
    assert parse_date("07/19/52") == date(1952, 7, 19)
    assert parse_date("2020-06-15 22:00:00") == date(2020, 6, 15)
    assert parse_date("06/2020") is None
    assert hatch_city_country("Phoenix, AZ") == ("PHOENIX", "US")
    assert hatch_city_country("London, England") == ("LONDON", "GB")
    assert hatch_city_country("Dunstable, Bedfords") == ("DUNSTABLE", "")
    assert norm_country("United States") == norm_country("USA") == "US"
    print("date/city/country parsing OK")
    print("SELF-TEST", "PASSED" if not failed else f"FAILED ({failed})")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
