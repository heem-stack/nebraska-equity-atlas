"""Stage the BEA Regional Nebraska series (state, 93 counties, Nebraska metro areas where BEA publishes them), 2010 to latest.

Run:  python -I scripts/data-pull/econ_dev/bea/10_build.py        (reads the zips fetched by 00_download.py; no network, no key)
Outputs (all staging, nothing registered): public/data/geo_indicators_econdev_bea_*.json, scripts/data-pull/manifests/econ_dev_bea*.json,
fix-reports/coverage-ledger-econ-dev-bea*.csv. See README.md and CONTRACT.md.

Rules enforced here:
  * dollars are converted to dollars ($1,000 / $1,000,000 units), NOMINAL (current-dollar) and REAL (chained/constant 2017) series have different ids and labels
  * BEA footnote codes are kept verbatim in source_flag; a withheld cell is value null + suppressed + reason, never 0
  * race_group is always 'all' (BEA publishes no race detail)
  * derived shares exist only where numerator and denominator are both published; they carry numerator and denominator
"""
import sys, json, re, math, csv, collections
from decimal import Decimal
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))
import bea_lib as B       # noqa: E402
import specs as S         # noqa: E402
import common as K        # noqa: E402  (topic-econ-dev shared Stage/make_row helpers)

SOURCE = S.SRC_BEA
CW = {c["geography_id"]: c["name"] for c in json.loads((K.DATA / "geo_crosswalk.json").read_text(encoding="utf-8-sig")) if c["geography_type"] == "county"}
COUNTY_NAME = {g: n.replace(", NE", ", Nebraska") for g, n in CW.items()}
SIGNED_FILE = HERE / "signed_ids.json"
SIGNED_RE = re.compile(r"(change|growth|gap|diff|delta|trend|net_|_net|rate_diff|dispar)", re.I)
NOTES = K.NOTES

META, ROWS = {}, []          # base id -> metadata ; list of rows (base ids)
TAB = {}                     # table cache: spec key -> (recs, info)
CELLS = {}                   # (table label, geo, line) -> {year: (Decimal|None, flag)}  for derived shares
LEGEND = {}
RELEASE = {}
ROWTAB = collections.defaultdict(dict)   # tier info per id: {'tier': 'core'|'detail', 'geos': 'cs'}
STATS = {"specs": {}, "dropped_lines": {}}
LABELS_TAKEN = {}


def registry_labels():
    reg = json.loads((K.DATA / "indicator_registry.json").read_text(encoding="utf-8-sig"))["indicators"]
    taken = {v["label"].strip().lower(): k for k, v in reg.items()}
    for mf in sorted(K.MANIFESTS.glob("*_indicator_metadata.json")):
        if mf.name.startswith("econ_dev_bea"):
            continue
        try:
            for k, v in json.loads(mf.read_text(encoding="utf-8")).items():
                lab = (v.get("label") or v.get("indicator") or "").strip().lower()
                if lab:
                    taken.setdefault(lab, k)
        except Exception:
            pass
    return taken


def uniq_label(label, line, ind):
    k = label.strip().lower()
    if k in LABELS_TAKEN and LABELS_TAKEN[k] != ind:
        label = f"{label} [line {line}]"
        k = label.strip().lower()
        if k in LABELS_TAKEN and LABELS_TAKEN[k] != ind:
            raise SystemExit(f"LABEL COLLISION {label!r} with {LABELS_TAKEN[k]} (id {ind})")
    LABELS_TAKEN[k] = ind
    return label


def desc_label(desc):
    d = S.nice(desc)
    if d.lower() == "all industry total":
        return "All industries (total)"
    return d


def tier_of(spec, rec):
    core = S.CORE_LINES.get(spec["key"], set())
    if spec["key"].startswith(("cagdp",)):
        return "core" if rec["desc"] in core else "detail"
    return "core" if rec["line"] in core else "detail"


def direction_of(spec, rec):
    hb = S.HIGHER_BETTER.get(spec["key"], set())
    if spec["key"].startswith("cagdp"):
        return "higher_better" if rec["desc"] in hb else "neutral"
    return "higher_better" if rec["line"] in hb else "neutral"


def decimals_for(unit, unit_text):
    return {"usd": 0, "count": 0, "index": 1, "percent_change": 2, "ratio": 2}.get(unit, 1)


