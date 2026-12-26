#!/usr/bin/env python
"""Independent verification of staged census-family ACS education rows (seed 20261224).

Different code path from build.mjs on purpose:
  * language/parser: Python (urllib + json), not Node;
  * endpoint shape: explicit variable list for ONE geography (get=NAME,V1E,V1M,... &for=county:001&in=state:31),
    not group(<table>) for every geography;
  * variable selection: derived here from the variable LABELS (regex rules written independently of catalog.mjs), not from the catalog's variable numbers;
  * arithmetic + reliability policy re-implemented (ACS Handbook ch. 8 formulas; CV > 40% / denominator < 100 suppression).
Usage: python -I verify_acs.py <ndjson bucket dir> <out json> [n_cells]
The Census key is read in-process from .env.local and never printed or written (cache file names are sha1 of the key-free URL).
"""
import json, os, re, sys, time, math, random, hashlib, urllib.request, urllib.error, glob

REPO = r"C:\Users\meeha\Desktop\State of Black Nebraska\nebraska-equity-atlas"
CACHE = r"C:\Users\meeha\gate-scratch\stat-verify\topic-education\census\verify_cache"
os.makedirs(CACHE, exist_ok=True)
SEED = 20261224

def load_key():
    for line in open(os.path.join(REPO, ".env.local"), encoding="utf8"):
        if line.startswith("CENSUS_API_KEY="):
            return line.split("=", 1)[1].strip().strip("\"'")
    raise SystemExit("CENSUS_API_KEY missing")
KEY = load_key()
_last = [0.0]
def get(url):
    h = hashlib.sha1(url.encode()).hexdigest()
    cf = os.path.join(CACHE, h + ".json")
    if os.path.exists(cf):
        return json.load(open(cf, encoding="utf8"))
    for attempt in range(6):
        w = 0.52 - (time.time() - _last[0])
        if w > 0: time.sleep(w)
        _last[0] = time.time()
        try:
            with urllib.request.urlopen(url + ("&" if "?" in url else "?") + "key=" + KEY, timeout=60) as r:
                body = json.loads(r.read().decode())
            tmp = cf + ".tmp"; json.dump(body, open(tmp, "w", encoding="utf8")); os.replace(tmp, cf)
            return body
        except urllib.error.HTTPError as e:
            if e.code in (204, 400, 404):
                tmp = cf + ".tmp"; json.dump(None, open(tmp, "w", encoding="utf8")); os.replace(tmp, cf); return None
            time.sleep(2 ** attempt)
        except Exception:
            time.sleep(2 ** attempt)
    raise RuntimeError("request failed")

API = "https://api.census.gov/data"
_lab = {}
def labels(survey, year, group):
    k = (survey, year, group)
    if k not in _lab:
        j = get(f"{API}/{year}/acs/{survey}/groups/{group}.json")
        out = {}
        if j:
            for name, v in j["variables"].items():
                m = re.fullmatch(r"[BC]\d{5}[A-I]?_(\d{3})E", name)
                if m:
                    lab = re.sub(r"^Estimate!!", "", v["label"]).replace(":", "").lower()
                    out[int(m.group(1))] = lab
        _lab[k] = out
    return _lab[k]

def pick(lab, preds):
    """union of variables whose normalized label matches ALL regexes of ANY predicate list"""
    out = set()
    for pl in preds:
        for n, l in lab.items():
            if all(re.search(rx, l) for rx in pl):
                out.add(n)
    return sorted(out)

