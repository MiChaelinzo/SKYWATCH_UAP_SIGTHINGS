# Data files not in this repo

Large CSV/database files are deliberately not committed. Sources:

- `geipan_slim.csv` (4.4 MB, 3,267 cases) — derived from Hugging Face
  `pepouze5/geipan_case_ovni` (`geipan_case_ovni.csv`, pipe-separated);
  see `geipan/README.md` for the slimming/import steps. GEIPAN credit:
  CNES / GEIPAN (France).
- `city_geocode_lookup.csv` (4.4 MB, 73,001 places) — extracted from
  UFOSINT `ufo_public.db`; regenerate with
  `geocoding-pack/extract_lookup.py`. Credit: UFOSINT (ufosint.com).
- `official_ufo_releases.csv` (52 rows) — converted from
  `official-ufo-releases.json` listing official agency release pages;
  import target `OFFICIAL.official_releases`.
- `ufo_public.db` (~699 MB) — UFOSINT release download:
  https://github.com/UFOSINT/ufosint-explorer/releases/latest/download/ufo_public.db
  Credit UFOSINT (ufosint.com); see `ufosint-fuzzy-pack/README.md` for
  licence notes before republishing derived records.
- UPDB full CSV — Hugging Face `findjammer/updb`
  (`phenom_reportview_all.csv.zip`); see `updb-import/README.md`.

Credentials are never committed: import scripts read the TiDB password
from the operator's own terminal environment only.
