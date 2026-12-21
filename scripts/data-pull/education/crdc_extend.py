"""Extend the existing nea_edu_crdc_* discipline file (scripts/data-pull/justice/21_crdc_discipline.py) WITHOUT rebuilding it:
  - same 22 ids / labels / units / race groups / cell rules (sum over schools with a valid count AND valid enrollment; pct = count / enrollment of the same
    schools; enrollment < 100 -> low_n; share > 100 -> high_moe), only new rows in NEW files.
  - adds the 2015-16 collection (year label 2016) at state + county, and place + ZIP aggregation for 2016, 2018, 2021, 2022.
  - school geography (county, city, ZIP) comes from the NCES CCD directory cached by ccd_enrollment.mjs (Urban Institute Education Data API); counts are
    students in schools LOCATED in the unit (not residence), same meaning as the CCD enrollment files.
  - self-check: the CCD-directory county rollup is compared with the existing EDGE-based county values for 2018/2021/2022 (must agree).
Output goes to a staging folder (argv[1], default scripts/data-pull/.cache/crdc_stage), never public/data.
Usage: python scripts/data-pull/education/crdc_extend.py [stage_dir] [year,year]
"""
import sys, os, io, csv, json, zipfile, hashlib, collections, re
from pathlib import Path
csv.field_size_limit(10**8)
ROOT = Path(__file__).resolve().parents[3]
CRDC = ROOT / 'scripts' / 'data-pull' / '.cache' / 'justice' / 'crdc'
CCD_CACHE = ROOT / 'scripts' / 'data-pull' / '.cache' / 'ccd'
STAGE = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / 'scripts' / 'data-pull' / '.cache' / 'crdc_stage'
YEARS = [int(x) for x in sys.argv[2].split(',')] if len(sys.argv) > 2 else [2016, 2018, 2021, 2022]
CACHE_ROOT = ROOT / 'scripts' / 'data-pull' / '.cache'
STAGE.mkdir(parents=True, exist_ok=True)

# year label -> (zip, folder, period, CCD directory year, single_file)
VINT = {2016: ('2015-16-crdc-data.zip', 'Data Files and Layouts/', '2015-16', 2015, 'CRDC 2015-16 School Data.csv'),
        2018: ('2017-18-crdc-data.zip', '2017-18-crdc-data-corrected-publication 2/2017-18 Public-Use Files/Data/SCH/CRDC/CSV/', '2017-18', 2017, None),
        2021: ('2020-21-crdc-data.zip', 'CRDC/School/', '2020-21', 2020, None),
        2022: ('2021-22-crdc-data.zip', 'SCH/', '2021-22', 2021, None),
        # 2013-14 ships as Excel workbooks (one per measure, sheet 'Data'), same column names as later years; zip lives in this task's own cache
        2014: ('crdc_hde/2013-14-crdc-data.zip', '2013-14 CRDC/School/CRDC-collected data file for Schools/', '2013-14', 2013, 'XLSX'),
        # 2011-12 ships as one workbook per question; columns are <M|F>_<RACE>_7_<SUFFIX> (7 racial/ethnic categories), with-disability (IDEA) and without-disability in separate files
        # 2023-24 (newest published): same SCH/*.csv layout as 2021-22, adds a third sex column _X (not applicable for Nebraska: coded -9), file 'Harassment or Bullying.csv'
        2024: ('crdc_hde/2023-24-crdc-data.zip', 'SCH/', '2023-24', 2023, None),
        2012: ('crdc_hde/2011-12-crdc-data.zip', '2011-12 Public Use File/SCH/CRDC-collected data file for schools/', '2011-12', 2011, 'XLSX11')}