# ---- independent rules: id -> dict(num=preds, den=preds, minus=preds, kind) ; labels are lower-cased, ':' stripped, path joined by '!!'
T = r"^total$"
def M(*x): return [list(x)]
sexed = lambda *x: [[r"^total!!male!!", *x], [r"^total!!female!!", *x]]
RULES = {
 # C15002 (race tables) ; 'male'/'female' totals
 "nea_edu_acs_c15002_hs_diploma_only_rate": dict(num=sexed(r"high school graduate"), den=M(T)),
 "nea_edu_acs_c15002_some_college_or_associates_rate": dict(num=sexed(r"some college"), den=M(T)),
 "nea_edu_acs_c15002_male_bachelors_or_higher_rate": dict(num=M(r"^total!!male!!bachelor"), den=M(r"^total!!male$")),
 "nea_edu_acs_c15002_female_bachelors_or_higher_rate": dict(num=M(r"^total!!female!!bachelor"), den=M(r"^total!!female$")),
 "nea_edu_acs_c15002_male_less_than_hs_rate": dict(num=M(r"^total!!male!!less than high school"), den=M(r"^total!!male$")),
 "nea_edu_acs_c15002_female_less_than_hs_rate": dict(num=M(r"^total!!female!!less than high school"), den=M(r"^total!!female$")),
 "nea_edu_acs_c15010_sci_eng_related_major_rate": dict(num=M(r"science and engineering related"), den=M(T)),
 "nea_edu_acs_c15010_arts_humanities_major_rate": dict(num=M(r"arts, humanities"), den=M(T)),
 # B14007 / C14007
 "nea_edu_acs_b14007_grades_1_8_students": dict(kind="count", num=[[r"enrolled in grade 1 to grade 8$"], [r"enrolled in grade [1-8]$"]]),
 "nea_edu_acs_b14007_grades_9_12_students": dict(kind="count", num=[[r"enrolled in grade 9 to grade 12$"], [r"enrolled in grade (9|10|11|12)$"]]),
 "nea_edu_acs_b14007_preschool_kindergarten_students": dict(kind="count", num=[[r"nursery school, preschool, kindergarten$"], [r"nursery school, preschool$"], [r"enrolled in kindergarten$"]]),
 "nea_edu_acs_b14007_college_share_of_enrolled_rate": dict(num=[[r"college or graduate school$"], [r"college, undergraduate years$"], [r"graduate or professional school$"]], den=M(r"^total!!enrolled in school$")),
 "acs5_b14007_enrolled_rate": dict(num=M(r"^total!!enrolled in school$"), den=M(T)),
 "acs5_b14007_enrolled_students": dict(kind="count", num=M(r"^total!!enrolled in school$")),
 "acs5_b14007_college_students": dict(kind="count", num=[[r"college or graduate school$"], [r"college, undergraduate years$"], [r"graduate or professional school$"]]),
 # B15002 backfill + new
 "acs5_b15003_associates_rate": dict(num=M(r"associate"), den=M(T)),
 "acs5_b15003_graduate_degree_rate": dict(num=[[r"master"], [r"professional school"], [r"doctorate"]], den=M(T)),
 "nea_edu_acs_b15002_less_than_9th_grade_rate": dict(num=[[r"no schooling"], [r"nursery to 4th"], [r"5th and 6th"], [r"7th and 8th"]], den=M(T)),
 "nea_edu_acs_b15002_some_college_no_degree_rate": dict(num=M(r"some college"), den=M(T)),
 "nea_edu_acs_b15002_bachelors_only_rate": dict(num=M(r"bachelor"), den=M(T)),
 "nea_edu_acs_b15002_professional_or_doctorate_rate": dict(num=[[r"professional school"], [r"doctorate"]], den=M(T)),
 # B15001
 "nea_edu_acs_b15001_age25_34_bachelors_or_higher_rate": dict(num=[[r"25 to 34 years!!bachelor"], [r"25 to 34 years!!graduate"]], den=[[r"^total!!(male|female)!!25 to 34 years$"]]),
 "nea_edu_acs_b15001_age25_34_hs_or_higher_rate": dict(num=[[r"25 to 34 years!!(high school|some college|associate|bachelor|graduate)"]], den=[[r"^total!!(male|female)!!25 to 34 years$"]]),
 "nea_edu_acs_b15001_age25_34_less_than_hs_rate": dict(num=[[r"25 to 34 years!!(less than 9th|9th to 12th)"]], den=[[r"^total!!(male|female)!!25 to 34 years$"]]),
 "nea_edu_acs_b15001_age65plus_bachelors_or_higher_rate": dict(num=[[r"65 years and over!!(bachelor|graduate)"]], den=[[r"^total!!(male|female)!!65 years and over$"]]),
 # B14002
 "nea_edu_acs_b14002_private_school_share_k12_rate": dict(num=[[r"(kindergarten|grade 1 to grade 4|grade 5 to grade 8|grade 9 to grade 12)!!private school$"]], den=[[r"(kindergarten|grade 1 to grade 4|grade 5 to grade 8|grade 9 to grade 12)!!(public|private) school$"]]),
 "nea_edu_acs_b14002_private_school_share_preschool_rate": dict(num=[[r"nursery school, preschool!!private school$"]], den=[[r"nursery school, preschool!!(public|private) school$"]]),
 "nea_edu_acs_b14002_private_school_share_college_rate": dict(num=[[r"(college undergraduate years|graduate or professional school)!!private school$"]], den=[[r"(college undergraduate years|graduate or professional school)!!(public|private) school$"]]),
 "nea_edu_acs_b14002_public_k12_students": dict(kind="count", num=[[r"(kindergarten|grade 1 to grade 4|grade 5 to grade 8|grade 9 to grade 12)!!public school$"]]),
 "nea_edu_acs_b14002_private_k12_students": dict(kind="count", num=[[r"(kindergarten|grade 1 to grade 4|grade 5 to grade 8|grade 9 to grade 12)!!private school$"]]),
 # B14003
 "nea_edu_acs_b14003_enrollment_rate_5to9": dict(num=[[r"enrolled in (public|private) school!!5 to 9 years$"]], den=[[r"(enrolled in (public|private) school|not enrolled in school)!!5 to 9 years$"]]),
 "nea_edu_acs_b14003_enrollment_rate_10to14": dict(num=[[r"enrolled in (public|private) school!!10 to 14 years$"]], den=[[r"(enrolled in (public|private) school|not enrolled in school)!!10 to 14 years$"]]),
 "nea_edu_acs_b14003_enrollment_rate_15to17": dict(num=[[r"enrolled in (public|private) school!!15 to 17 years$"]], den=[[r"(enrolled in (public|private) school|not enrolled in school)!!15 to 17 years$"]]),
 "nea_edu_acs_b14003_enrollment_rate_18to19": dict(num=[[r"enrolled in (public|private) school!!18 and 19 years$"]], den=[[r"(enrolled in (public|private) school|not enrolled in school)!!18 and 19 years$"]]),
 "nea_edu_acs_b14003_enrollment_rate_20to24": dict(num=[[r"enrolled in (public|private) school!!20 to 24 years$"]], den=[[r"(enrolled in (public|private) school|not enrolled in school)!!20 to 24 years$"]]),
 "nea_edu_acs_b14003_private_share_age5to17_rate": dict(num=[[r"enrolled in private school!!(5 to 9|10 to 14|15 to 17) years$"]], den=[[r"enrolled in (public|private) school!!(5 to 9|10 to 14|15 to 17) years$"]]),
 # B14004
 "nea_edu_acs_b14004_college_enrollment_rate_18to24": dict(num=[[r"enrolled in (public|private) college or graduate school!!18 to 24 years$"]], den=[[r"(enrolled in (public|private)|not enrolled in) college or graduate school!!18 to 24 years$"]]),
 "nea_edu_acs_b14004_college_enrollment_rate_25to34": dict(num=[[r"enrolled in (public|private) college or graduate school!!25 to 34 years$"]], den=[[r"(enrolled in (public|private)|not enrolled in) college or graduate school!!25 to 34 years$"]]),
 # B14005
 "nea_edu_acs_b14005_enrolled_rate_16to19": dict(num=[[r"^total!!(male|female)!!enrolled in school$"]], den=M(T)),
 "nea_edu_acs_b14005_not_enrolled_not_working_rate_16to19": dict(num=[[r"not enrolled in school!!.*!!(unemployed|not in labor force)$"]], den=M(T)),
 # B14006
 "nea_edu_acs_b14006_student_poverty_rate_all_levels": dict(num=[[r"below the poverty level!!enrolled in school$"]], den=[[r"(below|at or above) the poverty level!!enrolled in school$"]]),
 "nea_edu_acs_b14006_student_poverty_rate_k12": dict(num=[[r"below the poverty level!!enrolled in school!!enrolled in (kindergarten|grade 1 to grade 4|grade 5 to grade 8|grade 9 to grade 12)$"]], den=[[r"(below|at or above) the poverty level!!enrolled in school!!enrolled in (kindergarten|grade 1 to grade 4|grade 5 to grade 8|grade 9 to grade 12)$"]]),
 "nea_edu_acs_b14006_student_poverty_rate_preschool": dict(num=[[r"below the poverty level!!enrolled in school!!enrolled in nursery school, preschool$"]], den=[[r"(below|at or above) the poverty level!!enrolled in school!!enrolled in nursery school, preschool$"]]),
 "nea_edu_acs_b14006_student_poverty_rate_undergraduate": dict(num=[[r"below the poverty level!!enrolled in school!!enrolled in college undergraduate years$"]], den=[[r"(below|at or above) the poverty level!!enrolled in school!!enrolled in college undergraduate years$"]]),
 # B17003
 "nea_edu_acs_b17003_poverty_rate_less_than_hs": dict(num=[[r"below poverty level!!(male|female)!!less than high school"]], den=[[r"poverty level!!(male|female)!!less than high school"]]),
 "nea_edu_acs_b17003_poverty_rate_hs_diploma": dict(num=[[r"below poverty level!!(male|female)!!high school graduate"]], den=[[r"poverty level!!(male|female)!!high school graduate"]]),
 "nea_edu_acs_b17003_poverty_rate_some_college": dict(num=[[r"below poverty level!!(male|female)!!some college"]], den=[[r"poverty level!!(male|female)!!some college"]]),
 "nea_edu_acs_b17003_poverty_rate_bachelors_or_higher": dict(num=[[r"below poverty level!!(male|female)!!bachelor"]], den=[[r"poverty level!!(male|female)!!bachelor"]]),
 # B20004 (medians)
 "nea_edu_acs_b20004_median_earnings_less_than_hs": dict(kind="median", num=M(r"^total!!less than high school")),
 "nea_edu_acs_b20004_median_earnings_hs_diploma": dict(kind="median", num=M(r"^total!!high school graduate")),
 "nea_edu_acs_b20004_median_earnings_some_college": dict(kind="median", num=M(r"^total!!some college")),
 "nea_edu_acs_b20004_median_earnings_bachelors": dict(kind="median", num=M(r"^total!!bachelor")),
 "nea_edu_acs_b20004_median_earnings_graduate": dict(kind="median", num=M(r"^total!!graduate or professional")),
 # B23006
 "nea_edu_acs_b23006_unemployment_rate_less_than_hs": dict(num=M(r"^total!!less than high school graduate!!in labor force!!civilian!!unemployed$"), den=M(r"^total!!less than high school graduate!!in labor force!!civilian!!(employed|unemployed)$")),
 "nea_edu_acs_b23006_unemployment_rate_hs_diploma": dict(num=M(r"^total!!high school graduate.*!!in labor force!!civilian!!unemployed$"), den=M(r"^total!!high school graduate.*!!in labor force!!civilian!!(employed|unemployed)$")),
 "nea_edu_acs_b23006_unemployment_rate_some_college": dict(num=M(r"^total!!some college.*!!in labor force!!civilian!!unemployed$"), den=M(r"^total!!some college.*!!in labor force!!civilian!!(employed|unemployed)$")),
 "nea_edu_acs_b23006_unemployment_rate_bachelors_or_higher": dict(num=M(r"^total!!bachelor.*!!in labor force!!civilian!!unemployed$"), den=M(r"^total!!bachelor.*!!in labor force!!civilian!!(employed|unemployed)$")),
 "nea_edu_acs_b23006_employed_share_less_than_hs": dict(num=M(r"^total!!less than high school graduate!!in labor force!!civilian!!employed$"), den=M(r"^total!!less than high school graduate$")),
 "nea_edu_acs_b23006_employed_share_hs_diploma": dict(num=M(r"^total!!high school graduate.*!!in labor force!!civilian!!employed$"), den=M(r"^total!!high school graduate[^!]*$")),
 "nea_edu_acs_b23006_employed_share_some_college": dict(num=M(r"^total!!some college.*!!in labor force!!civilian!!employed$"), den=M(r"^total!!some college[^!]*$")),
 "nea_edu_acs_b23006_employed_share_bachelors_or_higher": dict(num=M(r"^total!!bachelor.*!!in labor force!!civilian!!employed$"), den=M(r"^total!!bachelor[^!]*$")),
 # B28006
 "nea_edu_acs_b28006_broadband_rate_less_than_hs": dict(num=M(r"^total!!less than high school.*!!with a broadband internet subscription$"), den=M(r"^total!!less than high school[^!]*$")),
 "nea_edu_acs_b28006_broadband_rate_hs_some_college": dict(num=M(r"^total!!high school graduate.*!!with a broadband internet subscription$"), den=M(r"^total!!high school graduate[^!]*$")),
 "nea_edu_acs_b28006_broadband_rate_bachelors_or_higher": dict(num=M(r"^total!!bachelor.*!!with a broadband internet subscription$"), den=M(r"^total!!bachelor[^!]*$")),
 # B06009
 "nea_edu_acs_b06009_foreign_born_bachelors_or_higher_rate": dict(num=M(r"^total!!foreign born!!(bachelor|graduate)"), den=M(r"^total!!foreign born$")),
 "nea_edu_acs_b06009_foreign_born_less_than_hs_rate": dict(num=M(r"^total!!foreign born!!less than high school"), den=M(r"^total!!foreign born$")),
 # B09001
 "nea_edu_acs_b09001_children_3_4": dict(kind="count", num=M(r"3 and 4 years$")),
 "nea_edu_acs_b09001_children_5_17": dict(kind="count", num=[[r"in households!!(5 years|6 to 8 years|9 to 11 years|12 to 14 years|15 to 17 years)$"]]),
 # ACS 1-year B15002A-I
 "nea_edu_acs1_b15002_regular_hs_diploma_rate": dict(num=[[r"regular high school diploma"]], den=M(T)),
 "nea_edu_acs1_b15002_ged_rate": dict(num=[[r"ged or alternative"]], den=M(T)),
 "nea_edu_acs1_b15002_some_college_no_degree_rate": dict(num=[[r"some college"]], den=M(T)),
 "nea_edu_acs1_b15002_associates_rate": dict(num=[[r"associate"]], den=M(T)),
 "nea_edu_acs1_b15002_bachelors_only_rate": dict(num=[[r"bachelor"]], den=M(T)),
 "nea_edu_acs1_b15002_graduate_degree_rate": dict(num=[[r"graduate"]], den=M(T)),
 # school districts
 "nea_edu_acs_sd_c15002_bachelors_or_higher_rate": dict(num=[[r"bachelor"]], den=M(T)),
 "nea_edu_acs_sd_c15002_hs_or_higher_rate": dict(num=[[r"(high school graduate|some college|bachelor)"]], den=M(T)),
 "nea_edu_acs_sd_c15002_less_than_hs_rate": dict(num=[[r"less than high school"]], den=M(T)),
 "nea_edu_acs_sd_c15002_population_25plus": dict(kind="count", num=M(T)),
 "nea_edu_acs_sd_b01001_children_5_17": dict(kind="count", num=[[r"!!(5 to 9 years|10 to 14 years|15 to 17 years)$"]]),
 "nea_edu_acs_sd_b17001_child_poverty_rate_5_17": dict(num=[[r"below poverty level!!(male|female)!!(5 years|6 to 11 years|12 to 14 years|15 years|16 and 17 years)$"]], den=[[r"poverty level!!(male|female)!!(5 years|6 to 11 years|12 to 14 years|15 years|16 and 17 years)$"]]),
 "nea_edu_acs_sd_b14007_k12_students": dict(kind="count", num=[[r"enrolled in (kindergarten|grade (1|2|3|4|5|6|7|8|9|10|11|12))$"]]),
 "nea_edu_acs_sd_b14002_private_school_share_k12_rate": None,  # same rule as the geography id; alias below
 "nea_edu_acs_sd_b09001_children_5_17": None, "nea_edu_acs_sd_b14006_student_poverty_rate_k12": None,
 "nea_edu_acs_sd_b28005_children_no_broadband_rate": dict(num=[[r"^total!!under 18 years!!(has a computer!!(with dial-up internet subscription alone|without an internet subscription)|no computer)$"]], den=M(r"^total!!under 18 years$")),
}
RULES["nea_edu_acs_sd_b14002_private_school_share_k12_rate"] = RULES["nea_edu_acs_b14002_private_school_share_k12_rate"]
RULES["nea_edu_acs_sd_b09001_children_5_17"] = RULES["nea_edu_acs_b09001_children_5_17"]
RULES["nea_edu_acs_sd_b14006_student_poverty_rate_k12"] = RULES["nea_edu_acs_b14006_student_poverty_rate_k12"]

