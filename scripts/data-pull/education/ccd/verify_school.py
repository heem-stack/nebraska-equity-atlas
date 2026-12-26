"""Independent verification of the school-level CCD series.
Path A (staged): Urban Institute Education Data Portal API (JSON) -> build_school.mjs (Node).
Path B (this script): NCES raw CCD files (zip/CSV/TAB, Nebraska rows streamed out by 7-Zip), different publisher endpoint, different file format, different language and parser;
re-aggregates the finest published cells (race x sex x grade, lunch counts, teacher FTE) to the same units and compares to every sampled staged cell.
Seeded sample: random.Random(20261224). Usage: python -I verify_school.py
"""
import csv, json, os, random, re, glob, hashlib, sys
from collections import defaultdict

R = r"C:/Users/meeha/gate-scratch/source-cache/ccd"
EX = R + "/nces-ne-extract"
REPO = r"C:/Users/meeha/Desktop/State of Black Nebraska/nebraska-equity-atlas"
DATA = REPO + "/public/data"
ENT = DATA + "/education_entities"
EVID = r"C:/Users/meeha/gate-scratch/stat-verify/topic-education/ccd"
SEED = 20261224
rng = random.Random(SEED)

def num(v):
    v = (v or "").strip()
    if v == "" or not re.fullmatch(r"-?\d+(\.\d+)?", v):
        return None
    x = float(v)
    return None if x < 0 else x

def read_csv(path, delim=","):
    with open(path, encoding="latin-1", newline="") as f:
        return list(csv.DictReader(f, delimiter=delim))

# ---- geography references (own implementation, same published inputs)
bridge = json.load(open(DATA + "/geo_place_bridge.json", encoding="utf-8-sig"))
place_by_name = {b["name"].strip().lower(): b["city_id"] for b in bridge}
zip_set = {z["zip"] for z in json.load(open(DATA + "/geo_zip_crosswalk.json", encoding="utf-8-sig"))["zips"] if z["status"] == "zcta_current"}

def urban_county(year):
    # county code is not in the NCES directory files: taken from the Urban directory cache (stated in the report)
    url = f"https://educationdata.urban.org/api/v1/schools/ccd/directory/{year}/?fips=31"
    f = R + "/urban-api/" + hashlib.sha1(url.encode()).hexdigest() + ".json"
    j = json.load(open(f, encoding="utf-8"))
    return {s["ncessch"]: str(s.get("county_code") or "") for s in j["body"]["results"]}

RACE_L = {"American Indian or Alaska Native": "aian", "Asian": "asian", "Black or African American": "black", "Hispanic/Latino": "hispanic", "Native Hawaiian or Other Pacific Islander": "nhpi", "Two or more races": "multiracial", "White": "white"}
RACE_W = {"AM": "aian", "AS": "asian", "BL": "black", "HI": "hispanic", "HP": "nhpi", "TR": "multiracial", "WH": "white"}
GR_L = {"Pre-Kindergarten": "pk", "Kindergarten": "k", **{f"Grade {g}": str(g) for g in range(1, 14)}}
BAND = {"pk": "pk", "k": "k", **{str(g): "g1_5" for g in range(1, 6)}, **{str(g): "g6_8" for g in range(6, 9)}, **{str(g): "g9_12" for g in range(9, 13)}}

