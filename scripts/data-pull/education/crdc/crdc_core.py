"""CRDC family core: loading of the Nebraska school intermediates, race/sex cell logic, universes, aggregation to state/county/place/ZIP/district/school.
Imported by build_crdc.py. All helpers are pure functions on dicts so tests can use small fixtures (no network, no zips).
Race basis (CRDC data file user guide / 2015-16 manual): 7 mutually exclusive categories: Hispanic/Latino of any race, and non-Hispanic American Indian/Alaska Native,
Asian, Native Hawaiian/Pacific Islander, Black/African American, White, Two or more races. 'white' = White non-Hispanic; groups never overlap.
"""
import json, re, glob, os, hashlib, collections
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
SC = Path('C:/Users/meeha/gate-scratch/source-cache/crdc')
CCD_CACHE = ROOT / 'scripts' / 'data-pull' / '.cache' / 'ccd'
DATA = ROOT / 'public' / 'data'

RACE = {'HI': 'hispanic', 'AM': 'aian', 'AS': 'asian', 'HP': 'nhpi', 'BL': 'black', 'WH': 'white', 'TR': 'multiracial'}
SLUGS = list(RACE.values())
RLAB = {'all': 'All', 'white': 'White', 'black': 'Black', 'hispanic': 'Hispanic/Latino', 'asian': 'Asian', 'aian': 'American Indian/Alaska Native',
        'nhpi': 'Native Hawaiian/Pacific Islander', 'multiracial': 'Multiracial'}
# year label (END year of the school year) -> (period, CCD directory year)
VINT = {2012: ('2011-12', 2011), 2014: ('2013-14', 2013), 2016: ('2015-16', 2015), 2018: ('2017-18', 2017), 2021: ('2020-21', 2020), 2022: ('2021-22', 2021), 2024: ('2023-24', 2023)}
R12 = {'AME': 'AM', 'ASI': 'AS', 'HIS': 'HI', 'BLA': 'BL', 'WHI': 'WH', 'HI_PAC': 'HP', '2_OR_MORE': 'TR'}
R18 = {'AM': 'AM', 'AS': 'AS', 'BL': 'BL', 'HI': 'HI', 'MU': 'TR', 'PI': 'HP', 'WH': 'WH'}
DIS_CATS = ('AUT', 'DB', 'DD', 'EMN', 'HI', 'MD', 'MR', 'OHI', 'OI', 'SLD', 'SLI', 'TBI', 'VI')
PLC_ENVS = ('RC80', 'RC79TO40', 'RC39', 'SS', 'RF', 'CF', 'HH', 'PPPS')
R18P = {'BL_RACE_7': 'BL', 'MU_RACE_7': 'TR', 'PI_RACE_7': 'HP', 'HI_RACE_7': 'HI', 'WH_RACE_7': 'WH', 'AS_RACE_7': 'AS', 'AM_RACE_7': 'AM'}
RXT12 = re.compile(r'^([MF])_TOT_7_(.+)$')
RX12 = re.compile(r'^([MF])_(AME|ASI|HIS|BLA|WHI|HI_PAC|2_OR_MORE)[_-](?:7_)?(.+)$')


def fixid(x):
    return str(int(float(x)))


def adapt_2012(rec):
    """2011-12 workbooks name columns <M|F>_<RACE>_7_<SUFFIX>; rewrite them to the later <PREFIX>_<RACE>_<SEX> form with PREFIX = X12_<SUFFIX without ENR token>."""
    out = {}
    for c, v in rec.items():
        mt = RXT12.match(c)
        if mt:
            suf = re.sub(r'_+', '_', re.sub(r'(^|_)ENR(_|$)', r'\1', mt.group(2)).strip('_'))
            out[f'TOT_X12_{suf}_{mt.group(1)}'] = v
            continue
        m = RX12.match(c)
        if m:
            suf = re.sub(r'(^|_)ENR(_|$)', r'\1', m.group(3)).strip('_'); suf = re.sub(r'_+', '_', suf)
            if suf.startswith('NO_SERV'):
                suf = 'EXP_' + suf   # the 2011-12 expulsion-without-services file mixes EXP_NO_SERV_DIS and NO_SERV_DIS headers
            out[f'X12_{suf}_{R12[m.group(2)]}_{m.group(1)}'] = v
        else:
            out[c] = v
    for a, b in (('PreK', 'PS'), ('K', 'KG'), ('UG', 'UG')) + tuple((f'G{n}', f'G{n:02d}') for n in range(1, 13)):
        if a in rec and rec[a] != '':
            out[f'SCH_GRADE_{b}'] = 'Yes' if rec[a].strip() == '1' else 'No'
    return out