RACE11 = {'HIS': 'hispanic', 'AME': 'aian', 'ASI': 'asian', 'HI_PAC': 'nhpi', 'BLA': 'black', 'WHI': 'white', '2_OR_MORE': 'multiracial'}
# measure -> regexes of the 2011-12 workbooks (without-disability file, IDEA file); retention = one workbook per grade K..12
GRK = ['K'] + [str(n) for n in range(1, 13)]
M11 = {'iss': [r'35-2 - ', r'36-2 - '], 'oos_single': [r'35-3 - ', r'36-3 - '], 'oos_multiple': [r'35-4 - ', r'36-4 - '],
       'expulsion_with_services': [r'35-5 - ', r'36-5 - '], 'expulsion_without_services': [r'35-6 - ', r'36-6 - '],
       'law_enforcement_referral': [r'35-8 - ', r'36-8 - '], 'school_arrest': [r'35-9 - ', r'36-9 - '], 'corporal_punishment': [r'35-1 - ', r'36-1 - '],
       'retention': [rf'30-{g} - ' for g in GRK], 'harassment_race_reported': [r'38-2 - Students reported'], 'gifted_talented': [r'_08 - Students enrolled in Gifted']}
XMAP = {'Enrollment': '03 Enrollment.xlsx', 'Suspensions': '11-2 Suspensions (required elements).xlsx', 'Expulsions': '11-3 Expulsions.xlsx', 'Referrals and Arrests': '12 Student Referrals and Arrests.xlsx',
        'Corporal Punishment': '11-1 Corporal Punishment.xlsx', 'Retention': '09-2 Retention.xlsx', 'Harassment and Bullying': '14 Harassment and Bullying.xlsx', 'Gifted and Talented': '04-1 Gifted and Talented Enrollment.xlsx'}
RACE = {'HI': 'hispanic', 'AM': 'aian', 'AS': 'asian', 'HP': 'nhpi', 'BL': 'black', 'WH': 'white', 'TR': 'multiracial'}
GR = ['KG'] + [f'G{n:02d}' for n in range(1, 13)]
M = {'iss': ('Suspensions', ['SCH_DISCWODIS_ISS', 'SCH_DISCWDIS_ISS_IDEA'], 'Students receiving in-school suspension'),
     'oos_single': ('Suspensions', ['SCH_DISCWODIS_SINGOOS', 'SCH_DISCWDIS_SINGOOS_IDEA'], 'Students with one out-of-school suspension'),
     'oos_multiple': ('Suspensions', ['SCH_DISCWODIS_MULTOOS', 'SCH_DISCWDIS_MULTOOS_IDEA'], 'Students with multiple out-of-school suspensions'),
     'expulsion_with_services': ('Expulsions', ['SCH_DISCWODIS_EXPWE', 'SCH_DISCWDIS_EXPWE_IDEA'], 'Students expelled with educational services'),
     'expulsion_without_services': ('Expulsions', ['SCH_DISCWODIS_EXPWOE', 'SCH_DISCWDIS_EXPWOE_IDEA'], 'Students expelled without educational services'),
     'law_enforcement_referral': ('Referrals and Arrests', ['SCH_DISCWODIS_REF', 'SCH_DISCWDIS_REF_IDEA'], 'Students referred to law enforcement'),
     'school_arrest': ('Referrals and Arrests', ['SCH_DISCWODIS_ARR', 'SCH_DISCWDIS_ARR_IDEA'], 'Students arrested for a school-related incident'),
     'corporal_punishment': ('Corporal Punishment', ['SCH_DISCWODIS_CORP', 'SCH_DISCWDIS_CORP_IDEA'], 'Students receiving corporal punishment'),
     'retention': ('Retention', [f'SCH_RET_{g}' for g in GR], 'Students retained in grade'),
     'harassment_race_reported': ('Harassment and Bullying', ['SCH_HBREPORTED_RAC'], 'Students reported harassed or bullied on the basis of race, color or national origin'),
     'gifted_talented': ('Gifted and Talented', ['SCH_GTENR'], 'Students enrolled in gifted and talented programs')}
RLAB = {'all': 'All', 'white': 'White', 'black': 'Black', 'hispanic': 'Hispanic/Latino', 'asian': 'Asian', 'aian': 'American Indian/Alaska Native', 'nhpi': 'Native Hawaiian/Pacific Islander', 'multiracial': 'Multiracial'}

def ccd_dir(year):
    for suf in ('&per_page=10000', '&per_page=1500'):
        url = f'https://educationdata.urban.org/api/v1/schools/ccd/directory/{year}/?fips=31{suf}'
        f = CCD_CACHE / (hashlib.sha1(url.encode()).hexdigest() + '.json')
        if f.exists():
            return {s['ncessch']: s for s in json.loads(f.read_text(encoding='utf8'))['results']}
    raise SystemExit(f'CCD directory {year} not cached: run ccd_enrollment.mjs first')