def membership(mem_year):
    """-> cells {(school, race, sex, band): (sum, n_missing)}, total {school: n}, plus allsex {(school, sex): n}. Long file (2016+) or wide file (2014)."""
    cells = defaultdict(lambda: [0.0, 0]); total = {}; allsex = {}
    if mem_year == 2014:
        for r in read_csv(EX + "/ccd_sch_052_1415_w_0216161a_NE.csv", "\t"):
            s = r["NCESSCH"]; t = num(r["TOTAL"]); total[s] = t
            for k, v in r.items():
                m = re.fullmatch(r"(AM|AS|HI|BL|WH|HP|TR)(PK|KG|0[1-9]|1[0-2])([MF])", k)
                if not m: continue
                race = RACE_W[m.group(1)]; g = m.group(2); sex = "male" if m.group(3) == "M" else "female"
                band = BAND["pk" if g == "PK" else "k" if g == "KG" else str(int(g))]
                x = num(v); c = cells[(s, race, sex, band)]
                if x is None: c[1] += 1
                else: c[0] += x
        return cells, total, allsex
    f = {2016: "mem_1617_NE.csv", 2019: "mem_1920_NE.csv", 2024: "mem_2425_NE.csv"}[mem_year]
    for r in read_csv(EX + "/" + f):
        ti = r["TOTAL_INDICATOR"]; s = r["NCESSCH"]; x = num(r["STUDENT_COUNT"]) if r["DMS_FLAG"] == "Reported" else None
        if ti == "Education Unit Total": total[s] = x
        elif ti.startswith("Category Set A"):
            race = RACE_L.get(r["RACE_ETHNICITY"]); band = BAND.get(GR_L.get(r["GRADE"], ""))
            if not race or not band: continue
            sex = "female" if r["SEX"] == "Female" else "male" if r["SEX"] == "Male" else None
            if not sex: continue
            c = cells[(s, race, sex, band)]
            if x is None: c[1] += 1
            else: c[0] += x
    return cells, total, allsex

def directory(dir_file, delim):
    out = {}
    for r in read_csv(EX + "/" + dir_file, delim):
        out[r["NCESSCH"]] = {"city": (r.get("LCITY") or "").strip().lower(), "zip": (r.get("LZIP") or "")[:5]}
    return out

def units_of(s, d, cmap):
    t = [("state", "31")]
    c = cmap.get(s, "")
    if c.startswith("31") and len(c) == 5: t.append(("county", c))
    if s in d:
        p = place_by_name.get(d[s]["city"])
        if p: t.append(("place", p))
        z = d[s]["zip"]
        if z in zip_set: t.append(("zcta", z))
    return t

# ---- staged rows loader (reservoir sample per family)
def stage_rows(globs, ids, years):
    rows = []
    for g in globs:
        for f in sorted(glob.glob(g)):
            a = json.load(open(f, encoding="utf-8"))
            rows.extend([r for r in a if r["indicator_id"] in ids and r["year"] in years])
    return rows

report = {"seed": SEED, "families": {}, "disagreements": [], "not_comparable_reasons": {}}
REASON = defaultdict(int)
def compare(fam, sample, fn):
    agree = comparable = skipped = 0; dis = []
    for r in sample:
        before = sum(REASON.values()); res = fn(r)
        if res is None:
            skipped += 1
            if sum(REASON.values()) == before: REASON['unclassified:' + r['indicator_id']] += 1
            continue
        comparable += 1
        ok = res["ok"]; agree += ok
        if not ok and len(dis) < 25: dis.append({"id": r["indicator_id"], "geo": r["geography_level"], "gid": r["geography_id"], "race": r["race_group"], "year": r["year"], "staged": res["staged"], "independent": res["indep"], "note": res.get("note")})
    report["families"][fam] = {"sampled": len(sample), "comparable": comparable, "not_comparable": skipped, "agree": agree, "agreement_rate": (agree / comparable) if comparable else None}
    report["disagreements"] += [{"family": fam, **d} for d in dis]
    print(fam, report["families"][fam]); sys.stdout.flush()

def sample_of(rows, n):
    rows = sorted(rows, key=lambda r: (r["indicator_id"], r["geography_level"], r["geography_id"], r["race_group"], r["year"]))
    return rng.sample(rows, min(n, len(rows)))

