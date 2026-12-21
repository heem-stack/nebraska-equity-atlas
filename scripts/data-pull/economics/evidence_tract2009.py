"""Evidence for the proven gap 'ACS 5-year 2009 tract estimates are on 2000 census-tract boundaries'.
Compares the Nebraska tract id sets the Census API returns for the 2009, 2010 and 2020 vintages of the same table (B19013_001E) and the site's tract geography."""
import json, _lib as L
def ids(year):
    d = L.fetch_json(f"https://api.census.gov/data/{year}/acs/acs5", {"get": "NAME,B19013_001E", "for": "tract:*", "in": "state:31 county:*"}, f"ev_tract_{year}")
    return {"31" + r["county"] + r["tract"] if len(r["county"]) == 3 else r["state"] + r["county"] + r["tract"] for r in L.rows(d)} if d else None
S = {y: ids(y) for y in (2009, 2010, 2014, 2019, 2020, 2024)}
out = {str(y): (None if v is None else len(v)) for y, v in S.items()}
a, b, d = S[2009], S[2010], S[2020]
out["ids_2009_not_in_2010_vintage"] = len(a - b); out["ids_2010_vintage_not_in_2009"] = len(b - a); out["ids_2009_not_in_2020_vintage"] = len(a - d)
# site tract geography (what lint GEO_ID_TRACT accepts): union of tract ids served by 2010_2014 / 2015_2019 / 2020_2024 files
site = set()
import glob
for f in glob.glob(str(L.DATA_DIR / "geo_indicators_economics_acs5_poverty_tract_20*.json")):
    for r in json.load(open(f, encoding="utf8")):
        site.add(str(r["geography_id"]))
out["site_tract_ids_served"] = len(site); out["ids_2009_not_in_site_tract_set"] = len(a - site)
print(json.dumps(out, indent=1))
p = L.MANIFEST_DIR / "economics_tract2009_evidence.json"; p.write_text(json.dumps(out, indent=1), encoding="utf-8")