bridge = json.loads((ROOT / 'public' / 'data' / 'geo_place_bridge.json').read_text(encoding='utf-8-sig'))
place_by_name = {b['name'].strip().lower(): b for b in bridge}
zip_set = {z['zip'] for z in json.loads((ROOT / 'public' / 'data' / 'geo_zip_crosswalk.json').read_text(encoding='utf-8-sig'))['zips'] if z['status'] == 'zcta_current'}
cw = json.loads((ROOT / 'public' / 'data' / 'geo_crosswalk.json').read_text(encoding='utf-8-sig'))
county_names = {r['geography_id']: r['name'].replace(', NE', '') for r in cw if r['geography_type'] == 'county'}
existing = json.loads((ROOT / 'public' / 'data' / 'geo_indicators_education_crdc_discipline_county_2018_2022.json').read_text(encoding='utf-8-sig'))
exist_idx = {(r['indicator_id'], r['geography_id'], r['race_group'], r['year']): r for r in existing}

def read_ne(zf, path):
    with zf.open(path) as f:
        r = csv.reader(io.TextIOWrapper(f, encoding='latin-1'))
        h = next(r); ci = h.index('LEA_STATE'); ki = h.index('COMBOKEY'); out = {}
        li = h.index('LEAID') if 'LEAID' in h else None; si = h.index('SCHID') if 'SCHID' in h else None
        for row in r:
            if len(row) > ci and row[ci] == 'NE':
                key = row[ki]
                # the 2015-16 file has COMBOKEY mangled to scientific notation ('3.1E+11'); NCESSCH = 7-digit LEAID + 5-digit SCHID
                if ('E+' in key or not key.isdigit()) and li is not None and si is not None and si < len(row): key = row[li].zfill(7) + row[si].zfill(5)
                out[key] = dict(zip(h, row))
        return out
def read_xlsx_ne(zf, path):
    import openpyxl
    with zf.open(path) as f: data = io.BytesIO(f.read())
    wb = openpyxl.load_workbook(data, read_only=True); ws = wb[wb.sheetnames[0]]; it = ws.iter_rows(values_only=True)
    h = [str(x) for x in next(it)]; ci = h.index('LEA_STATE'); li = h.index('LEAID'); si = h.index('SCHID'); out = {}; seen = False
    for row in it:
        if row[ci] == 'NE':
            seen = True
            key = str(int(float(row[li]))).zfill(7) + str(int(float(row[si]))).zfill(5)
            out[key] = {h[i]: ('' if v is None else str(v)) for i, v in enumerate(row)}
        elif seen: break   # the state block is contiguous (sorted by state): stop after it
    return out
def val(d, col):
    v = d.get(col)
    if v is None or v == '': return None
    try: x = float(v)
    except Exception: return None
    return None if x < 0 else x
FMT11 = False
# 2023-24 skip patterns: when a school's instance count (or indicator) says there were NO events, OCR codes the race cells -9 ('skipped') instead of 0, whereas 2011-12..2021-22
# report explicit zeros. For series comparability such a skipped cell counts as ZERO events (prefix -> list of (column, value that means none)); a school whose own
# indicator is -9 (not applicable) stays excluded. Only applies where the indicator columns exist (2023-24).
ZERO_RULES = {'oos_single': {'SCH_DISCWODIS_SINGOOS': [('SCH_OOSINSTANCES_WODIS', 0)], 'SCH_DISCWDIS_SINGOOS_IDEA': [('SCH_OOSINSTANCES_IDEA', 0)]},
              'oos_multiple': {'SCH_DISCWODIS_MULTOOS': [('SCH_OOSINSTANCES_WODIS', 0)], 'SCH_DISCWDIS_MULTOOS_IDEA': [('SCH_OOSINSTANCES_IDEA', 0)]},
              'law_enforcement_referral': {'SCH_DISCWODIS_REF': [('SCH_REFINSTANCES_WODIS', 0)], 'SCH_DISCWDIS_REF_IDEA': [('SCH_REFINSTANCES_IDEA', 0)]},
              'school_arrest': {'SCH_DISCWODIS_ARR': [('SCH_ARRINSTANCES_WODIS', 0), ('SCH_REFINSTANCES_WODIS', 0)], 'SCH_DISCWDIS_ARR_IDEA': [('SCH_ARRINSTANCES_IDEA', 0), ('SCH_REFINSTANCES_IDEA', 0)]},
              'corporal_punishment': {'SCH_DISCWODIS_CORP': [('SCH_CORP_IND', 'No')], 'SCH_DISCWDIS_CORP_IDEA': [('SCH_CORP_IND', 'No')]}}