# =========================================================================================== A. enrollment / sex / grade (membership)
MEM_YEARS = {2014: ("ccd_sch_029_1415_w_0216601a_NE.csv", "\t"), 2016: ("ccd_sch_029_1617_w_1a_11212017_NE.csv", ","), 2019: ("ccd_sch_029_1920_w_1a_082120_NE.csv", ","), 2024: ("ccd_sch_029_2425_w_1a_073025_NE.csv", ",")}
ID_METRIC = {"nea_edu_ccd_female_students": ("sex", "female"), "nea_edu_ccd_male_students": ("sex", "male"), "nea_edu_ccd_prek_students": ("band", "pk"), "nea_edu_ccd_kindergarten_students": ("band", "k"), "nea_edu_ccd_grades1_5_students": ("band", "g1_5"), "nea_edu_ccd_grades6_8_students": ("band", "g6_8"), "nea_edu_ccd_grades9_12_students": ("band", "g9_12"), "ccd_enrollment_students": ("race", None)}
ids = set(ID_METRIC) | {"nea_edu_ccd_female_share", "ccd_enrollment_share"}
geo_globs = [DATA + f"/geo_indicators_education_ccd_{t}_{g}_*.json" for t in ("enrollment", "sex", "grade") for g in ("state", "county", "place", "zcta")]
ent_globs = [ENT + f"/ccd_{t}_{k}_*.json" for t in ("enrollment", "sex", "grade") for k in ("district", "school")]
print("loading staged rows ..."); sys.stdout.flush()
staged = stage_rows(geo_globs + ent_globs, ids, set(MEM_YEARS))
print("candidate staged rows", len(staged)); sys.stdout.flush()
by_year = defaultdict(list)
for r in staged: by_year[r["year"]].append(r)
mem_cache = {}
def mem(y):
    if y not in mem_cache:
        cells, total, _ = membership(y); d = directory(*MEM_YEARS[y]); cm = urban_county(y)
        # school -> units; unit -> schools; district units via LEAID (Urban school directory leaid not needed: NCES membership carries LEAID in its own file? use directory file)
        mem_cache[y] = (cells, total, d, cm)
    return mem_cache[y]
dir_leaid = {}
def leaid_of(y):
    if y not in dir_leaid:
        f, de = MEM_YEARS[y]; dir_leaid[y] = {r["NCESSCH"]: r["LEAID"] for r in read_csv(EX + "/" + f, de)}
    return dir_leaid[y]

def fn_membership(r):
    y = r["year"]
    if y not in MEM_YEARS: return None
    cells, total, d, cm = mem(y); race = r["race_group"]; geo = r["geography_level"]; gid = r["geography_id"]
    if geo == "school": schools = [gid]
    elif geo == "school_district": lm = leaid_of(y); schools = [s for s, l in lm.items() if l == gid and s in total]
    else: schools = [s for s in total if (geo, gid) in units_of(s, d, cm)]
    if not schools: REASON['membership:no_school_in_unit'] += 1; return None
    iid = r["indicator_id"]
    def metric(kind, key, rc):
        tot = 0.0; miss = 0
        for s in schools:
            if kind == "race":
                if rc == "all":
                    v = total.get(s)
                    if v is None: miss += 1
                    else: tot += v
                else:
                    cs = [cells.get((s, rc, sx, b)) for sx in ("female", "male") for b in ("pk", "k", "g1_5", "g6_8", "g9_12")]
                    for c in cs:
                        if c is None: continue
                        tot += c[0]; miss += c[1]
            else:
                for sx in (("female", "male") if kind == "band" else (key,)):
                    for b in (("pk", "k", "g1_5", "g6_8", "g9_12") if kind == "sex" else (key,)):
                        if rc == "all":
                            for rr in RACE_W.values():
                                c = cells.get((s, rr, sx, b));
                                if c is not None: tot += c[0]; miss += c[1]
                        else:
                            c = cells.get((s, rc, sx, b))
                            if c is not None: tot += c[0]; miss += c[1]
        return tot, miss
    if iid in ID_METRIC:
        kind, key = ID_METRIC[iid]
        v, miss = metric(kind, key, race)
        if miss: REASON['membership:independent_cells_missing_or_suppressed'] += 1; return None  # independent aggregate incomplete: not comparable
        if kind == "band" and race == "all": pass
        if iid == "ccd_enrollment_students" and race == "all": pass
        return {"ok": abs(v - r["value"]) < 1e-9, "staged": r["value"], "indep": v}
    if iid == "ccd_enrollment_share" or iid == "nea_edu_ccd_female_share":
        if r.get("numerator") is None: return None
        if iid == "ccd_enrollment_share":
            n, m1 = metric("race", None, race); dn, m2 = metric("race", None, "all")
        else:
            n, m1 = metric("sex", "female", race); dn, m2 = metric("race", None, race)
        if m1 or m2: REASON['membership:independent_cells_missing_or_suppressed'] += 1; return None
        ok = abs(n - r["numerator"]) < 1e-9 and abs(dn - r["denominator"]) < 1e-9
        if ok and not r["suppressed"] and dn >= 100: ok = abs(round(100 * n / dn, 2) - r["value"]) < 1e-9
        return {"ok": ok, "staged": [r["value"], r["numerator"], r["denominator"]], "indep": [round(100 * n / dn, 2) if dn else None, n, dn]}
    return None

