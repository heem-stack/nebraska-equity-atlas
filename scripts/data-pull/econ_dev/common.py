"""Shared helpers for the topic-econ-dev Census pulls (staging only). See CONTRACT.md.

- CENSUS_API_KEY is read in-process by economics/_lib.py (never printed or written). Responses are cached WITHOUT the key
  under scripts/data-pull/.cache/econ_dev/<tag>/ and every request is logged without the key.
- Row/metadata/ledger helpers so every script stages the same shape.
"""
import json, os, re, sys, collections, datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "economics"))
import _lib as L            # noqa: E402
import acs_race_core as C   # noqa: E402

ROOT = L.ROOT
DATA = L.DATA_DIR
MANIFESTS = L.MANIFEST_DIR
NOTES = Path(os.environ.get("ECON_DEV_NOTES", r"C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports"))
CACHE_ROOT = ROOT / "scripts" / "data-pull" / ".cache" / "econ_dev"
API = "https://api.census.gov/data"


def use_cache(tag):
    p = CACHE_ROOT / tag
    p.mkdir(parents=True, exist_ok=True)
    L.CACHE = p
    L.LOG = p / "pull_log.jsonl"
    return p


def census(path, params, tag="req"):
    """GET api.census.gov/data/<path>; returns list of dict rows, [] for no data (204/400/404 are logged, not raised)."""
    try:
        return L.rows(L.fetch_json(f"{API}/{path}", params, tag))
    except RuntimeError as e:
        if "Expecting value" in str(e):      # the API answers 200 with an empty body when no cell matches the predicates
            return []
        raise


def num(x):
    return L.num(x)


# ---- race groups: ABS / SBO codes -> canonical slugs (race of OWNER; any ethnicity unless the table says otherwise)
OWNER_RACE = {("00", "001"): "all", ("30", "001"): "white", ("40", "001"): "black", ("50", "001"): "aian",
              ("60", "001"): "asian", ("70", "001"): "nhpi", ("00", "020"): "hispanic",
              ("00", "030"): "not_hispanic", ("90", "001"): "multiracial_owner_classifiable"}
LABEL = dict(C.LABEL)
LABEL.update({"not_hispanic": "Not Hispanic", "not_reported": "Not reported"})


def geo_name(gt, nm, gid=None):
    if gt == "state":
        return "Nebraska"
    return nm


def make_row(ind, label, gt, gid, gname, year, value, unit, source, table, race="all", measure=None, moe=None,
             num_=None, den_=None, flag=None, reason=None, band=None, vintage=None, rse=None, period=None,
             quality=None, domain="economics", subtopic=None, extra=None):
    """One staged row. value None => suppressed with a reason (never 0)."""
    sup = value is None
    r = {"indicator_id": ind, "indicator": label, "domain": domain, "geography_id": gid, "geography_name": gname,
         "geo_type": gt, "geography_level": gt, "race_group": race, "raceth_label": LABEL.get(race, race),
         "value": value, "year": year, "unit": unit, "source": source, "table": table,
         "suppressed": sup}
    if measure is not None:
        r["measure"] = measure
    if vintage is not None:
        r["vintage"] = vintage
    if period is not None:
        r["period"] = period
    if moe is not None:
        r["moe"] = moe
    if rse is not None:
        r["rse_percent"] = rse
    if num_ is not None:
        r["numerator"] = num_
    if den_ is not None:
        r["denominator"] = den_
    if flag not in (None, ""):
        r["source_flag"] = flag
    if band:
        r["value_band"] = band
    if sup:
        r["suppression_reason"] = reason or "not_published"
    if quality:
        r["quality_flag"] = quality
    if extra:
        r.update(extra)
    return r


