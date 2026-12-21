#!/usr/bin/env python
"""
check-crdc-retention-raw.py -- independent recompute of nea_edu_crdc_retention_pct (state + every county) from the RAW CRDC files,
compared with the SERVED rows in public/data. Not housing-edu's code: written from the CRDC layouts and the rule the coordinator approved.

Rule (data-standard / registry definition): a Nebraska school REPORTS retention when any grade indicator SCH_RET_<g>_IND is Yes/No or any
race x sex retention cell is a valid (>= 0) count. Numerator = sum of valid retained counts over grades x {M,F} for the race; denominator =
the same school's race enrollment SCH_ENR_<race>_{M,F}; schools that do not report are left out; cells with negative (-9/-5...) enrollment
are skipped. County = NCES EDGE school geocode CNTY of that school-year (2018 -> edge_1718, 2021 -> edge_2021, 2022 -> edge_2122);
2016 has no cached EDGE file, so 2016 is checked at the state total only.

    python scripts/data-quality/check-crdc-retention-raw.py [--json out.json]
Exit code 1 if any served value disagrees. Read-only.
"""
import csv, io, json, sys, zipfile, os
from collections import defaultdict

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
CACHE = os.path.join(ROOT, 'scripts', 'data-pull', '.cache', 'justice')
XLSX_DIR = os.environ.get('CRDC_XLSX_DIR', '')
DATA = os.path.join(ROOT, 'public', 'data')
RACES = {'HI': 'hispanic', 'AM': 'aian', 'AS': 'asian', 'HP': 'nhpi', 'BL': 'black', 'WH': 'white', 'TR': 'multiracial'}
GRADES = ['KG'] + ['G%02d' % i for i in range(1, 13)]
YEARS = {
    2016: dict(zip='crdc/2015-16-crdc-data.zip', ret='Data Files and Layouts/CRDC 2015-16 School Data.csv', enr='Data Files and Layouts/CRDC 2015-16 School Data.csv', edge=None, file='geo_indicators_education_crdc_discipline_county_2016.json'),
    2018: dict(zip='crdc/2017-18-crdc-data.zip', ret='2017-18-crdc-data-corrected-publication 2/2017-18 Public-Use Files/Data/SCH/CRDC/CSV/Retention.csv', enr='2017-18-crdc-data-corrected-publication 2/2017-18 Public-Use Files/Data/SCH/CRDC/CSV/Enrollment.csv', edge='nces/edge_1718.zip', file='geo_indicators_education_crdc_discipline_county_2018_2022.json'),
    2021: dict(zip='crdc/2020-21-crdc-data.zip', ret='CRDC/School/Retention.csv', enr='CRDC/School/Enrollment.csv', edge='nces/edge_2021.zip', file='geo_indicators_education_crdc_discipline_county_2018_2022.json'),
    # 2013-14 raw files are Excel workbooks (same column names as later years); extracted by --xlsx-dir; state total only
    2014: dict(zip=None, xlsx=('y2014_09-2_Retention.xlsx', 'y2014_03_Enrollment.xlsx'), ret=None, enr=None, edge=None, file='geo_indicators_education_crdc_discipline_county_2014.json'),
    2022: dict(zip='crdc/2021-22-crdc-data.zip', ret='SCH/Retention.csv', enr='SCH/Enrollment.csv', edge='nces/edge_2122.zip', file='geo_indicators_education_crdc_discipline_county_2018_2022.json'),
}


def num(x):
    try:
        return float(x)
    except Exception:
        return None


def xlsx_rows(path):
    import openpyxl
    wb = openpyxl.load_workbook(path, read_only=True)
    it = wb.active.iter_rows(values_only=True)
    head = [str(h) if h is not None else '' for h in next(it)]
    for r in it:
        if r and r[0] == 'NE':
            yield {head[i]: ('' if v is None else str(v)) for i, v in enumerate(r) if i < len(head)}


def rows(zp, name):
    z = zipfile.ZipFile(os.path.join(CACHE, zp))
    with z.open(name) as f:
        for r in csv.DictReader(io.TextIOWrapper(f, encoding='latin-1')):
            yield r


def combo(r):
    k = r.get('COMBOKEY', '')
    if 'E' in k.upper() or not k.strip().isdigit():  # mangled to scientific notation in 2015-16: rebuild from LEAID + SCHID
        return r['LEAID'].strip().zfill(7) + r['SCHID'].strip().zfill(5)
    return k.strip().zfill(12)


def edge_county(zp, idx=9):
    z = zipfile.ZipFile(os.path.join(CACHE, zp))
    name = [i.filename for i in z.infolist() if i.filename.upper().endswith('.TXT') and 'EDGE_GEOCODE' in i.filename.upper()][0]
    m = {}
    with z.open(name) as f:
        t = io.TextIOWrapper(f, encoding='latin-1')
        first = t.readline()
        delim = '|' if first.count('|') > first.count('\t') else '\t'
        t.seek(0)
        rd = csv.reader(t, delimiter=delim)
        head = next(rd)
        hl = [h.strip().upper() for h in head]
        if 'NCESSCH' in hl:
            ic, ik = hl.index('NCESSCH'), hl.index('CNTY') if 'CNTY' in hl else hl.index('STCOUNTY')
        else:  # header-less pipe file: NCESSCH first; county FIPS at index 9 (2020-21, 2021-22) or 8 (2017-18, no LEAID column)
            ic, ik = 0, idx
            if len(head[0]) == 12:
                m[head[0]] = head[ik]
        for r in rd:
            if len(r) > ik and r[ic].strip().isdigit():
                m[r[ic].strip().zfill(12)] = r[ik].strip().zfill(5)
    return m