def definition_text(spec, rec, unit_note, dollars, rel, flags_legend):
    nai = f" NAICS {rec['naics']}." if rec["naics"] not in ("...", "") else ""
    basis = {"nominal": "NOMINAL (current-dollar) series: not adjusted for inflation.",
             "real": "REAL series in chained/constant 2017 dollars (BEA's inflation-adjusted measure); never combined with the nominal series.",
             "n/a": ""}[dollars]
    stale = " This BEA file was last updated 2023-11-16 (data through 2022) and is not refreshed in BEA's current release." if spec.get("stale") else ""
    return (f"{S.nice(rec['desc'])}. BEA Regional table {spec['stem']}"
            f", line {rec['line']}.{nai} Unit as published: {rec['unit']}; {unit_note}. {basis} Calendar-year estimates. No race detail: BEA publishes none, so race_group is 'all'. "
            f"A cell BEA withholds ((D) disclosure, (NA) not available, (NM) not meaningful, (L)/(T) below the reporting threshold) is stored as null with suppressed=true and BEA's code in source_flag, never as 0. "
            f"No margin of error is published (estimates built from administrative records, not a sample survey).{stale} BEA release: {rel.get('last_updated')}.")


def geo_of(spec_geos, rec):
    g = rec["geo"]
    if spec_geos == "m":
        return "cbsa", g, rec["name"]
    if g == "31000":
        return ("state", "31", "Nebraska") if "s" in spec_geos else (None, None, None)
    if re.fullmatch(r"31\d{3}", g):
        return ("county", g, COUNTY_NAME[g]) if "c" in spec_geos else (None, None, None)
    return None, None, None


def add_series(spec, rec, ind, label, tier, release, stats):
    unit_text = rec["unit"]
    _, _, dollars, unit_note = B.UNIT_MAP[unit_text]
    unit = B.UNIT_MAP[unit_text][0]
    META[ind] = {"label": label, "indicator": label, "unit": unit, "decimals": decimals_for(unit, unit_text), "direction": direction_of(spec, rec),
                 "definition": definition_text(spec, rec, unit_note, dollars, release, LEGEND.get(spec["table"], {})),
                 "source": SOURCE, "domain": "economics", "race_basis": "none",
                 "race_basis_note": "BEA publishes no race detail for these series; every row has race_group 'all'. Values describe all residents or all jobs, not any race.",
                 "comparableAcrossRaces": False, "dollars": dollars, "subtopic": spec["subtopic"],
                 "bea_table": spec["stem"], "bea_line_code": rec["line"],
                 "bea_unit": unit_text, "unit_conversion": unit_note, "naics": rec["naics"] if rec["naics"] not in ("...", "") else None,
                 "tier": tier, "geos": spec["geos"], "release": release.get("last_updated"), "bea_release_note": release.get("note"),
                 "reliability_note": "No MOE or sample size published; BEA estimates from administrative records. Reliability classification: 'unknown' by the project standard (no MOE) although the source is not a sample survey."}
    if spec.get("stale"):
        META[ind]["stale_source_file"] = True


def emit(spec, rec, ind, tier, info, quarterly=False):
    """All cells of one line of one table -> rows."""
    unit_text = rec["unit"]
    unit, mult, dollars, _ = B.UNIT_MAP[unit_text]
    gt, gid, gname = geo_of(spec["geos"] if not quarterly else "s", rec)
    if gt is None:
        return
    n = 0
    for lab, raw in rec["cells"].items():
        y, q = B.year_of(lab)
        if y is None or y < B.YEAR_MIN:
            continue
        dec, flag = B.parse_cell(raw)
        value = None if dec is None else float(dec * Decimal(mult))
        reason = None
        if dec is None:
            reason = B.FLAG_REASON.get(flag, "not_published") if flag else "not_published"
        r = K.make_row(ind, META[ind]["label"], gt, gid, gname, y, value, unit, SOURCE, rec["table"] or spec["stem"], race="all",
                       flag=flag if dec is None else None, reason=reason, vintage=info["release"]["last_updated"],
                       period=f"{y}{q}" if q else "annual", measure=q)
        r["table"] = f"{spec['stem']}:{rec['line']}"
        ROWS.append(r)
        n += 1
    return n