# ---- metadata + ledger ------------------------------------------------------------------------------------------
class Stage:
    """Collects rows + metadata for one staged file, then writes file, manifest entry, metadata and ledger rows."""

    def __init__(self, source_key, manifest_note=""):
        self.source_key = source_key
        self.rows = []
        self.meta = {}
        self.note = manifest_note

    def declare(self, ind, label, unit, decimals, direction, definition, source, race_basis, race_basis_note="",
                comparable=False, dollars="n/a", subtopic="business", per=None, extends=None):
        self.meta[ind] = {"label": label, "indicator": label, "unit": unit, "decimals": decimals, "direction": direction,
                          "definition": definition, "source": source, "domain": "economics",
                          "race_basis": race_basis, "race_basis_note": race_basis_note,
                          "comparableAcrossRaces": comparable, "dollars": dollars, "subtopic": subtopic}
        if per:
            self.meta[ind]["per"] = per
        if extends:
            self.meta[ind]["extends_existing_id"] = extends

    def add(self, *a, **k):
        self.rows.append(make_row(*a, **k))

    def finalize(self):
        # place ids via the bridge; drops (and reports) places missing from geo_place_bridge.json
        C.finalize_rows(self.rows)
        # unique key check
        seen = collections.Counter()
        for r in self.rows:
            seen[(r["indicator_id"], r["geography_id"], r["year"], r["race_group"], r.get("measure"))] += 1
        dup = [k for k, v in seen.items() if v > 1]
        if dup:
            raise SystemExit(f"DUPLICATE KEYS ({len(dup)}), first: {dup[:3]}")
        undeclared = {r["indicator_id"] for r in self.rows} - set(self.meta)
        if undeclared:
            raise SystemExit(f"undeclared indicators: {sorted(undeclared)}")

    def write(self, out_name, script, source_desc, tables, note=""):
        self.finalize()
        path = DATA / out_name
        L.write_json(path, self.rows)
        yrs = sorted({r["year"] for r in self.rows})
        ids = sorted({r["indicator_id"] for r in self.rows})
        levels = sorted({r["geography_level"] for r in self.rows})
        sup = sum(1 for r in self.rows if r["suppressed"])
        mf = MANIFESTS / f"econ_dev_{self.source_key}.json"
        cur = {"domain": f"econ_dev_{self.source_key}", "owner": "topic-econ-dev", "entries": []}
        if mf.exists():
            cur = json.loads(mf.read_text(encoding="utf-8"))
        cur["entries"] = [e for e in cur["entries"] if e.get("output_file") != out_name]
        cur["entries"].append({"output_file": out_name, "source": source_desc, "tables": tables, "vintages": yrs, "geo_levels": levels,
                               "indicators": ids, "rows": len(self.rows), "suppressed_rows": sup,
                               "script": script, "pulled_at": L.now_iso(), "note": note or self.note})
        cur["updated_at"] = L.now_iso()
        mf.write_text(json.dumps(cur, indent=2), encoding="utf-8")
        mmf = MANIFESTS / f"econ_dev_{self.source_key}_indicator_metadata.json"
        allmeta = json.loads(mmf.read_text(encoding="utf-8")) if mmf.exists() else {}
        allmeta.update({i: self.meta[i] for i in ids})
        mmf.write_text(json.dumps(allmeta, indent=1), encoding="utf-8")
        print(f"wrote {out_name}: {len(self.rows)} rows, {len(ids)} ids, levels {levels}, years {yrs[0]}-{yrs[-1]}, suppressed {sup}")
        return path

    def ledger(self, csv_path, status_default="loaded", note_by_ind=None):
        """Append ledger rows (measure x level x race) for this stage. Replaces earlier rows of the same source+file."""
        import csv
        note_by_ind = note_by_ind or {}
        g = collections.defaultdict(lambda: {"years": set(), "n": 0, "sup": 0})
        for r in self.rows:
            k = (r["indicator_id"], r["geography_level"], r["race_group"])
            g[k]["years"].add(r["year"]); g[k]["n"] += 1; g[k]["sup"] += 1 if r["suppressed"] else 0
        out = []
        for (ind, lvl, race), v in sorted(g.items()):
            ys = sorted(v["years"]); full = set(range(ys[0], ys[-1] + 1))
            miss = sorted(full - set(ys))
            status = "loaded" if v["sup"] == 0 else ("suppressed" if v["sup"] == v["n"] else "partially loaded")
            out.append({"measure": ind, "geography_level": lvl, "race_group": race, "first_year": ys[0], "last_year": ys[-1],
                        "years_present": len(ys), "missing_years_within_range": ";".join(map(str, miss)),
                        "status": status if status_default == "loaded" else status_default, "n_cells": v["n"], "n_suppressed": v["sup"],
                        "source": self.meta[ind]["source"], "note": note_by_ind.get(ind, "")})
        cols = ["measure", "geography_level", "race_group", "first_year", "last_year", "years_present", "missing_years_within_range",
                "status", "n_cells", "n_suppressed", "source", "note"]
        existing = []
        if Path(csv_path).exists():
            with open(csv_path, newline="", encoding="utf-8") as fh:
                existing = [r for r in csv.DictReader(fh)]
        mine = {(o["measure"], o["geography_level"], o["race_group"]) for o in out}
        existing = [e for e in existing if (e["measure"], e["geography_level"], e["race_group"]) not in mine]
        with open(csv_path, "w", newline="", encoding="utf-8") as fh:
            w = csv.DictWriter(fh, fieldnames=cols); w.writeheader(); w.writerows(existing + out)
        return out


def ne_zctas():
    xw = json.loads((DATA / "geo_crosswalk.json").read_text(encoding="utf-8-sig"))
    return {r["geography_id"] for r in xw if r["geography_type"] == "zcta"}


def ne_places():
    return {b["place_fips"]: b for b in json.loads((DATA / "geo_place_bridge.json").read_text(encoding="utf-8-sig"))}


def ne_counties():
    return {"31" + str(1 + i * 2).zfill(3) for i in range(93)}


_CN = {}


def county_names():
    """{'31001': 'Adams County, Nebraska', ...} from the existing staged CBP file (single source for county display names)."""
    if not _CN:
        for r in json.loads((DATA / "geo_indicators_economics_cbp_nonemployer_state_county_2015_2024.json").read_text(encoding="utf-8")):
            if r["geography_level"] == "county":
                _CN[r["geography_id"]] = r["geography_name"]
    return _CN
