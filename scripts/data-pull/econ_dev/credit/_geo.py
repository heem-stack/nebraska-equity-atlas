"""Nebraska geography lookups for the credit builders: county name -> FIPS, borrower city -> site place (public/data/geo_place_bridge.json),
5-digit ZIP -> ZCTA id (public/data/geo_crosswalk.json). Matching is exact on a normalised key (bridge names lose a trailing ' CDP') (no fuzzy matching, no inference):
upper case, SAINT->ST, FORT->FT, MOUNT->MT, punctuation and spaces removed. A borrower city that is not a site place (for example the postal city
Elkhorn, which lies inside Omaha) is NOT assigned to a place: the loan still counts at state, county and ZIP level."""
import json, re
from pathlib import Path
ROOT = Path(__file__).resolve().parents[4]
DATA = ROOT / "public" / "data"

def norm(s):
    s = (s or "").upper().replace("SAINT", "ST").replace("FORT", "FT").replace("MOUNT", "MT")
    return re.sub(r"[^A-Z0-9]", "", s)

_xw = json.loads((DATA / "geo_crosswalk.json").read_text(encoding="utf-8-sig"))
COUNTY_ID = {e["name"].replace(" County, NE", "").upper(): e["geography_id"] for e in _xw if e["geography_type"] == "county"}
COUNTY_NAME = {e["geography_id"]: e["name"].replace(", NE", "") for e in _xw if e["geography_type"] == "county"}
ZCTA = {e["geography_id"]: e["name"] for e in _xw if e["geography_type"] == "zcta"}
_br = json.loads((DATA / "geo_place_bridge.json").read_text(encoding="utf-8-sig"))
def _bridge_key(name):
    """Bridge names of Census-designated places carry a trailing ' CDP' (Lemoyne CDP): a borrower mailing city 'Lemoyne' is matched to it. Nothing else is stripped."""
    return norm(re.sub(r"\s+CDP$", "", name or "", flags=re.I))
PLACE = {}
for b in _br:
    k = _bridge_key(b["name"])
    if k in PLACE: raise SystemExit("place key collision " + k)
    PLACE[k] = b
PLACE_BY_ID = {b["city_id"]: b for b in _br}

def county_of(name):
    return COUNTY_ID.get((name or "").strip().upper())

def place_of(city):
    return PLACE.get(norm(city))

def zcta_of(z):
    z = (z or "").strip()[:5]
    return z if z in ZCTA else None
