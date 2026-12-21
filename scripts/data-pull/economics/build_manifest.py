"""Rebuild scripts/data-pull/manifests/economics.json from the files actually on disk (safe after parallel runs).
Provenance per file: source, tables, vintages, geo levels, indicators, row counts, suppression counts, size."""
import glob, json, os, collections
import _lib as L
PAT = ["geo_indicators_economics_acs5_*", "geo_indicators_economics_acs1_*", "geo_indicators_workforce_acs5_*", "geo_indicators_economics_saipe_*",
       "geo_indicators_economics_cbp_*", "geo_indicators_economics_abs_*", "geo_indicators_workforce_qwi_*", "geo_indicators_economics_bls_*", "geo_indicators_workforce_lodes_*", "geo_indicators_workforce_acs1_*"]
old = {}
mp = L.MANIFEST_DIR / "economics.json"
if mp.exists():
    for e in json.loads(mp.read_text(encoding="utf-8"))["entries"]:
        old[e["output_file"]] = e
entries = []
for pat in PAT:
    for f in sorted(glob.glob(str(L.DATA_DIR / (pat + ".json")))):
        d = json.loads(open(f, encoding="utf-8").read()); n = os.path.basename(f)
        o = old.get(n, {})
        src = d[0]["source"].split("-")[0] if d else "EMPTY"
        tables = collections.Counter(r.get("table") for r in d)
        entries.append({
            "output_file": n, "source": o.get("source") or {"ACS5": "Census ACS 5-year API", "ACS1": "Census ACS 1-year API", "SAIPE": "Census SAIPE", "CBP": "Census CBP/NES", "ABSCS": "Census ABS/NES-D", "QWI": "Census LEHD QWI", "BLS": "BLS LAUS public API", "LODES8": "LEHD LODES8"}.get(src, src),
            "tables": sorted(t for t in tables if t), "vintages": sorted({r["year"] for r in d}),
            "geo_levels": sorted({r["geography_level"] for r in d}), "indicators": sorted({r["indicator_id"] for r in d}),
            "row_count": len(d), "published_rows": sum(1 for r in d if r["value"] is not None), "suppressed_rows": sum(1 for r in d if r["suppressed"]),
            "bytes": os.path.getsize(f), "script": o.get("script"), "pulled_at": o.get("pulled_at"), "note": o.get("note"),
            "scale": o.get("scale")})
mp.write_text(json.dumps({"domain": "economics", "updated_at": L.now_iso(), "entries": entries}, indent=2), encoding="utf-8")
print(len(entries), "entries;", sum(e["row_count"] for e in entries), "rows;", round(sum(e["bytes"] for e in entries) / 1e6), "MB")