def school_key(rec):
    """NCES school id. COMBOKEY first (the 2017-18 Suspensions/Referrals/Restraint/Harassment files carry a corrupted SCHID such as 31001 while COMBOKEY is right);
    the 2015-16 file has COMBOKEY in scientific notation, so LEAID + SCHID is the fallback."""
    ck = (rec.get('COMBOKEY') or '').strip()
    if len(ck) == 12 and ck.isdigit():
        return ck
    if rec.get('NCESSCH'):
        return rec['NCESSCH'].zfill(12)
    if rec.get('LEAID') and rec.get('SCHID'):
        return fixid(rec['LEAID']).zfill(7) + fixid(rec['SCHID']).zfill(5)
    return None


def idkey(rr):
    """school key for the EDFacts-merged ID files: LEAID + SCHID (their NCESSCH column is mangled to <LEAID>00000 in the 2017-18 disability files)."""
    lea = rr.get('NCESLEAID') or rr.get('LEAID'); sch = rr.get('SCHID')
    if lea and sch:
        return fixid(lea).zfill(7) + fixid(sch).zfill(5)
    return (rr.get('NCESSCH') or '').zfill(12)


def load_year(y, root=SC):
    """Merge every school-level intermediate of one collection into {ncessch: {column: str}} and return (records, set(columns))."""
    recs = {}; cols_all = set(); disc = {}; plc_keys = set(); plc_bad = {}; disc_bad = {}
    for p in sorted((root / str(y) / 'ne').glob('*.json')):
        d = json.loads(p.read_text(encoding='utf8')); cols = d['cols']
        if 'Race_by_Placement' in p.name:   # EDFacts IDEA educational environment by race: one row per school x environment -> PLC_<ENV>_<RACE>_M columns
            plc = {}
            for row in d['rows']:
                rr = dict(zip(cols, row)); k = idkey(rr)
                for env in PLC_ENVS:
                    for c7, R in R18P.items():
                        plc.setdefault(k, {}).setdefault((env, R), 0.0)
                e = rr['EDUCATIONAL_ENVIRONMENT']
                for c7, R in R18P.items():
                    x, code = num(rr, c7)
                    if x is not None:
                        plc[k][(e, R)] = plc[k].get((e, R), 0.0) + x
                    else:
                        plc_bad.setdefault(k, set()).add((e, R))   # reserve code (e.g. -2 small cell in 2013-14): unknown, not zero
            plc_keys |= set(plc)
            for k, v in plc.items():
                cur = recs.setdefault(k, {}); bad = plc_bad.get(k, set())
                for (env, R), x in v.items():
                    cur[f'PLC_{env}_{R}_M'] = '-2' if (env, R) in bad else str(int(x)); cols_all.add(f'PLC_{env}_{R}_M')
                for R in RACE:
                    cur[f'PLC_TOT_{R}_M'] = '-2' if any(r == R for (_, r) in bad) else str(int(sum(v.get((e, R), 0.0) for e in PLC_ENVS))); cols_all.add(f'PLC_TOT_{R}_M')
            continue
        m = re.search(r'Race.by.Sex.by.Disability.plus.LEP.([A-Z]+)\.json$', p.name.replace('_', '.'))
        if m:   # IDEA students by disability category x race x sex: one row per school x category -> DIS_<CAT>_<RACE>_<SEX> columns
            cat = m.group(1)
            for row in d['rows']:
                rr = dict(zip(cols, row)); k = idkey(rr)
                for r7, R in R18.items():
                    for sx in 'MF':
                        x, _ = num(rr, f'{r7}_{sx}_7')
                        if x is not None:
                            disc.setdefault(k, {})[(cat, R, sx)] = disc.get(k, {}).get((cat, R, sx), 0.0) + x
                        else:
                            disc_bad.setdefault(k, set()).add((cat, R, sx))
                disc.setdefault(k, {})
            continue
        if re.search(r'ID_74|ID_22|MISSING', p.name):
            continue   # multi-row-per-school layouts (disability category tables) are not school-level wide files
        for row in d['rows']:
            rec = dict(zip(cols, row))
            if y in (2018, 2021) and 'ID_814' in p.name:   # chronic absenteeism: NCESSCH + <RACE>_<SEX>_7 columns
                if y == 2018:
                    rec = {'NCESSCH': rec['NCESSCH'], **{f'SCH_ABSENT_{R18[r]}_{s}': rec[f'{r}_{s}_7'] for r in R18 for s in 'MF'}}
                else:   # 2020-21 EDFacts file already uses SCH_ABSENT_<RACE>_<SEX> with MU/PI codes
                    rec = {'NCESSCH': rec['NCESSCH'], **{f'SCH_ABSENT_{R18[r]}_{s}': rec[f'SCH_ABSENT_{r}_{s}'] for r in R18 for s in 'MF'}}
            elif y == 2012:
                rec = adapt_2012(rec)
            k = school_key(rec)
            if not k:
                continue
            cur = recs.setdefault(k, {}); cur.update(rec); cols_all.update(rec)
    if y == 2022:   # 2021-22 chronic absenteeism is not in the cached CRDC zip; the Urban Institute API republishes it (EDFacts DG814): school x race x sex, missing cells omitted
        from urban_fetch import get_all
        U = {1: 'WH', 2: 'BL', 3: 'HI', 4: 'AS', 5: 'AM', 6: 'HP', 7: 'TR'}
        have = {}
        for r in get_all('schools/crdc/chronic-absenteeism/2021/race/sex/?fips=31'):
            if r.get('disability') == 99 and r.get('lep') == 99 and r.get('homeless') == 99 and r.get('race') in U and r.get('sex') in (1, 2) and r.get('students_chronically_absent') is not None:
                have.setdefault(r['ncessch'], {})[(U[r['race']], 'M' if r['sex'] == 1 else 'F')] = r['students_chronically_absent']
        for k, v in have.items():
            cur = recs.setdefault(k, {})
            for R in RACE:
                for sx in 'MF':
                    x = v.get((R, sx)); cur[f'SCH_ABSENT_{R}_{sx}'] = str(int(x)) if (x is not None and x >= 0) else '-8'; cols_all.add(f'SCH_ABSENT_{R}_{sx}')
    for k in set(disc) | plc_keys:   # schools present in the EDFacts IDEA files: categories without a row are zero students
        cur = recs.setdefault(k, {}); v = disc.get(k, {}); bad = disc_bad.get(k, set())
        for R in RACE:
            for sx in 'MF':
                tot = 0.0; anybad = False
                for cat in DIS_CATS:
                    isbad = (cat, R, sx) in bad; anybad = anybad or isbad
                    x = v.get((cat, R, sx), 0.0); tot += x
                    cur[f'DIS_{cat}_{R}_{sx}'] = '-2' if isbad else str(int(x)); cols_all.add(f'DIS_{cat}_{R}_{sx}')
                cur[f'DIS_TOT_{R}_{sx}'] = '-2' if anybad else str(int(tot)); cols_all.add(f'DIS_TOT_{R}_{sx}')
    return recs, cols_all