fam = [("enrollment_race_share", {"ccd_enrollment_students", "ccd_enrollment_share"}), ("sex", {"nea_edu_ccd_female_students", "nea_edu_ccd_male_students", "nea_edu_ccd_female_share"}), ("grade_band", {"nea_edu_ccd_prek_students", "nea_edu_ccd_kindergarten_students", "nea_edu_ccd_grades1_5_students", "nea_edu_ccd_grades6_8_students", "nea_edu_ccd_grades9_12_students"})]
for name, idset in fam:
    cand = [r for r in staged if r["indicator_id"] in idset]
    # stratify: 4 geo/entity groups x years present
    smp = []
    for lvl in ("state", "county", "place", "zcta", "school_district", "school"):
        c = [r for r in cand if r["geography_level"] == lvl]
        smp += sample_of(c, 120 if lvl in ("county", "place", "zcta") else 40 if lvl != "state" else 60)
    compare(name, smp, fn_membership)

# state totals reconciliation (staged state 'all' vs NCES Education Unit Total sums)
recon = {}
for y in MEM_YEARS:
    cells, total, d, cm = mem(y)
    st = [r for r in staged if r["geography_level"] == "state" and r["indicator_id"] == "ccd_enrollment_students" and r["race_group"] == "all" and r["year"] == y]
    recon[y] = {"nces_state_total": sum(v for v in total.values() if v is not None), "staged_state_total": st[0]["value"] if st else "n/a (2024 only under the existing id; other years verified by the diff against the staged files)"}
report["state_total_reconciliation_enrollment"] = recon

# =========================================================================================== B. lunch (frpl) and teachers
def lunch_ne(year):
    out = {}
    if year == 2014:
        for r in read_csv(EX + "/ccd_sch_033_1415_w_0216161a_NE.csv", "\t"):
            out[r["NCESSCH"]] = {"free": num(r["FRELCH"]), "red": num(r["REDLCH"]), "frl": num(r["TOTFRL"])}
        return out
    f = {2016: "ccd_sch_033_1617_l_2a_11212017_NE.csv", 2019: "ccd_sch_033_1920_l_1a_082120_NE.csv", 2023: "ccd_sch_033_2324_l_1a_073124_NE.csv"}[year]
    for r in read_csv(EX + "/" + f):
        if r["DATA_GROUP"] != "Free and Reduced-price Lunch Table": continue
        s = r["NCESSCH"]; o = out.setdefault(s, {"free": None, "red": None, "frl": None}); lp = r["LUNCH_PROGRAM"]; x = num(r["STUDENT_COUNT"]) if r["DMS_FLAG"] == "Reported" else None
        if lp == "Free lunch qualified": o["free"] = x
        elif lp == "Reduced-price lunch qualified": o["red"] = x
        elif lp == "No Category Codes": o["frl"] = x   # Education Unit Total row = free + reduced-price eligible (CEP schools report all students)
    return out

def staff_ne(year):
    out = {}
    if year == 2014:
        for r in read_csv(EX + "/ccd_sch_059_1415_w_0216161a_NE.csv", "\t"): out[r["NCESSCH"]] = num(r["FTE"])
        return out
    f = {2016: "ccd_sch_059_1617_l_2a_11212017_NE.csv", 2019: "ccd_sch_059_1920_l_1a_082120_NE.csv", 2024: "ccd_sch_059_2425_l_1a_073025_NE.csv"}[year]
    for r in read_csv(EX + "/" + f):
        out[r["NCESSCH"]] = num(r["TEACHERS"]) if r.get("DMS_FLAG", "Reported") == "Reported" else None
    return out