def zero_prefixes(d, mk):
    out = set()
    for pfx, conds in ZERO_RULES.get(mk, {}).items():
        for col, want in conds:
            v = d.get(col)
            if v is None or v == '': continue
            if want == 'No': ok = str(v).strip() == 'No'
            else:
                x = val(d, col) if str(v).lstrip('-').replace('.', '', 1).isdigit() else None
                ok = (x is not None and x == want)
            if ok: out.add(pfx); break
    return out
def school_race_value(d, prefixes, R, skip_neg=False, zero=None):
    tot = 0.0; found = False
    for p in prefixes:
        for S in ('M', 'F', 'X'):
            col = f'{S}_{R}_7_{p}' if FMT11 else f'{p}_{R}_{S}'
            if col not in d: continue
            x = val(d, col)
            if S == 'X' and x is None: continue   # 2023-24 non-binary column: -9 = not applicable, ignored; a valid count is added
            if x is None and zero and p in zero: x = 0.0   # skipped because the school reported no such events (2023-24 skip pattern)
            if x is None:
                if skip_neg: continue
                return None
            found = True; tot += x
    return tot if found else None

def make_row(iid, ttl, unit, geo_level, gid, gname, slug, year, period, cnt, den, empty):
    r = {'indicator_id': iid, 'indicator': ttl, 'domain': 'education', 'geo_type': geo_level, 'geography_level': geo_level, 'geography_id': gid, 'race_group': slug, 'raceth_label': RLAB[slug], 'year': year, 'unit': unit, 'source': f'CRDC {period}'}
    if gname: r['geography_name'] = gname
    if empty:
        r.update(value=None, suppressed=True, suppression_reason='api_no_estimate', quality_flag='no_crdc_school_with_valid_data')
    elif unit == 'count':
        r.update(value=int(cnt), suppressed=False, denominator=int(den))
    elif den < 100:
        r.update(value=None, suppressed=True, suppression_reason='low_n' if den else 'zero_population', numerator=int(cnt), denominator=int(den))
        if den: r['raw_value_suppressed'] = round(cnt / den * 100, 2)
    else:
        v = round(cnt / den * 100, 2); r.update(value=v, suppressed=False, numerator=int(cnt), denominator=int(den))
        if v > 100: r.update(value=None, suppressed=True, suppression_reason='high_moe', raw_value_suppressed=v, quality_flag='share_gt_100_events_not_students')
    return r