def num(rec, col):
    """(value or None, code or None). Negative values are CRDC reserve codes (-2 small cell [2015-16], -3/-5/-6/-7/-8 missing/system, -9 not applicable/skipped, -13 other)."""
    v = rec.get(col)
    if v is None or v == '':
        return None, 'blank'
    try:
        x = float(v)
    except ValueError:
        return None, (v if '<' in v else 'text')   # 2011-12 small-cell suppression text '<=2'
    return (None, int(x)) if x < 0 else (x, None)


def met(rec, cond, y=None):
    """cond = (col, want[, years]): want a str ('No', 'Yes', '-9') or a number compared with == (0); the optional third item restricts the rule to those collection years."""
    col, want = cond[0], cond[1]
    if len(cond) > 2 and y not in cond[2]:
        return False
    v = rec.get(col)
    if v is None or v == '':
        return False
    if isinstance(want, str):
        return v.strip() == want
    x, _ = num(rec, col)
    return x is not None and x == want


def zero_hit(rec, groups, y=None):
    """groups = [[cond, cond], [cond]]: OR over groups, AND within a group; all conds must reference existing, populated columns."""
    for g in groups or []:
        if g and all(met(rec, c, y) for c in g):
            return True
    return False


def race_sum(rec, prefixes, R, zero=False, codes=None):
    """Sum over the prefixes of the M+F(+X) cells of one race. None when any required cell is a reserve code, unless `zero` (skip pattern: school reported no such events)."""
    tot = 0.0; found = False
    for p in prefixes:
        for S in ('M', 'F', 'X'):
            col = f'{p}_{R}_{S}'
            if col not in rec:
                continue
            x, code = num(rec, col)
            if S == 'X' and x is None:
                continue
            if x is None:
                if zero:
                    x = 0.0
                else:
                    if codes is not None:
                        codes[code] += 1
                    return None
            found = True; tot += x
    return tot if found else None