# which table(s) hold each id family (by year / survey) -- chosen independently from the STAGED row's `source` text (tbl) which names the table
RACE_LETTERS = {"black": "B", "aian": "C", "asian": "D", "nhpi": "E", "other": "F", "multiracial": "G", "white": "H", "hispanic": "I"}

def geo_for(row):
    lvl = row["geography_level"]; g = row["geography_id"]
    if lvl == "state": return "for=state:31"
    if lvl == "county": return f"for=county:{g[2:]}&in=state:31"
    if lvl == "place": return f"for=place:{row.get('place_fips', g)[2:]}&in=state:31"
    if lvl == "tract": return f"for=tract:{g[5:]}&in=state:31&in=county:{g[2:5]}"
    if lvl == "zcta": return f"for=zip%20code%20tabulation%20area:{g}" + ("&in=state:31" if row["year"] <= 2019 else "")
    if lvl == "school_district": return f"for=school%20district%20(unified):{g[2:]}&in=state:31"
    raise ValueError(lvl)

def fetch_vars(survey, year, group, nums, geoq):
    vs = ",".join(f"{group}_{n:03d}{s}" for n in nums for s in ("E", "M"))
    j = get(f"{API}/{year}/acs/{survey}?get=NAME,{vs}&{geoq}")
    if not j or len(j) < 2: return None
    hdr, rec = j[0], j[1]
    out = {}
    for n in nums:
        e = rec[hdr.index(f"{group}_{n:03d}E")]; m = rec[hdr.index(f"{group}_{n:03d}M")]
        def f(x):
            if x is None: return None
            x = float(x)
            return None if x <= -111111111 else x
        out[n] = (f(e), f(m))
    return out