# RETENTION RULE (corrected, coordinator decision 2026-12-21): from 2013-14 on a school that offered a grade and retained nobody has
# SCH_RET_<grade>_IND = 'No' and every race cell coded -9 (skipped by the form). The registered 21_crdc_discipline.py rule dropped those
# schools (denominator = schools that retained >= 1 student, biased up ~2x). Here a school with any IND in {Yes, No} counts as ZERO retained;
# schools with no IND at all (grade not offered / not applicable) stay excluded. 2011-12 reports numeric zeros, so it needs no fill.
RETFIX = True
IND_COLS = [f'SCH_RET_{g}_IND' for g in GR]
out_county = []; out_place = []; out_zcta = []; log = {}; selfcheck = {}; corr = {}
for year in YEARS:
    zname, base, period, cyear, single = VINT[year]
    x11 = (single == 'XLSX11'); xl = (single == 'XLSX') or x11; FMT11 = x11
    RACE_USE = RACE11 if x11 else RACE
    zf = zipfile.ZipFile((CACHE_ROOT if (xl or zname.startswith('crdc_hde/')) else CRDC) / zname)
    names = {os.path.basename(n): n for n in zf.namelist() if n.startswith(base) and n.endswith('.xlsx' if xl else '.csv') and zf.getinfo(n).file_size > 0}
    def x11_files(rx): return [n for b, n in sorted(names.items()) if re.search(rx, b) and '$' not in b and not b.startswith('~')]
    dirr = ccd_dir(cyear)
    if x11:
        ef = x11_files(r'_05 - Overall Enrollment'); assert len(ef) == 1, ef
        enr = read_xlsx_ne(zf, ef[0]); ENRP = ['ENROL']
    else:
        enr = (read_xlsx_ne(zf, base + XMAP['Enrollment']) if xl else read_ne(zf, base + (single or 'Enrollment.csv'))); ENRP = ['SCH_ENR']
    files = {}
    log[year] = {'schools_in_enrollment': len(enr), 'schools_in_ccd_directory': sum(1 for k in enr if k in dirr), 'measures': {}}
    def targets(sch):
        s = dirr.get(sch); t = {}
        if not s: return t
        cc = str(s.get('county_code') or '')
        if cc.startswith('31'): t['county'] = (cc, county_names.get(cc, cc))
        pb = place_by_name.get(str(s.get('city_location') or '').strip().lower())
        if pb: t['place'] = (pb['city_id'], pb['name'], pb['place_fips'])
        z = str(s.get('zip_location') or '')[:5]
        if z in zip_set: t['zcta'] = (z, None)
        return t
    for mk_, (fname, prefixes, lab) in M.items():
        csvname = (XMAP.get(fname) if not x11 else 'x11') if xl else (single or (fname + '.csv'))
        if x11:
            fl = [x11_files(rx) for rx in M11[mk_]]
            if any(len(f) != 1 for f in fl): log[year]['measures'][mk_] = f'file_missing_or_ambiguous {[len(f) for f in fl]}'; continue
            parts = [read_xlsx_ne(zf, f[0]) for f in fl]
            if mk_ == 'retention': data = {k: {c: v for pt in parts for c, v in pt.get(k, {}).items()} for k in set().union(*parts)}
            else: data = {k: {c: v for pt in parts for c, v in pt[k].items()} for k in set.intersection(*[set(pt) for pt in parts])}
            sample = next(iter(data.values())); prefixes = sorted({c[len('M_AME_7_'):] for c in sample if c.startswith('M_AME_7_')})
            if not prefixes: log[year]['measures'][mk_] = 'columns_missing_in_this_collection'; continue
            log[year]['measures'][mk_ + '_prefixes'] = prefixes
        elif (not single or xl) and csvname not in names and csvname == 'Harassment and Bullying.csv' and 'Harassment or Bullying.csv' in names: csvname = 'Harassment or Bullying.csv'
        elif (not single or xl) and csvname not in names: log[year]['measures'][mk_] = 'file_missing'; continue
        if x11: pass
        elif single and not xl:
            data = files.setdefault('single', enr)  # all measures live in the one school file
            if not any(c.startswith(prefixes[0] + '_') for c in next(iter(data.values()))): log[year]['measures'][mk_] = 'columns_missing_in_this_collection'; continue
        else:
            data = files.setdefault(fname, read_xlsx_ne(zf, base + csvname) if xl else read_ne(zf, base + csvname))
            if xl and not any(c.startswith(p0 + '_') for p0 in prefixes for c in next(iter(data.values()))): log[year]['measures'][mk_] = 'columns_missing_in_this_collection'; continue
        agg = collections.defaultdict(lambda: [0.0, 0.0, 0])   # (level, id, race) -> [count, enrollment, schools]
        meta = {}; used = 0
        for sch, d in data.items():
            e = enr.get(sch)
            if not e: continue
            tg = targets(sch)
            units = [('state', '31')] + [(lv, v[0]) for lv, v in tg.items()]
            for lv, v in tg.items(): meta[(lv, v[0])] = v
            zset = zero_prefixes(d, mk_)
            ret_zero = mk_ == 'retention' and RETFIX and not x11 and any(str(d.get(c, '')).strip() in ('Yes', 'No') for c in IND_COLS)
            for R, slug in RACE_USE.items():
                c = school_race_value(d, prefixes, R, skip_neg=(mk_ == 'retention'), zero=zset)
                if c is None and ret_zero: c = 0.0
                n = school_race_value(e, ENRP, R)
                if c is None or n is None: continue
                for u in units:
                    a = agg[(u[0], u[1], slug)]; a[0] += c; a[1] += n; a[2] += 1
                    al = agg[(u[0], u[1], 'all')]; al[0] += c; al[1] += n
            used += 1
        log[year]['measures'][mk_] = {'schools': len(data), 'with_enrollment': used}
        for sfx, unit in (('_count', 'count'), ('_pct', 'percent')):
            iid = f'nea_edu_crdc_{mk_}{sfx}'
            ttl = lab + (' - count' if unit == 'count' else ' as a share of enrolled students of the same race')
            # county + state rows only for the NEW collection (2016); place + ZIP rows for every collection; self-check county against the existing file
            if year in (2012, 2014, 2016, 2024):
                for g in list(county_names) + ['31']:
                    for slug in list(RACE.values()) + ['all']:
                        a = agg.get(('state' if g == '31' else 'county', g, slug))
                        out_county.append(make_row(iid, ttl, unit, 'state' if g == '31' else 'county', g, 'Nebraska' if g == '31' else county_names[g], slug, year, period, a[0] if a else 0, a[1] if a else 0, a is None or (a[2] == 0 and slug != 'all')))
            else:
                bad = 0; n = 0
                for g in county_names:
                    for slug in list(RACE.values()) + ['all']:
                        ex = exist_idx.get((iid, g, slug, year)); a = agg.get(('county', g, slug))
                        if ex is None or ex.get('suppressed') or a is None: continue
                        n += 1
                        if unit == 'count' and ex['value'] != int(a[0]): bad += 1
                selfcheck.setdefault(year, {})[iid] = {'compared': n, 'mismatch': bad}
                if mk_ == 'retention':
                    for g in list(county_names) + ['31']:
                        for slug in list(RACE_USE.values()) + ['all']:
                            a = agg.get(('state' if g == '31' else 'county', g, slug))
                            corr[(iid, g, slug, year)] = make_row(iid, ttl, unit, 'state' if g == '31' else 'county', g, 'Nebraska' if g == '31' else county_names[g], slug, year, period, a[0] if a else 0, a[1] if a else 0, a is None or (a[2] == 0 and slug != 'all'))
            for (lv, uid, slug), a in agg.items():
                if lv not in ('place', 'zcta'): continue
                m = meta[(lv, uid)]
                row = make_row(iid, ttl, unit, lv, uid, m[1] if lv == 'place' else None, slug, year, period, a[0], a[1], False)
                if lv == 'place': row['place_fips'] = m[2]; out_place.append(row)
                else: out_zcta.append(row)
        print(year, mk_, 'ok', flush=True)