def resolve(cands, cols):
    """first candidate prefix list whose first prefix has race columns in this collection."""
    for pl in cands:
        if all(f'{p}_BL_M' in cols for p in pl):
            return pl
    return None


def grade_flags(rec):
    return {g: rec.get(f'SCH_GRADE_G{g}') == 'Yes' for g in ('07', '08', '09', '10', '11', '12')}


def in_universe(rec, univ, y):
    if univ == 'all':
        return True
    g = grade_flags(rec)
    has_grades = any(k.startswith('SCH_GRADE_') for k in rec)
    if univ == 'hs':
        return any(g[x] for x in ('09', '10', '11', '12')) if has_grades else False
    if univ == 'g78':
        return (g['07'] or g['08']) if has_grades else False
    if univ == 'ps':
        return rec.get('SCH_GRADE_PS') == 'Yes' if has_grades else True
    raise ValueError(univ)


def ccd_dir(year):
    for suf in ('&per_page=10000', '&per_page=1500'):
        url = f'https://educationdata.urban.org/api/v1/schools/ccd/directory/{year}/?fips=31{suf}'
        f = CCD_CACHE / (hashlib.sha1(url.encode()).hexdigest() + '.json')
        if f.exists():
            return {s['ncessch']: s for s in json.loads(f.read_text(encoding='utf8'))['results']}
    raise SystemExit(f'CCD directory {year} not cached: run scripts/data-pull/education/ccd_enrollment.mjs first')


class Geo:
    """place / ZIP / county lookups identical to ccd_enrollment.mjs and crdc_extend.py."""
    def __init__(self):
        rd = lambda n: json.loads((DATA / n).read_text(encoding='utf-8-sig'))
        bridge = rd('geo_place_bridge.json')
        self.place_by_name = {b['name'].strip().lower(): b for b in bridge}
        self.zip_set = {z['zip'] for z in rd('geo_zip_crosswalk.json')['zips'] if z['status'] == 'zcta_current'}
        cw = rd('geo_crosswalk.json')
        self.county_names = {r['geography_id']: r['name'].replace(', NE', '') for r in cw if r['geography_type'] == 'county'}
        loc = rd('geo_rural_school_locale.json')
        self.locale = {s['ncessch']: s['locale_by_year'] for s in loc['schools']}

    def targets(self, drow):
        t = {}
        if not drow:
            return t
        cc = str(drow.get('county_code') or '')
        if cc.startswith('31') and cc in self.county_names:
            t['county'] = (cc, self.county_names[cc])
        pb = self.place_by_name.get(str(drow.get('city_location') or '').strip().lower())
        if pb:
            t['place'] = (pb['city_id'], pb['name'])
        z = str(drow.get('zip_location') or '')[:5]
        if z in self.zip_set:
            t['zcta'] = (z, z)
        return t


def aggregate(spec_fn, recs, drows, geo, ccd_year):
    """spec_fn(rec) -> {slug: (num, den)} or None.  Returns (agg, school_out, names) where agg[(level, id, slug)] = [num, den, n_schools]."""
    agg = collections.defaultdict(lambda: [0.0, 0.0, 0]); sch = {}; names = {}
    for k, rec in recs.items():
        out = spec_fn(rec)
        if not out:
            continue
        sch[k] = out
        d = drows.get(k); tg = geo.targets(d)
        units = [('state', '31')] + [(lv, v[0]) for lv, v in tg.items()] + [('district', k[:7])]
        for lv, v in tg.items():
            names[(lv, v[0])] = v[1]
        for slug, v in out.items():
            if v is None:
                continue
            for u in units:
                a = agg[(u[0], u[1], slug)]; a[0] += v[0]; a[1] += v[1]; a[2] += 1
    return agg, sch, names