def run_spec(spec):
    kw = {}
    if spec["geos"] == "m":
        kw["geo_filter"] = lambda r: "NE" in re.sub(r"^[^,]+,\s*", "", r["name"].split("(")[0]).strip().split("-")
    recs, info = B.load_table(spec["table"], spec["stem"], member=spec.get("member"), **kw)
    LEGEND[spec["table"]] = B.legend(spec["table"])
    RELEASE[spec["key"]] = info["release"]
    TAB[spec["key"]] = (recs, info)
    # remember every cell for derived shares / verification
    for r in recs:
        d = CELLS.setdefault((spec["stem"], r["geo"], r["line"]), {})
        for lab, raw in r["cells"].items():
            y, q = B.year_of(lab)
            if y is not None and q is None:
                d[y] = B.parse_cell(raw)
    lines = collections.OrderedDict()
    for r in recs:
        lines.setdefault(r["line"], r)
    stats = {"member": info["member"], "release": info["release"], "lines_in_file": len(lines), "lines_staged": 0, "lines_dup_skipped": [], "lines_excluded": []}
    taken = set()
    cagdp_desc = None
    if spec.get("extra_only"):
        cg = {"sagdp2x": "CAGDP2", "sagdp9x": "CAGDP9"}[spec["key"]]
        cr, _ = B.load_table(cg, cg)
        cagdp_desc = {x["desc"] for x in cr}
    for line, rec in lines.items():
        if (spec["stem"], line) in S.DUP_LINES:
            stats["lines_dup_skipped"].append([line, S.DUP_LINES[(spec["stem"], line)]])
            continue
        if spec.get("only_lines") and line not in spec["only_lines"]:
            stats["lines_excluded"].append(line); continue
        if line in spec.get("skip_lines", ()):
            stats["lines_dup_skipped"].append([line, "dup of another staged series"]); continue
        if spec.get("extra_only") and rec["desc"] in cagdp_desc:
            stats["lines_dup_skipped"].append([line, "CAGDP county-and-state series"]); continue
        if spec.get("totals_only") and rec["desc"] not in S.CORE_LINES["cagdp2"]:
            stats["lines_excluded"].append(line); continue
        suffix = S.line_id(spec, rec, taken)
        taken.add(suffix)
        ind = f"{spec['idp']}_{suffix}"
        hb_key = (spec["key"], line)
        if hb_key in S.HEADLINE:
            base = S.HEADLINE[hb_key][1]
        else:
            base = desc_label(rec["desc"])
        unit_text = rec["unit"]
        dollars = B.UNIT_MAP[unit_text][2]
        label = f"{spec['prefix']}{base} {S.suffix_for(dollars, unit_text)}".replace("  ", " ")
        label = uniq_label(label, line, ind)
        tier = tier_of(spec, rec)
        if spec["geos"] in ("s", "m"):
            tier = tier if spec["key"] in S.CORE_LINES else "detail"
        add_series(spec, rec, ind, label, tier, info["release"], stats)
        # emit rows for every geography of this line (state + counties share a line code)
        for rr in recs:
            if rr["line"] != line:
                continue
            emit(spec, rr, ind, tier, info)
        stats["lines_staged"] += 1
    STATS["specs"][spec["key"]] = stats


def rec_cells(stem, geo, line):
    return CELLS.get((stem, geo, line))