def sumvars(vals, nums):
    e = 0.0; m2 = 0.0
    for n in nums:
        v = vals.get(n)
        if v is None or v[0] is None: return None
        e += v[0]; m2 += (v[1] or 0.0) ** 2
    return e, math.sqrt(m2)

def combine(ga, gb):  # add two (e, m)
    return None if ga is None or gb is None else (ga[0] + gb[0], math.sqrt(ga[1] ** 2 + gb[1] ** 2))

def independent(row, survey_hint):
    """returns dict(value, moe, num, den, suppressed, reason) recomputed from the Census API, or None if source has no estimate"""
    rid = row["indicator_id"]; rule = RULES[rid]; year = row["year"]; kind = rule.get("kind", "rate")
    survey = "acs1" if rid.startswith("nea_edu_acs1_") else "acs5"
    src = row["source"]; m = re.search(r"(?:5-year|1-year) ([BC]\d{5})", src); table = m.group(1)
    letters = [RACE_LETTERS[row["race_group"]]] if row["race_group"] in RACE_LETTERS else (list("ABCDEFG") if "A-I" in src else [""])
    geoq = geo_for(row)
    tot = {"num": None, "den": None}
    parts_num, parts_den = [], []
    for L in letters:
        group = table + L
        lab = labels(survey, year, group)
        if not lab: return "no_labels"
        nnum = pick(lab, rule["num"]); nden = pick(lab, rule["den"]) if rule.get("den") else []
        want = sorted(set(nnum + nden))
        vals = fetch_vars(survey, year, group, want, geoq)
        if vals is None: return None
        parts_num.append(sumvars(vals, nnum)); parts_den.append(sumvars(vals, nden) if nden else None)
    if any(p is None for p in parts_num) or (rule.get("den") and any(p is None for p in parts_den)): return None
    N = parts_num[0]
    for p in parts_num[1:]: N = combine(N, p)
    if kind in ("count", "median"):
        val, moe = N; den = None; num = None
        se = moe / 1.645; cv = se / val if val > 0 else None
        reason = "high_moe" if cv is not None and cv > 0.4 else None
        return dict(value=val, moe=moe, num=None, den=None, reason=reason, cv=cv)
    D = parts_den[0]
    for p in parts_den[1:]: D = combine(D, p)
    if D[0] <= 0: return "zero_den"
    p = N[0] / D[0]
    rad = N[1] ** 2 - p ** 2 * D[1] ** 2
    moe_p = (math.sqrt(rad) if rad >= 0 else math.sqrt(N[1] ** 2 + p ** 2 * D[1] ** 2)) / D[0]
    val, moe = 100 * p, 100 * moe_p
    se = moe / 1.645; cv = se / val if val > 0 else None
    reason = None
    if D[0] < 100: reason = "low_n"
    elif val == 0 and moe > 9: reason = "high_moe"
    elif cv is not None and cv > 0.4: reason = "high_moe"
    return dict(value=val, moe=moe, num=N[0], den=D[0], reason=reason, cv=cv)