def dump(name, rows):
    key = [(r['indicator_id'], r['geography_level'], r['geography_id'], r['race_group'], r['year']) for r in rows]
    assert len(set(key)) == len(key), 'duplicate keys in ' + name
    p = STAGE / name; tmp = p.with_suffix('.tmp'); tmp.write_text('[\n' + ',\n'.join(json.dumps(r, ensure_ascii=False) for r in rows) + '\n]\n', encoding='utf8'); tmp.replace(p)
    print(name, len(rows), 'rows', p.stat().st_size // 1048576, 'MB')
tag = '_'.join(str(y) for y in YEARS)
if out_county: dump('geo_indicators_education_crdc_discipline_county_' + '_'.join(str(y) for y in YEARS if y in (2012, 2014, 2016, 2024)) + '.json', out_county)
dump(f'crdc_place_{tag}.json', out_place); dump(f'crdc_zcta_{tag}.json', out_zcta)
if corr: (STAGE / ('retention_correction_%s.json' % tag)).write_text(json.dumps([{'k': list(k), 'row': v} for k, v in corr.items()], ensure_ascii=False), encoding='utf8')
(STAGE / 'crdc_extend_log.json').write_text(json.dumps({'log': log, 'selfcheck_vs_existing_county_counts': selfcheck}, indent=1), encoding='utf8')
print(json.dumps(selfcheck)[:1500])