def add_share(ind, label, num_ref, den_ref, tier, defn_extra, spec_key, subtopic, direction="neutral"):
    """Derived share = numerator / denominator x 100, only where both are published (same table family and release)."""
    (nstem, nline), (dstem, dline) = num_ref, den_ref
    METAx = {"label": label, "indicator": label, "unit": "percent_0_100", "decimals": 1, "direction": direction,
             "definition": (f"{label.rsplit(' (BEA)', 1)[0]}: derived by this project as 100 x numerator / denominator, where the numerator is BEA {nstem} line {nline} and the denominator is BEA {dstem} line {dline}, "
                            f"both nominal (current-dollar) or count series from the same BEA release ({RELEASE[spec_key]['last_updated']}); {defn_extra} Only computed where both parts are published for that geography and year; "
                            f"otherwise null with suppression_reason 'derived_input_withheld'. numerator and denominator are carried on every row. Composition measure: neutral, not a good-or-bad indicator."),
             "source": SOURCE, "domain": "economics", "race_basis": "none",
             "race_basis_note": "BEA publishes no race detail; every row has race_group 'all'.", "comparableAcrossRaces": False, "dollars": "n/a",
             "subtopic": subtopic, "bea_table": f"{nstem}/{dstem}", "bea_line_code": f"{nline}/{dline}", "bea_unit": "derived share", "unit_conversion": "none (ratio of two series in the same unit)",
             "naics": None, "tier": tier, "geos": "cs", "release": RELEASE[spec_key]["last_updated"], "derived": True,
             "reliability_note": "Ratio of two BEA estimates; no MOE published; unknown reliability class by the project standard."}
    META[ind] = METAx
    geos = sorted({g for (st, g, ln) in CELLS if st == nstem and ln == nline})
    for g in geos:
        gt, gid, gname = geo_of("cs", {"geo": g, "name": ""}) if g != "31000" else ("state", "31", "Nebraska")
        if gt is None:
            continue
        nc = CELLS.get((nstem, g, nline)); dc = CELLS.get((dstem, g, dline))
        if not nc or not dc:
            continue
        nunit = None
        for y in sorted(set(nc) & set(dc)):
            if y < B.YEAR_MIN:
                continue
            (nv, nf), (dv, df) = nc[y], dc[y]
            if nv is not None and dv is not None and dv != 0:
                mult = Decimal(S_MULT[nstem, nline]); dmult = Decimal(S_MULT[dstem, dline])
                num = float(nv * mult); den = float(dv * dmult)
                val = round(num / den * 100.0, 6)
                r = K.make_row(ind, label, gt, gid, gname, y, val, "percent_0_100", SOURCE, f"derived {nstem}:{nline} / {dstem}:{dline}", race="all",
                               num_=num, den_=den, vintage=RELEASE[spec_key]["last_updated"], period="annual", quality="derived_share")
            else:
                fl = "/".join(x for x in (nf, df) if x)
                r = K.make_row(ind, label, gt, gid, gname, y, None, "percent_0_100", SOURCE, f"derived {nstem}:{nline} / {dstem}:{dline}", race="all",
                               flag=fl or None, reason="derived_input_withheld", vintage=RELEASE[spec_key]["last_updated"], period="annual", quality="derived_share")
            ROWS.append(r)


S_MULT = {}


def build_shares():
    # unit multipliers of the staged lines (dollars: thousands -> 1000, jobs: 1)
    for key in ("cainc4", "cainc5n", "cagdp2", "caemp25n"):
        for rec in TAB[key][0]:
            S_MULT[(SPEC_STEM[key], rec["line"])] = B.UNIT_MAP[rec["unit"]][1]
    for suf, label, num_ref, den_ref in S.SHARES_INCOME:
        add_share(f"econdev_bea_share_{suf}", label, num_ref, den_ref, "core", "a composition share of income.", "cainc4", "income_composition")
    taken = set()
    r5 = {r["line"]: r for r in TAB["cainc5n"][0] if r["geo"] == "31000"}
    for line in sorted(S.SECTOR_LINES - {82, 90}):     # nonfarm / private nonfarm are not shares: they exceed 100% of earnings when farm earnings are negative
        rec = r5[line]
        sl = S.slug(S.nice(rec["desc"]))
        ind = f"econdev_bea_share_earnings_{sl}"
        if ind in taken:
            ind += f"_l{line}"
        taken.add(ind)
        label = uniq_label(f"Share of earnings by place of work: {desc_label(rec['desc'])} (BEA)", line, ind)
        add_share(ind, label, ("CAINC5N", line), ("CAINC5N", 35), "detail", "share of all earnings by place of work earned in this industry.", "cainc5n", "earnings_by_industry")
    g2 = {r["desc"]: r for r in TAB["cagdp2"][0] if r["geo"] == "31000"}
    for desc, rec in g2.items():
        if rec["line"] == 1:
            continue
        sl = S.slug(S.nice(desc)); ind = f"econdev_bea_share_gdp_{sl}"
        label = uniq_label(f"Share of GDP: {desc_label(desc)} (BEA)", rec["line"], ind)
        tier = "core" if desc in ("Private industries", "Government and government enterprises") else "detail"
        add_share(ind, label, ("CAGDP2", rec["line"]), ("CAGDP2", 1), tier, "share of all-industry GDP in current dollars (industry groupings overlap: do not add all shares).", "cagdp2", "gdp_by_industry")
    e = {r["line"]: r for r in TAB["caemp25n"][0] if r["geo"] == "31000"}
    for line in sorted(S.JOBS_SECTOR_LINES):
        rec = e[line]
        sl = S.slug(S.nice(rec["desc"])); ind = f"econdev_bea_share_jobs_{sl}"
        label = uniq_label(f"Share of total jobs: {desc_label(rec['desc'])} (BEA)", line, ind)
        add_share(ind, label, ("CAEMP25N", line), ("CAEMP25N", 10), "detail", "share of all jobs (full-time plus part-time) in this category.", "caemp25n", "employment_by_industry")