def served(file):
    j = json.load(open(os.path.join(DATA, file), encoding='utf-8-sig'))
    rows_ = j if isinstance(j, list) else (j.get('data') or j.get('rows') or j)
    out = {}
    for r in rows_:
        if r.get('indicator_id') != 'nea_edu_crdc_retention_pct':
            continue
        out[(r['geography_level'], r['geography_id'], r['race_group'], int(r['year']))] = r
    return out


def compute(y, cfg):
    ret = {}
    xl = cfg.get('xlsx')
    src_ret = xlsx_rows(os.path.join(XLSX_DIR, xl[0])) if xl else rows(cfg['zip'], cfg['ret'])
    for r in src_ret:
        if r['LEA_STATE'] != 'NE':
            continue
        ind = [r.get('SCH_RET_%s_IND' % g, '') for g in GRADES]
        yn = any(i in ('Yes', 'No') for i in ind)
        cnt, anyv = {}, False
        for rc in RACES:
            tot, valid = 0.0, False
            for g in GRADES:
                for s in 'MF':
                    v = num(r.get('SCH_RET_%s_%s_%s' % (g, rc, s), ''))
                    if v is not None and v >= 0:
                        tot += v
                        valid = True
            cnt[rc] = tot
            anyv = anyv or valid
        ret[combo(r)] = (yn or anyv, cnt, r['LEA_STATE'])
    enr = {}
    src_enr = xlsx_rows(os.path.join(XLSX_DIR, xl[1])) if xl else rows(cfg['zip'], cfg['enr'])
    for r in src_enr:
        if r['LEA_STATE'] != 'NE':
            continue
        e = {}
        for rc in RACES:
            a, b = num(r.get('SCH_ENR_%s_M' % rc, '')), num(r.get('SCH_ENR_%s_F' % rc, ''))
            e[rc] = (a + b) if (a is not None and a >= 0 and b is not None and b >= 0) else None
        enr[combo(r)] = e
    return ret, enr


def compute_single(y, cfg):  # 2015-16: retention + enrollment in one wide file
    ret, enr = {}, {}
    for r in rows(cfg['zip'], cfg['ret']):
        if r['LEA_STATE'] != 'NE':
            continue
        ind = [r.get('SCH_RET_%s_IND' % g, '') for g in GRADES]
        yn = any(i in ('Yes', 'No') for i in ind)
        cnt, anyv, e = {}, False, {}
        for rc in RACES:
            tot, valid = 0.0, False
            for g in GRADES:
                for s in 'MF':
                    v = num(r.get('SCH_RET_%s_%s_%s' % (g, rc, s), ''))
                    if v is not None and v >= 0:
                        tot += v
                        valid = True
            cnt[rc] = tot
            anyv = anyv or valid
            a, b = num(r.get('SCH_ENR_%s_M' % rc, '')), num(r.get('SCH_ENR_%s_F' % rc, ''))
            e[rc] = (a + b) if (a is not None and a >= 0 and b is not None and b >= 0) else None
        k = combo(r)
        ret[k] = (yn or anyv, cnt, 'NE')
        enr[k] = e
    return ret, enr


def aggregate(ret, enr, county_of):
    agg = defaultdict(lambda: [0.0, 0.0])  # (geo, race) -> [num, den]
    for k, (reported, cnt, _) in ret.items():
        e = enr.get(k)
        if not e or not reported:
            continue
        cty = county_of.get(k) if county_of is not None else None
        for rc in RACES:
            if e[rc] is None:
                continue
            for geo in ['31'] + ([cty] if cty else []):
                for race in (RACES[rc], 'all'):
                    agg[(geo, race)][0] += cnt[rc]
                    agg[(geo, race)][1] += e[rc]
    return agg


def main():
    results, bad = {}, 0
    only = [int(a.split('=')[1]) for a in sys.argv if a.startswith('--year=')]
    for y, cfg in YEARS.items():
        if only and y not in only:
            continue
        ret, enr = compute_single(y, cfg) if (cfg['ret'] is not None and cfg['ret'] == cfg['enr']) else compute(y, cfg)
        cmap = edge_county(cfg['edge'], 8 if y == 2018 else 9) if cfg['edge'] else None
        agg = aggregate(ret, enr, cmap)
        srv = served(cfg['file'])
        stat = dict(state_checked=0, state_match=0, county_checked=0, county_match=0, county_mismatch=[], state_mismatch=[], served_only=0, raw_only=0)
        for (geo, race), (n, d) in agg.items():
            lvl = 'state' if geo == '31' else 'county'
            s = srv.get((lvl, geo if geo == '31' else geo, race, y))
            if s is None:
                if d >= 100:
                    stat['raw_only'] += 1
                continue
            if s.get('denominator') is None and s.get('numerator') is None:
                continue
            ok = (s.get('numerator') == n) and (s.get('denominator') == d)
            k = 'state' if lvl == 'state' else 'county'
            stat[k + '_checked'] += 1
            if ok:
                stat[k + '_match'] += 1
            elif len(stat[k + '_mismatch']) < 6:
                stat[k + '_mismatch'].append(dict(geo=geo, race=race, raw=[n, d], served=[s.get('numerator'), s.get('denominator')]))
        results[y] = stat
        bad += (stat['state_checked'] - stat['state_match']) + (stat['county_checked'] - stat['county_match'])
        print(y, json.dumps({k: v for k, v in stat.items() if not isinstance(v, list)}), json.dumps(stat['state_mismatch'][:3]), json.dumps(stat['county_mismatch'][:3]))
    if '--json' in sys.argv:
        json.dump(results, open(sys.argv[sys.argv.index('--json') + 1], 'w'), indent=1)
    sys.exit(1 if bad else 0)


main()