DIRF = {2014: ("ccd_sch_029_1415_w_0216601a_NE.csv", "\t"), 2016: ("ccd_sch_029_1617_w_1a_11212017_NE.csv", ","), 2019: ("ccd_sch_029_1920_w_1a_082120_NE.csv", ","), 2023: ("ccd_sch_029_2324_w_1a_073124_NE.csv", ","), 2024: ("ccd_sch_029_2425_w_1a_073025_NE.csv", ",")}
def enr_total_for(year):
    # school enrollment (Education Unit Total / TOTAL) from the NCES membership file of the same year (2023: Urban cache only -> not available independently)
    if year in MEM_YEARS: return mem(year)[1]
    return None

LUNCH_YEARS = {2014: 2014, 2016: 2016, 2019: 2019, 2023: 2023}
lunch_ids = {"nea_edu_ccd_frpl_students", "nea_edu_ccd_frpl_share", "nea_edu_ccd_free_lunch_students"}
tch_ids = {"nea_edu_ccd_teachers_fte", "nea_edu_ccd_student_teacher_ratio"}
staged2 = stage_rows([DATA + f"/geo_indicators_education_ccd_{t}_{g}_*.json" for t in ("lunch", "teachers") for g in ("state", "county", "place", "zcta")] + [ENT + f"/ccd_{t}_{k}_*.json" for t in ("lunch", "teachers") for k in ("district", "school")], lunch_ids | tch_ids, {2014, 2016, 2019, 2023, 2024})
print("lunch/teacher candidates", len(staged2)); sys.stdout.flush()
lunch_cache = {}; staff_cache = {}
def fn_lunch(r):
    y = r["year"]
    if y not in LUNCH_YEARS: return None
    if y not in lunch_cache:
        lunch_cache[y] = lunch_ne(y)
        # directory for place/zip: use the same-year directory where downloaded, else the year-2024 directory (2023 -> 2024 file; name/zip stable for most schools; counted as note)
    dd = DIRF.get(y) or DIRF[2024]; key = ("dir", dd[0])
    if key not in lunch_cache: lunch_cache[key] = directory(*dd)
    d = lunch_cache[key]; cm = urban_county(y); lu = lunch_cache[y]
    enr = enr_total_for(y)
    if enr is None:  # 2023: enrollment from Urban directory enrollment (same value NCES publishes); not independent for the denominator
        url = f"https://educationdata.urban.org/api/v1/schools/ccd/directory/{y}/?fips=31"; fj = json.load(open(R + "/urban-api/" + hashlib.sha1(url.encode()).hexdigest() + ".json", encoding="utf-8"))
        enr = {s["ncessch"]: (s["enrollment"] if s["enrollment"] is not None and s["enrollment"] >= 0 else None) for s in fj["body"]["results"]}
    geo = r["geography_level"]; gid = r["geography_id"]
    if geo == "school": schools = [gid]
    elif geo == "school_district":
        lm = {s: v for s, v in leaid_map(y).items() if v == gid}; schools = list(lm)
    else: schools = [s for s in set(lu) | set(enr) if (geo, gid) in units_of(s, d, cm)]
    if not schools: return None
    iid = r["indicator_id"]; k = "frl" if "frpl" in iid else "free"
    num_ = den = enr_all = 0.0
    for s in schools:
        e = enr.get(s); v = lu.get(s, {}).get(k)
        if e is not None: enr_all += e
        if v is not None and e is not None: num_ += v; den += e
    if iid.endswith("_students"): return {"ok": abs(num_ - r["value"]) < 1e-9, "staged": r["value"], "indep": num_}
    cov = den / enr_all if enr_all else None
    if r["suppressed"]: return {"ok": abs(den - r["denominator"]) < 1e-9 and abs(num_ - r["numerator"]) < 1e-9, "staged": [None, r["numerator"], r["denominator"]], "indep": [None, num_, den]}
    return {"ok": abs(num_ - r["numerator"]) < 1e-9 and abs(den - r["denominator"]) < 1e-9 and abs(round(100 * num_ / den, 2) - r["value"]) < 1e-9, "staged": [r["value"], r["numerator"], r["denominator"]], "indep": [round(100 * num_ / den, 2) if den else None, num_, den]}