SPEC_STEM = {s["key"]: s["stem"] for s in S.SPECS}


def quarterly():
    rows0 = len(ROWS)
    for qs in S.QUARTERLY:
        recs, info = B.load_table(qs["table"], qs["stem"], geo_filter=lambda r: r["geo"] == "31000")
        RELEASE[qs["key"]] = info["release"]
        for rec in recs:
            suffix = S.slug(S.nice(rec["desc"])) if (qs["key"], rec["line"]) not in S.HEADLINE else S.HEADLINE[(qs["key"], rec["line"])][0]
            unit = B.UNIT_MAP[rec["unit"]]
            dollars = unit[2]
            base = S.nice(rec["desc"]).replace(", seasonally adjusted", "")
            label = uniq_label(f"{qs['prefix']}{base} {S.suffix_for(dollars, rec['unit'])}", rec["line"], f"econdev_bea_{qs['key']}_{suffix}")
            ind = f"econdev_bea_{qs['key']}_{suffix}"
            fake = dict(qs); fake.update(geos="s", key=qs["key"], stale=False)
            add_series(fake, rec, ind, label, "detail", info["release"], {})
            META[ind]["quarterly"] = True
            META[ind]["definition"] = META[ind]["definition"].replace("Calendar-year estimates.", "Quarterly estimates.")
            if rec["line"] in (1, 3):
                META[ind]["direction"] = "higher_better"
            META[ind]["definition"] += " Quarterly series: the quarter is in `measure` (Q1-Q4) and `period` (for example 2024Q3); personal income is at seasonally adjusted annual rates."
            emit(fake, rec, ind, "detail", info, quarterly=True)
    return len(ROWS) - rows0


def main():
    global LABELS_TAKEN
    LABELS_TAKEN = registry_labels()
    for spec in S.SPECS:
        print("spec", spec["key"], flush=True)
        run_spec(spec)
    build_shares()
    nq = quarterly()
    print("rows before id fixes:", len(ROWS), "ids:", len(META), "quarterly rows", nq)
    # signed ids: any id with a negative published value must carry a sign token (intake gate: sanity.mjs SIGNED_RE)
    signed = set(json.loads(SIGNED_FILE.read_text()) if SIGNED_FILE.exists() else [])
    neg = {r["indicator_id"] for r in ROWS if r["value"] is not None and r["value"] < 0 and r["unit"] in ("usd", "count", "percent_0_100", "index", "ratio")}
    signed |= {i for i in neg if not SIGNED_RE.search(i)}
    SIGNED_FILE.write_text(json.dumps(sorted(signed), indent=1))
    rename = {i: i + "_net" for i in signed}
    # a negative percent_change unit does not need a sign token
    for r in ROWS:
        if r["indicator_id"] in rename:
            r["indicator_id"] = rename[r["indicator_id"]]
    for old, new in rename.items():
        if old in META:
            META[new] = META.pop(old); META[new]["signed"] = True
            META[new]["signed_note"] = "BEA value can be negative (net income or net flow); id carries the '_net' token so sign-tolerant gates treat it as signed."
            LABELS_TAKEN[META[new]["label"].strip().lower()] = new
    print("renamed signed ids:", len(rename))
    write_outputs()


def level_of(r):
    return r["geography_level"]