def main():
    bdir, out, ncell = sys.argv[1], sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 420
    rnd = random.Random(SEED)
    files = sorted(glob.glob(os.path.join(bdir, "*.ndjson")))
    # stratify: bucket x (suppressed or not); quota proportional to bucket weight with a floor
    index = {}
    for f in files:
        name = os.path.basename(f)
        ok, sup = [], []
        with open(f, encoding="utf8") as fh:
            for i, ln in enumerate(fh):
                (sup if '"suppressed":true' in ln else ok).append(i)
        index[name] = (ok, sup)
    weights = {n: max(1.0, math.sqrt(len(a) + len(b))) for n, (a, b) in index.items()}
    wsum = sum(weights.values())
    picks = []
    for n, (ok, sup) in index.items():
        q = max(12, round(ncell * weights[n] / wsum))
        qs = min(len(sup), max(2, q // 4)); qo = min(len(ok), q - qs)
        for i in rnd.sample(ok, qo): picks.append((n, i))
        for i in rnd.sample(sup, qs): picks.append((n, i))
    rows = []
    want = {}
    for n, i in picks: want.setdefault(n, set()).add(i)
    for n, idxs in want.items():
        with open(os.path.join(bdir, n), encoding="utf8") as fh:
            for i, ln in enumerate(fh):
                if i in idxs: rows.append((n, i, json.loads(ln)))
    rows.sort(key=lambda t: (t[0], t[1]))
    res = []; agree = 0; disagree = []; skipped = 0
    for k, (n, i, row) in enumerate(rows):
        try:
            r = independent(row, None)
        except Exception as e:
            res.append(dict(file=n, line=i, id=row["indicator_id"], err=str(e)[:200])); skipped += 1; continue
        rec = dict(file=n, id=row["indicator_id"], geo=row["geography_level"], geo_id=row["geography_id"], race=row["race_group"], year=row["year"], staged_value=row.get("value"), staged_suppressed=row["suppressed"])
        if r in (None, "no_labels", "zero_den"):
            rec.update(status="source_has_no_estimate" if r is None else r, ok=False); disagree.append(rec); res.append(rec); continue
        sv = row.get("value")
        # compare against the *unsuppressed* independent value (staged value is null when suppressed): suppression decision and moe/num/den are compared separately
        sup_ok = (r["reason"] is not None) == bool(row["suppressed"]) and (not row["suppressed"] or r["reason"] == row.get("suppression_reason"))
        tol = lambda a, b, t=0.011: a is None and b is None or (a is not None and b is not None and abs(a - b) <= t + 1e-9 * abs(b))
        val_ok = True if row["suppressed"] else tol(sv, r["value"], 0.0051 if row["unit"] != "usd" and row["unit"] != "dollars" else 0.51)
        moe_ok = tol(row.get("moe"), r["moe"], 0.0051 if row["unit"] not in ("count", "usd", "dollars") else 0.51)
        den_ok = True if r["den"] is None else (row.get("denominator") is not None and abs(row["denominator"] - r["den"]) <= 0.51)
        num_ok = True if r["num"] is None else (row.get("numerator") is not None and abs(row["numerator"] - r["num"]) <= 0.51)
        ok = sup_ok and val_ok and moe_ok and den_ok and num_ok
        rec.update(ok=ok, sup_ok=sup_ok, val_ok=val_ok, moe_ok=moe_ok, den_ok=den_ok, num_ok=num_ok, indep_value=round(r["value"], 4), indep_moe=round(r["moe"], 4), indep_den=r["den"], indep_reason=r["reason"], staged_moe=row.get("moe"), staged_den=row.get("denominator"), staged_reason=row.get("suppression_reason"))
        res.append(rec)
        if ok: agree += 1
        else: disagree.append(rec)
        if k % 50 == 0: print(k, len(rows), "agree", agree, "dis", len(disagree), flush=True)
    summary = dict(seed=SEED, cells=len(rows), compared=len(rows) - skipped, agree=agree, disagree=len(disagree), skipped=skipped, rate=round(agree / max(1, len(rows) - skipped), 4))
    json.dump(dict(summary=summary, disagreements=disagree, cells=res), open(out, "w", encoding="utf8"), indent=1)
    print(json.dumps(summary))

if __name__ == "__main__":
    main()