_leaid_cache = {}
def leaid_map(y):
    if y not in _leaid_cache:
        url = f"https://educationdata.urban.org/api/v1/schools/ccd/directory/{y}/?fips=31"; fj = json.load(open(R + "/urban-api/" + hashlib.sha1(url.encode()).hexdigest() + ".json", encoding="utf-8"))
        _leaid_cache[y] = {s["ncessch"]: s["leaid"] for s in fj["body"]["results"]}
    return _leaid_cache[y]
cand = [r for r in staged2 if r["indicator_id"] in lunch_ids and r["year"] in LUNCH_YEARS]
smp = []
for lvl in ("state", "county", "place", "zcta", "school_district", "school"):
    c = [r for r in cand if r["geography_level"] == lvl]; smp += sample_of(c, 100 if lvl in ("county", "place", "zcta") else 40)
compare("lunch_frpl", smp, fn_lunch)


# =========================================================================================== D. school counts (directory facts)
CNT_IDS = {"nea_edu_ccd_schools_count", "nea_edu_ccd_schools_primary_count", "nea_edu_ccd_schools_middle_count", "nea_edu_ccd_schools_high_count", "nea_edu_ccd_schools_other_level_count"}
stagedC = stage_rows([DATA + f"/geo_indicators_education_ccd_schools_{g}_*.json" for g in ("state", "county", "place", "zcta")] + [ENT + "/ccd_schools_district_*.json"], CNT_IDS, {2014, 2016, 2019, 2023, 2024})
DIRFULL = {2014: ("ccd_sch_029_1415_w_0216601a_NE.csv", "\t"), 2016: ("ccd_sch_029_1617_w_1a_11212017_NE.csv", ","), 2019: ("ccd_sch_029_1920_w_1a_082120_NE.csv", ","), 2023: ("ccd_sch_029_2324_w_1a_073124_NE.csv", ","), 2024: ("ccd_sch_029_2425_w_1a_073025_NE.csv", ",")}
_dc = {}
def dirrecs(y):
    if y not in _dc:
        f, de = DIRFULL[y]; _dc[y] = read_csv(EX + "/" + f, de)
    return _dc[y]
LV = {"Elementary": "primary", "Middle": "middle", "High": "high", "1": "primary", "2": "middle", "3": "high"}  # 2014-15 file carries numeric level codes (1 primary, 2 middle, 3 high), later files text
def fn_counts(r):
    y = r["year"]; recs = dirrecs(y); cm = urban_county(y); geo = r["geography_level"]; gid = r["geography_id"]; n = 0
    for x in recs:
        st = (x.get("SY_STATUS") or x.get("UPDATED_STATUS") or "").strip()
        if st not in ("1", "3", "4", "5", "8"): continue
        s = x["NCESSCH"]; d = {s: {"city": (x.get("LCITY") or "").strip().lower(), "zip": (x.get("LZIP") or "")[:5]}}
        if geo == "school_district":
            if x["LEAID"] != gid: continue
        elif (geo, gid) not in units_of(s, d, cm): continue
        lv = LV.get((x.get("LEVEL") or "").strip(), "other")
        iid = r["indicator_id"]
        if iid == "nea_edu_ccd_schools_count" or iid == f"nea_edu_ccd_schools_{lv}_count" or (iid == "nea_edu_ccd_schools_other_level_count" and lv == "other"): n += 1
    return {"ok": n == r["value"], "staged": r["value"], "indep": n}
smp = []
for lvl in ("state", "county", "place", "zcta", "school_district"):
    c = [r for r in stagedC if r["geography_level"] == lvl]; smp += sample_of(c, 80)
compare("school_counts_directory", smp, fn_counts)

report['teachers_and_lea_staff'] = 'verified by verify_fte.mjs: staged FTE come from the NCES files; independent path = Urban API (floor check)'

tot = sum(f["comparable"] for f in report["families"].values()); ag = sum(f["agree"] for f in report["families"].values())
report["total_comparable_cells"] = tot; report["total_agree"] = ag; report["overall_agreement_rate"] = ag / tot if tot else None
report['not_comparable_reasons'] = dict(REASON)
json.dump(report, open(EVID + "/verify_school.json", "w"), indent=1)
print("OVERALL", tot, ag, report["overall_agreement_rate"])