def write_outputs():
    FAM = {}
    fam_of_id = {}
    for key, spec in S.SPEC.items():
        pass
    # assign every id a family for file naming
    id_family = {}
    for ind, m in META.items():
        t = m["bea_table"]
        if m.get("quarterly"):
            id_family[ind] = "quarterly"
        elif m.get("derived"):
            id_family[ind] = {"income_composition": "income", "earnings_by_industry": "earnings", "gdp_by_industry": "gdp", "employment_by_industry": "jobs"}[m["subtopic"]]
        elif t in ("CAINC1", "CAINC4", "CAINC30", "CAINC91", "CAINC35", "CAINC45"):
            id_family[ind] = "income"
        elif t == "CAINC5N":
            id_family[ind] = "earnings"
        elif t == "CAINC6N":
            id_family[ind] = "compensation"
        elif t == "CAEMP25N":
            id_family[ind] = "jobs"
        elif t.startswith("CAGDP"):
            id_family[ind] = "gdp"
        elif m["geos"] == "m":
            id_family[ind] = "cbsa"
        else:
            id_family[ind] = "statex"
    buckets = collections.defaultdict(list)
    for r in ROWS:
        ind = r["indicator_id"]
        fam = id_family[ind]
        lvl = r["geography_level"]
        if lvl == "county":
            buckets[("county", fam)].append(r)
        elif lvl == "cbsa":
            buckets[("cbsa", "cbsa")].append(r)
        elif fam == "quarterly":
            buckets[("state", "quarterly")].append(r)
        else:
            tier = META[ind]["tier"]
            buckets[("state", "core" if tier == "core" else "detail")].append(r)
    out_files = []
    script = "scripts/data-pull/econ_dev/bea/10_build.py"
    for old in K.DATA.glob("geo_indicators_econdev_bea_*.json"):     # own earlier staged files only
        old.unlink()
    for mfn in ("econ_dev_bea.json", "econ_dev_bea_indicator_metadata.json"):
        if (K.MANIFESTS / mfn).exists():
            (K.MANIFESTS / mfn).unlink()
    for (lvl, fam), rows in sorted(buckets.items()):
        years = sorted({r["year"] for r in rows})
        sample = len(json.dumps(rows[0], separators=(",", ":"), ensure_ascii=False)) + 1
        est = sum(len(json.dumps(r, separators=(",", ":"), ensure_ascii=False)) + 1 for r in rows[::max(1, len(rows) // 400)]) / max(1, len(rows[::max(1, len(rows) // 400)])) * len(rows)
        n = max(1, math.ceil(est * 1.15 / 17.0e6))
        # split by year ranges with roughly equal bytes
        by_year = collections.Counter(r["year"] for r in rows)
        groups, cur, acc = [], [], 0.0
        target = len(rows) / n
        for y in years:
            cur.append(y); acc += by_year[y]
            if acc >= target and len(groups) < n - 1:
                groups.append(cur); cur, acc = [], 0.0
        if cur:
            groups.append(cur)
        for gi, ys in enumerate(groups):
            sub = [r for r in rows if r["year"] in set(ys)]
            stemname = lvl if lvl == fam else f"{lvl}_{fam}"
            name = f"geo_indicators_econdev_bea_{stemname}_{ys[0]}_{ys[-1]}.json"
            ids = sorted({r["indicator_id"] for r in sub})
            st = K.Stage("bea")
            st.rows = sub
            st.meta = {i: META[i] for i in ids}
            st.write(name, script, f"{SOURCE}; bulk CSV downloads https://apps.bea.gov/regional/zip/<TABLE>.zip (no API key)",
                     ", ".join(sorted({META[i]['bea_table'] for i in ids})),
                     note=f"BEA Regional {lvl} {fam} series; race_group all (BEA has no race detail); NOMINAL and REAL series have separate ids; est size {est/1e6:.1f} MB over {len(groups)} file(s)")
            out_files.append(name)
    # the Stage meta writer wrote the metadata for every id; write the complete metadata once more (ids present in more than one file)
    mmf = K.MANIFESTS / "econ_dev_bea_indicator_metadata.json"
    full = {i: m for i, m in META.items()}
    mmf.write_text(json.dumps(full, indent=1), encoding="utf-8")
    write_ledger()
    json.dump({"files": out_files, "specs": STATS["specs"], "n_rows": len(ROWS), "n_ids": len(META)}, open(B.CACHE / "build_stats.json", "w"), indent=1, default=str)
    print("files:", len(out_files), "rows:", len(ROWS), "ids:", len(META))


def write_ledger():
    g = collections.defaultdict(lambda: {"rows": [], "geos": set(), "flags": collections.Counter()})
    for r in ROWS:
        k = (r["indicator_id"], r["geography_level"])
        d = g[k]
        d["rows"].append((r["year"], r["value"] is not None, r.get("measure")))
        if r["value"] is None:
            d["flags"][r.get("source_flag", "none")] += 1
    # table last year per spec for the missing-year computation
    out = []
    for (ind, lvl), d in sorted(g.items()):
        m = META[ind]
        rows = d["rows"]
        pub_years = sorted({y for y, ok, q in rows if ok})
        all_years = sorted({y for y, ok, q in rows})
        n = len(rows); sup = sum(1 for _, ok, _q in rows if not ok)
        if pub_years:
            fy, ly = pub_years[0], pub_years[-1]
            missing = [y for y in range(B.YEAR_MIN, all_years[-1] + 1) if y not in set(pub_years)]
        else:
            fy = ly = ""; missing = all_years
        status = "loaded" if sup == 0 else ("suppressed" if sup == n else "partially loaded")
        flagtxt = "; ".join(f"{k}:{v}" for k, v in sorted(d["flags"].items())) if d["flags"] else ""
        note = f"BEA {m['bea_table']} line {m['bea_line_code']}; {m['dollars']} dollars; tier {m['tier']}"
        if flagtxt:
            note += f"; withheld cells by BEA code {flagtxt}"
        if m.get("stale_source_file"):
            note += "; source file last updated 2023-11-16 (through 2022)"
        out.append({"measure": ind, "geography_level": lvl, "race_group": "all", "first_year": fy, "last_year": ly,
                    "missing_years": ";".join(map(str, missing)), "status": status, "n_cells": n, "n_suppressed": sup, "source": f"BEA {m['bea_table']}", "note": note})
    cols = ["measure", "geography_level", "race_group", "first_year", "last_year", "missing_years", "status", "n_cells", "n_suppressed", "source", "note"]
    extra = not_staged_rows()
    with open(NOTES / "coverage-ledger-econ-dev-bea.csv", "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=cols); w.writeheader(); w.writerows(out + extra)
    # county gaps: every id x county with no published value in any year
    gaps = []
    bycell = collections.defaultdict(lambda: [0, 0, set(), None])
    for r in ROWS:
        if r["geography_level"] != "county":
            continue
        e = bycell[(r["indicator_id"], r["geography_id"])]
        e[0] += 1
        if r["value"] is not None:
            e[1] += 1
        else:
            e[2].add(r.get("source_flag", ""))
    for (ind, gid), (n, ok, fl, _) in sorted(bycell.items()):
        if ok == 0:
            gaps.append({"measure": ind, "geography_id": gid, "geography_name": COUNTY_NAME[gid], "n_years": n, "withheld_codes": "/".join(sorted(x for x in fl if x))})
    with open(NOTES / "coverage-ledger-econ-dev-bea-county-gaps.csv", "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=["measure", "geography_id", "geography_name", "n_years", "withheld_codes"]); w.writeheader(); w.writerows(gaps)
    print("ledger rows", len(out) + len(extra), "county x id fully withheld:", len(gaps))


def not_staged_rows():
    def row(measure, lvl, status, source, note, fy="", ly=""):
        return {"measure": measure, "geography_level": lvl, "race_group": "all", "first_year": fy, "last_year": ly, "missing_years": "", "status": status, "n_cells": 0, "n_suppressed": 0, "source": source, "note": note}
    return [
        row("BEA API (apps.bea.gov/api, any table)", "all", "restricted", "BEA API", "Needs a UserID key; the project holds none and does not register for one (CONTRACT rule 1). Open bulk CSVs used instead; 'API unavailable (key not held)'."),
        row("Personal income, GDP, earnings, jobs by metropolitan / micropolitan area (MAINC*, MAGDP*, MAEMP*)", "cbsa", "restricted", "BEA Regional (API / interactive tables only)", "Not in the open bulk files: /regional/zip/MAINC1, MAINC4, MAGDP1, MAGDP2, MAGDP9, MAEMP25N, MAINC30 each return BEA's HTML not-found page (28,185 bytes). Available only through the keyed API or the interactive tool. Nebraska MSAs: Grand Island 24260, Lincoln 30700, Omaha-Council Bluffs NE-IA 36540, Sioux City IA-NE-SD 43580; micropolitan areas (for example Kearney, Scottsbluff, Norfolk) are not published in any open bulk file."),
        row("Regional price parities, micropolitan areas", "cbsa", "not publicly published", "BEA MARPP", "MARPP covers metropolitan statistical areas only; no micropolitan RPPs."),
        row("Real personal income / real per capita personal income, metropolitan areas (MARPI)", "cbsa", "not publicly published", "BEA MARPP.zip", "MARPP.zip contains only the RPP and implicit price deflator by MSA; real personal income by MSA is not in the open zip."),
        row("Regional price parities and real income, counties (CARPP, CARPI)", "county", "not publicly published", "BEA", "BEA publishes price parities only for states, metropolitan areas and metro/nonmetro portions; no county RPP or county real personal income exists. County income and GDP are nominal (CAINC) or chained-dollar GDP (CAGDP9): chained GDP is real but county incomes are not price-adjusted."),
        row("Nebraska metropolitan and nonmetropolitan portions (PARPP, PAIRPD)", "other", "not yet pulled", "BEA PARPP.zip", "Downloaded and verified present (Nebraska metropolitan portion and nonmetropolitan portion RPPs) but not staged: the site has no geography level for 'metro portion of a state'. Available on request as a state-level companion if a level is defined."),
        row("Employment (jobs) by county after 2022 (CAEMP25N)", "county", "not publicly published", "BEA CAEMP25N.zip", "The county jobs file was last updated 2023-11-16 and ends at 2022; BEA's December 2026 county release (CAINC1/4/5N/6N/30/91, CAGDP*) carries no jobs table. State jobs through 2025 are in econdev_bea_sainc30_* (state series)."),
        row("Transfer receipts detail and farm income and expenses by county after 2022 (CAINC35, CAINC45)", "county", "not publicly published", "BEA CAINC35.zip, CAINC45.zip", "Both files exist in /regional/zip/ but are not on BEA's download list page and were last updated 2023-11-16 (data through 2022). Staged as stale series with their own ids; not refreshed in the 2026 county release."),
        row("Personal consumption expenditures price index (PCE price index)", "state", "not publicly published", "BEA NIPA (not Regional)", "BEA publishes the PCE price index in the national NIPA tables (API / interactive); the Regional bulk files carry only current-dollar PCE (SAPCE) and the regional price parities / implicit regional price deflator (SARPP), which are staged."),
        row("Quarterly state GDP detail and quarterly personal income detail (SQGDP2/8/9/11, SQINC4/5N/6N/7N/11/12/35)", "state", "not yet pulled", "BEA SQGDP.zip, SQINC.zip", "Quarterly headline series (SQINC1, SQGDP1) are staged; the quarterly industry and component detail tables are in the files but not staged (id explosion, low incremental value)."),
        row("State sub-industry detail beyond the 34 county-comparable industries for SAGDP3-SAGDP7 and SAGDP8/SAGDP11 (58 further lines each)", "state", "not yet pulled", "BEA SAGDP.zip", "Taxes, compensation, subsidies, taxes less subsidies and gross operating surplus are staged for all industries / private industries / government only. Sub-industry lines are in the file and can be added by changing specs.py."),
        row("State PCE by type of product and by function (SAPCE3, SAPCE4, SAPCE5)", "state", "not yet pulled", "BEA SAPCE.zip", "SAPCE1 and SAPCE2 (PCE and per capita PCE by major type of product) are staged; SAPCE3 (112 lines), SAPCE4 (133 lines) and SAPCE5 (22 lines) are in the file, not staged."),
        row("State wages and salaries by NAICS industry (SAINC7N, 113 lines) and state/local government pension-plan transactions (SAINC70, 32 lines)", "state", "not yet pulled", "BEA SAINC.zip", "In the file; not staged: not on the requested list, wages by industry largely duplicates earnings by industry (CAINC5N) and SAINC70 is plan accounting rather than a regional-economy indicator. Add the specs in specs.py to stage them."),
        row("Pre-2010 years of every series", "all", "not yet pulled", "BEA", "Out of the 2010-to-latest scope (user directive 2026-12-24). The files carry 1969/1929/2001 onward and can be back-filled."),
        row("Personal income by county, 1969-2009 SIC-based industry tables (CAINC5S, CAINC6S, CAEMP25S)", "county", "not yet pulled", "BEA", "SIC-based industry series end in 2000/2001; they pre-date the 2010 scope and use a different classification (NAICS from 2001)."),
    ]


if __name__ == "__main__":
    main()
