"""Normalises the Nebraska rows of the NCES CCD school and LEA staff/universe files (2010-11 .. 2024-25) into one JSON of EXACT (non-truncated) FTE values.
The Urban Institute API publishes these FTE fields truncated to whole numbers (verified: urban == floor(nces) for 1082/1082 schools in 2019-20), so the staff series are built from these files.
Output: C:/Users/meeha/gate-scratch/source-cache/ccd/nces-ne-extract/nces_staff_ne.json  { school: {year: {ncessch: fte}}, lea: {year: {leaid: {teachers, aides, counselors, librarians, psychologists, staff_total}}}, files: {...} }
Usage: python -I nces_staff.py
"""
import csv, json, re, os
EX = "C:/Users/meeha/gate-scratch/source-cache/ccd/nces-ne-extract"
def num(v):
    v = (v or "").strip().strip('"')
    if not re.fullmatch(r"-?\d+(\.\d+)?", v): return None
    x = float(v); return None if x < 0 else x
def rows(f, delim):
    with open(os.path.join(EX, f), encoding="latin-1", newline="") as fh:
        return list(csv.DictReader(fh, delimiter=delim))
out = {"school": {}, "lea": {}, "files": {}}
SCH = {2010: ("sc102a_NE.csv", "\t"), 2011: ("sc111a_supp_NE.csv", "\t"), 2012: ("sc122a_NE.csv", "\t"), 2013: ("sc132a_NE.csv", "\t"), 2014: ("ccd_sch_059_1415_w_0216161a_NE.csv", "\t"), 2015: ("ccd_sch_059_1516_w_2a_011717_NE.csv", ","),
       2016: ("ccd_sch_059_1617_l_2a_11212017_NE.csv", ","), 2017: ("ccd_sch_059_1718_l_1a_083118_NE.csv", ","), 2018: ("ccd_sch_059_1819_l_1a_091019_NE.csv", ","), 2019: ("ccd_sch_059_1920_l_1a_082120_NE.csv", ","), 2020: ("ccd_sch_059_2021_l_1a_080621_NE.csv", ","),
       2021: ("ccd_sch_059_2122_l_1a_071722_NE.csv", ","), 2022: ("ccd_sch_059_2223_l_1a_083023_NE.csv", ","), 2023: ("ccd_sch_059_2324_l_1a_073124_NE.csv", ","), 2024: ("ccd_sch_059_2425_l_1a_073025_NE.csv", ",")}
for y, (f, d) in SCH.items():
    m = {}
    for r in rows(f, d):
        s = r["NCESSCH"].strip('"')
        if y <= 2015: v = num(r["FTE"])
        else:
            flag = r.get("DMS_FLAG", "Reported"); v = num(r["TEACHERS"]) if flag in ("Reported", "Derived") else None
        m[s] = v
    out["school"][y] = m; out["files"][f"school_{y}"] = {"file": f, "rows": len(m), "non_missing": sum(v is not None for v in m.values())}
LEA = {2010: ("ag102a_NE.csv", "\t", "wideU"), 2011: ("ag111a_supp_NE.csv", "\t", "wideU"), 2012: ("ag121a_supp_NE.csv", "\t", "wideU"), 2013: ("ag131a_supp_NE.csv", "\t", "wideU"), 2014: ("ccd_lea_059_1415_w_0216161a_NE.csv", "\t", "wide1415"), 2015: ("CCD_LEA_059_1516_W_1a_011717_NE.csv", ",", "wide1415"),
       2016: ("ccd_lea_059_1617_l_2a_11212017_NE.csv", ",", "long"), 2017: ("ccd_lea_059_1718_l_1a_083118_NE.csv", ",", "long"), 2018: ("ccd_lea_059_1819_l_1a_091019_NE.csv", ",", "long"), 2019: ("ccd_lea_059_1920_l_1a_082120_NE.csv", ",", "long"), 2020: ("ccd_lea_059_2021_l_1a_080621_NE.csv", ",", "long"),
       2021: ("ccd_lea_059_2122_l_1a_071722_NE.csv", ",", "long"), 2022: ("ccd_lea_059_2223_l_1a_083023_NE.csv", ",", "long"), 2023: ("ccd_lea_059_2324_l_1a_073124_NE.csv", ",", "long"), 2024: ("ccd_lea_059_2425_l_1a_073025_NE.csv", ",", "long")}
LONGMAP = {"Teachers": "teachers", "Paraprofessionals/Instructional Aides": "aides", "Guidance Counselors": "counselors", "Librarians/media specialists": "librarians", "School Psychologists": "psychologists", "No Category Codes": "staff_total"}
for y, (f, d, kind) in LEA.items():
    m = {}
    for r in rows(f, d):
        leaid = r["LEAID"].strip('"')
        if kind == "wideU": m[leaid] = {"teachers": num(r["TOTTCH"]), "aides": num(r["AIDES"]), "counselors": num(r["TOTGUI"]), "librarians": num(r["LIBSPE"])}
        elif kind == "wide1415":
            m[leaid] = {"teachers": num(r["TOTTCH"]), "aides": num(r["PARA"]), "counselors": num(r["TOTGUI"]), "librarians": num(r["LIBSPE"]), "staff_total": num(r.get("STAFF"))}
        else:
            k = LONGMAP.get(r["STAFF"]);
            if not k: continue
            flag = r.get("DMS_FLAG", "Reported"); m.setdefault(leaid, {})[k] = num(r["STAFF_COUNT"]) if flag in ("Reported", "Derived") else None
    out["lea"][y] = m; out["files"][f"lea_{y}"] = {"file": f, "rows": len(m), "teachers_non_missing": sum(1 for v in m.values() if v.get("teachers") is not None)}
json.dump(out, open(os.path.join(EX, "nces_staff_ne.json"), "w"))
for k, v in out["files"].items(): print(k, v)
