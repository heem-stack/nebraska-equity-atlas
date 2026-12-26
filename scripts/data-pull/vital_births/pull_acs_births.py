"""ACS 5-year fertility / natality proxies for Nebraska: women aged 15-50 with a birth in the past 12 months.

Tables (api.census.gov/data/<vintage>/acs/acs5, vintages 2010-2024):
  B13002 + race iterations B13002B/C/D/E/F/G/H/I (births x marital status; all-race also x age)
  B13016 (age), B13014 (education), B13010 (poverty), B13012 (labor force), B13015 (public assistance),
  B13004 (spouse/partner), B13008 (nativity).  All-race tables only: the Census publishes no race iterations for them.
Geographies: state, county, place, ZCTA, tract (every level the Census publishes the table for).
Race basis (Census table universe): B Black alone; C AIAN alone; D Asian alone; E NHPI alone; F some other race alone;
G two or more races (all of these any ethnicity); H White alone NOT Hispanic; I Hispanic (any race). Table A
(White alone, any ethnicity) is not staged because it overlaps H and I; groups overlap, never sum them.

Output: public/data/geo_indicators_vital_births_acs5_*.json (written only here), plus a pull summary in the scratch folder.
Usage:  python pull_acs_births.py [--years 2023,2024] [--geos state,county] [--dry]
"""
import argparse
import collections
import hashlib
import itertools
import json
import os
import re
import sys
import time

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402

YEARS = list(range(2010, 2025))
GEOS = ['state', 'county', 'place', 'zcta', 'tract']
RACE_ITER = [  # (table suffix, race_group slug, display label, race definition) -- same convention as the site
    ('H', 'white', 'White', 'White alone, not Hispanic or Latino'),
    ('B', 'black', 'Black', 'Black or African American alone'),
    ('I', 'hispanic', 'Latino', 'Hispanic or Latino (any race)'),
    ('D', 'asian', 'Asian American', 'Asian alone'),
    ('C', 'aian', 'Native American', 'American Indian and Alaska Native alone'),
    ('E', 'nhpi', 'Pacific Islander', 'Native Hawaiian and Other Pacific Islander alone'),
    ('G', 'multiracial', 'Mixed/other', 'Two or more races'),
    ('F', 'other', 'Other', 'Some other race alone'),
]
ALL = ('all', 'All')
MIN_N_RATE = 100   # women in the rate universe below this -> suppressed (docs/data-standard.md MIN_DENOMINATOR)
ZERO_PCT_MAX_MOE_PTS = 9   # STATS.ZERO_PCT_MAX_MOE_PTS of the data standard (percentage points)
MIN_N_SHARE = 30   # women with a birth below this -> suppressed share (NCHS: fewer than 30 not presented)

# --- path predicates over the (lower-cased, colon-stripped) label segments --------------------------------------------
BIRTH, NOBIRTH = r'^women who had a birth', r'^women who did not have a birth'
MAR, UNM = r'^now married', r'^unmarried'
AGES = {'15_19': r'^15 to 19', '20_24': r'^20 to 24', '25_29': r'^25 to 29', '30_34': r'^30 to 34',
        '35_39': r'^35 to 39', '40_44': r'^40 to 44', '45_50': r'^45 to 50'}
EDU = {'lt_hs': r'^less than high school', 'hs': r'^high school graduate', 'some_college': r'^some college',
       'bachelors': r"^bachelor", 'graduate': r'^graduate or professional'}
EDU_LABEL = {'lt_hs': 'less than high school', 'hs': 'high school graduate', 'some_college': "some college or associate's degree",
             'bachelors': "bachelor's degree", 'graduate': 'graduate or professional degree'}
POV = {'below100': r'^below 100 percent', '100_199': r'^100 to 199 percent', '200plus': r'^200 percent or more'}
POV_LABEL = {'below100': 'below the poverty level', '100_199': '100-199% of the poverty level', '200plus': '200% or more of the poverty level'}

SUBTOPIC = 'births_fertility'
PFX = 'nea_births_acs_'
DATASET = 'acs/acs5'   # --one-year switches to acs/acs1 (state, counties and places of 65,000+ residents only)
SRC = 'ACS5'


def seg(s):
    return re.sub(r':$', '', s.strip().lower())


def path_of(label):
    parts = [seg(x) for x in label.split('!!')]
    if parts and parts[0].startswith('estimate'):
        parts = parts[1:]
    if parts and parts[0] == 'total':
        parts = parts[1:]
    return parts


def find(lbls, table, *preds):
    """Variable name (E) whose label path matches the predicate list exactly (same length, regex per segment)."""
    hit = []
    for var, lab in lbls.items():
        if not (var.endswith('E') and var.startswith(table + '_')) or var.endswith('EA'):
            continue
        pth = path_of(lab)
        if len(pth) == len(preds) and all(re.search(p, s) for p, s in zip(preds, pth)):
            hit.append(var)
    if len(hit) != 1:
        raise KeyError(f'{table}: {len(hit)} variables match {preds}')
    return hit[0]


def mk(id_, label, unit, kind, per, direction, definition, table, races, num, den, scale=1.0, min_n=None, decimals=1, comparable=True, min_year=None, max_year=None):
    return dict(min_year=min_year, max_year=max_year, id=PFX + id_, label=label, unit=unit, kind=kind, per=per, direction=direction, definition=definition, table=table,
                races=races, num=num, den=den, scale=scale, min_n=min_n, decimals=decimals, comparable=comparable)


def build_specs():
    S = []
    # race-iterated core family (all-race comes from B13002 itself)
    S.append(mk('gfr_per1000', 'Births in the past 12 months per 1,000 women aged 15-50 (ACS)', 'rate', 'rate', 'per 1,000 women aged 15-50',
                'neutral', 'Women aged 15-50 who had a birth in the 12 months before the survey, per 1,000 women aged 15-50 in the same group '
                '(ACS 5-year estimate; a fertility proxy, not the vital-statistics general fertility rate, which uses a 15-44 denominator).',
                'B13002', 'iter', [[BIRTH]], [[]], 1000.0, MIN_N_RATE, 1))
    S.append(mk('women_with_birth_count', 'Women aged 15-50 with a birth in the past 12 months (ACS estimate)', 'count', 'count', 'women',
                'neutral', 'Estimated number of women aged 15-50 who had a birth in the 12 months before the survey (ACS 5-year estimate with margin of error).',
                'B13002', 'iter', [[BIRTH]], None, 1.0, None, 0, False))
    S.append(mk('pct_births_unmarried', 'Women with a birth in the past 12 months who were unmarried (%)', 'percent', 'share', 'percent of women with a birth',
                'neutral', 'Share of women aged 15-50 with a birth in the past 12 months who were never married, widowed or divorced.',
                'B13002', 'iter', [[BIRTH, UNM]], [[BIRTH]], 100.0, MIN_N_SHARE, 1))
    # all-race, marital-specific rates
    for tag, pat, nm in (('married', MAR, 'married (including separated and spouse absent)'), ('unmarried', UNM, 'unmarried')):
        S.append(mk(f'gfr_{tag}_per1000', f'Births per 1,000 {nm.split(" (")[0]} women aged 15-50 (ACS)', 'rate', 'rate', f'per 1,000 {nm.split(" (")[0]} women aged 15-50',
                    'neutral', f'Women aged 15-50 who are {nm} and had a birth in the past 12 months, per 1,000 women aged 15-50 of the same marital status.',
                    'B13002', 'all', [[BIRTH, pat]], [[BIRTH, pat], [NOBIRTH, pat]], 1000.0, MIN_N_RATE, 1))
    # age (B13016)
    for k, pat in AGES.items():
        a = k.replace('_', '-')
        S.append(mk(f'asfr_{k}_per1000', f'Births per 1,000 women aged {a} (ACS)', 'rate', 'rate', f'per 1,000 women aged {a}',
                    'lower_better' if k == '15_19' else 'neutral',
                    f'Women aged {a} who had a birth in the past 12 months, per 1,000 women aged {a} (ACS 5-year age-specific fertility proxy).'
                    + (' This is the ACS teen birth rate for ages 15-19.' if k == '15_19' else ''),
                    'B13016', 'all', [[BIRTH, pat]], [[BIRTH, pat], [NOBIRTH, pat]], 1000.0, MIN_N_RATE, 1))
    S.append(mk('pct_mothers_15_19', 'Women with a birth in the past 12 months who were aged 15-19 (%)', 'percent', 'share', 'percent of women with a birth',
                'lower_better', 'Share of women with a birth in the past 12 months who were aged 15 to 19.', 'B13016', 'all',
                [[BIRTH, AGES['15_19']]], [[BIRTH]], 100.0, MIN_N_SHARE, 1))
    S.append(mk('pct_mothers_35_plus', 'Women with a birth in the past 12 months who were aged 35-50 (%)', 'percent', 'share', 'percent of women with a birth',
                'neutral', 'Share of women with a birth in the past 12 months who were aged 35 to 50.', 'B13016', 'all',
                [[BIRTH, AGES['35_39']], [BIRTH, AGES['40_44']], [BIRTH, AGES['45_50']]], [[BIRTH]], 100.0, MIN_N_SHARE, 1))
    # education (B13014): births by mother's education
    for k, pat in EDU.items():
        S.append(mk(f'pct_mothers_edu_{k}', f'Women with a birth in the past 12 months with {EDU_LABEL[k]} (%)', 'percent', 'share', 'percent of women with a birth',
                    'neutral', f"Share of women with a birth in the past 12 months whose highest education was {EDU_LABEL[k]} (mother's education).",
                    'B13014', 'all', [[BIRTH, MAR, pat], [BIRTH, UNM, pat]], [[BIRTH]], 100.0, MIN_N_SHARE, 1))
        S.append(mk(f'gfr_edu_{k}_per1000', f'Births per 1,000 women aged 15-50 with {EDU_LABEL[k]} (ACS)', 'rate', 'rate', f'per 1,000 women aged 15-50 with {EDU_LABEL[k]}',
                    'neutral', f'Women aged 15-50 with {EDU_LABEL[k]} who had a birth in the past 12 months, per 1,000 women aged 15-50 with that education.',
                    'B13014', 'all', [[BIRTH, MAR, pat], [BIRTH, UNM, pat]],
                    [[BIRTH, MAR, pat], [BIRTH, UNM, pat], [NOBIRTH, MAR, pat], [NOBIRTH, UNM, pat]], 1000.0, MIN_N_RATE, 1))
    # poverty (B13010)
    for k, pat in POV.items():
        S.append(mk(f'pct_mothers_poverty_{k}', f'Women with a birth in the past 12 months with income {POV_LABEL[k]} (%)', 'percent', 'share', 'percent of women with a birth',
                    'higher_worse' if False else ('lower_better' if k == 'below100' else 'neutral'),
                    f'Share of women with a birth in the past 12 months whose family income in the past 12 months was {POV_LABEL[k]}.',
                    'B13010', 'all', [[BIRTH, MAR, pat], [BIRTH, UNM, pat]], [[BIRTH]], 100.0, MIN_N_SHARE, 1))
    S.append(mk('gfr_poverty_below100_per1000', 'Births per 1,000 women aged 15-50 below the poverty level (ACS)', 'rate', 'rate', 'per 1,000 women aged 15-50 below poverty',
                'neutral', 'Women aged 15-50 below the poverty level who had a birth in the past 12 months, per 1,000 women aged 15-50 below the poverty level.',
                'B13010', 'all', [[BIRTH, MAR, POV['below100']], [BIRTH, UNM, POV['below100']]],
                [[BIRTH, MAR, POV['below100']], [BIRTH, UNM, POV['below100']], [NOBIRTH, MAR, POV['below100']], [NOBIRTH, UNM, POV['below100']]], 1000.0, MIN_N_RATE, 1))
    S.append(mk('pct_mothers_in_labor_force', 'Women with a birth in the past 12 months who were in the labor force (%)', 'percent', 'share', 'percent of women with a birth',
                'higher_better', 'Share of women aged 16-50 with a birth in the past 12 months who were in the labor force.', 'B13012', 'all',
                [[BIRTH, MAR, r'^in labor force'], [BIRTH, UNM, r'^in labor force']], [[BIRTH]], 100.0, MIN_N_SHARE, 1))
    S.append(mk('pct_mothers_public_assistance', 'Women with a birth in the past 12 months who received public assistance income (%)', 'percent', 'share', 'percent of women with a birth',
                'neutral', 'Share of women with a birth in the past 12 months whose household received public assistance income in the past 12 months.', 'B13015', 'all',
                [[BIRTH, MAR, r'^received public'], [BIRTH, UNM, r'^received public']], [[BIRTH]], 100.0, MIN_N_SHARE, 1))
    S.append(mk('pct_mothers_spouse_present', 'Women with a birth in the past 12 months living with a spouse (%)', 'percent', 'share', 'percent of women with a birth',
                'neutral', 'Share of women with a birth in the past 12 months who have a spouse present in the household.', 'B13004', 'all',
                [[BIRTH, r'^has a spouse present']], [[BIRTH]], 100.0, MIN_N_SHARE, 1, min_year=2019))
    S.append(mk('pct_mothers_cohabiting', 'Women with a birth in the past 12 months living with an unmarried partner (%)', 'percent', 'share', 'percent of women with a birth',
                'neutral', 'Share of women with a birth in the past 12 months who are the partner in an unmarried-partner household.', 'B13004', 'all',
                [[BIRTH, r'^partner in an unmarried']], [[BIRTH]], 100.0, MIN_N_SHARE, 1, min_year=2019))
    S.append(mk('pct_mothers_other_living', 'Women with a birth in the past 12 months in another living arrangement (%)', 'percent', 'share', 'percent of women with a birth',
                'neutral', 'Share of women with a birth in the past 12 months with no spouse or unmarried partner present in the household.', 'B13004', 'all',
                [[BIRTH, r'^other living']], [[BIRTH]], 100.0, MIN_N_SHARE, 1, min_year=2019))
    S.append(mk('pct_mothers_cohabiting_pre2019_layout', 'Women with a birth in the past 12 months living with an unmarried partner, pre-2019 table layout (%)', 'percent', 'share', 'percent of women with a birth',
                'neutral', 'Share of women with a birth in the past 12 months who are unmarried and the partner in an unmarried-partner household. Computed from the pre-2019 layout of ACS table B13004 (marital status, then unmarried partner or not); '
                'the 2019+ layout (spouse present / unmarried partner / other) is a separate series because the table was restructured and equivalence is not documented by the Census Bureau.',
                'B13004', 'all', [[BIRTH, UNM, r'^partner in an unmarried']], [[BIRTH]], 100.0, MIN_N_SHARE, 1, max_year=2018))
    S.append(mk('pct_mothers_foreign_born', 'Women with a birth in the past 12 months who were foreign born (%)', 'percent', 'share', 'percent of women with a birth',
                'neutral', 'Share of women with a birth in the past 12 months who were born outside the United States.', 'B13008', 'all',
                [[BIRTH, MAR, r'^foreign born'], [BIRTH, UNM, r'^foreign born']], [[BIRTH]], 100.0, MIN_N_SHARE, 1))
    return S


def fix_direction(S):
    for s in S:
        if s['direction'] == 'higher_worse':
            s['direction'] = 'lower_better'
    return S


def resolve(spec, table, lbls):
    """Resolve all num/den path lists to variable names for a (possibly race-suffixed) table."""
    base = spec['table']
    def r(paths):
        return None if paths is None else [find(lbls, table, *p) for p in paths]
    return r(spec['num']), r(spec['den'])


def val(rec, var):
    e = c.num(rec.get(var))
    m = c.num(rec.get(var[:-1] + 'M'))
    return e, m


def agg(rec, vars_):
    es, ms = [], []
    for v in vars_:
        e, m = val(rec, v)
        if e is None:
            return None, None
        es.append(e)
        ms.append(m)
    if any(m is None for m in ms):
        return sum(es), None
    return sum(es), c.sum_moe(ms)


def compute(spec, rec, numv, denv, yr, geo):
    """Return (value, moe, numerator, denominator, suppressed, reason)."""
    ne, nm = agg(rec, numv)
    if denv is None:  # count indicator
        if ne is None:
            return None, None, None, None, True, 'api_no_estimate'
        return ne, nm, ne, None, False, None
    if denv == [] or denv == [[]]:
        pass
    de, dm = agg(rec, denv)
    if ne is None or de is None:
        return None, None, None, None, True, 'api_no_estimate'
    if de == 0:
        return None, None, int(round(ne)), 0, True, 'zero_population'
    min_n = spec['min_n']
    if min_n and de < min_n:
        return None, None, int(round(ne)), int(round(de)), True, 'low_n'
    p, pm = c.prop_moe(ne, nm, de, dm)
    s = spec['scale']
    value = p * s
    moe = None if pm is None else pm * s
    if spec['kind'] == 'share':
        value = min(max(value, 0.0), 100.0)
    value = round(value, 3)
    moe = None if moe is None else round(moe, 3)
    if spec['unit'] == 'percent' and value == 0 and moe is not None and moe > ZERO_PCT_MAX_MOE_PTS:
        # data standard section 6 (rule F97): a percent of exactly 0 whose margin of error exceeds 9 points is statistically uninformative (CV undefined at 0);
        # published as suppressed with the margin kept
        return None, moe, int(round(ne)), int(round(de)), True, 'high_moe'
    return value, moe, int(round(ne)), int(round(de)), False, None


SCRIPT_VERSION = 4  # bump when compute() / row layout changes: invalidates every incremental chunk


def sha1_text(t):
    return hashlib.sha1(t.encode('utf-8')).hexdigest()


def specs_signature(S, pmap, zset, tset):
    body = json.dumps([S, RACE_ITER, MIN_N_RATE, MIN_N_SHARE, DATASET, SRC, SCRIPT_VERSION, sorted(pmap), sorted(zset), sorted(tset)], sort_keys=True, default=str)
    return sha1_text(body)


def input_signature(paths):
    """Signature of the cached source files an incremental step read: (file name, size) pairs."""
    parts = []
    for p in sorted(paths):
        try:
            parts.append(f'{os.path.basename(p)}:{os.path.getsize(p)}')
        except OSError:
            return None
    return sha1_text('|'.join(parts))


def write_if_different(path, text_iter):
    """Stream text to a temp file next to `path`, then replace `path` only when the bytes differ (a rerun with unchanged data touches nothing).
    Returns 'unchanged' or 'written'."""
    tmp = path + f'.tmp{os.getpid()}'
    h = hashlib.sha1()
    with open(tmp, 'w', encoding='utf-8', newline='') as f:
        for piece in text_iter:
            f.write(piece)
            h.update(piece.encode('utf-8'))
    old = None
    if os.path.exists(path):
        oh = hashlib.sha1()
        with open(path, 'rb') as f:
            for blk in iter(lambda: f.read(1 << 20), b''):
                oh.update(blk)
        old = oh.hexdigest()
    if old == h.hexdigest():
        os.remove(tmp)
        return 'unchanged'
    for _ in range(5):
        try:
            os.replace(tmp, path)
            return 'written'
        except OSError:
            time.sleep(2)
    os.replace(tmp, path)
    return 'written'


def compute_year(yr, geos, S, pmap, zset, tset, stats, skips, prov):
    """All rows of one vintage, grouped by output file name (insertion order = the order the batch files have always had)."""
    out = collections.defaultdict(list)
    lab_cache = {}

    def lbls(t):
        if t not in lab_cache:
            try:
                lab_cache[t] = c.variables(yr, t, DATASET)
            except c.SourceError as e:
                lab_cache[t] = None
                skips.append({'year': yr, 'table': t, 'reason': 'table not published in this vintage', 'detail': str(e)[:100]})
        return lab_cache[t]

    seen = set()
    for geo in geos:
        recs = {}  # table -> {gid: record dict} for this (year, geo)

        def get(table):
            if table in recs:
                return recs[table]
            recs[table] = None
            if lbls(table) is None:
                return None
            try:
                hdr, rows = c.acs_group(yr, table, geo, DATASET)
            except c.SourceError as e:
                skips.append({'year': yr, 'table': table, 'geo': geo, 'reason': 'api error', 'detail': str(e)[:140]})
                return None
            d = {}
            for row in rows:
                rec = dict(zip(hdr, row))
                gid = c.geo_id(rec, geo)
                if gid is not None:
                    d[gid] = rec
            recs[table] = d
            prov.append({'year': yr, 'table': table, 'geo': geo, 'endpoint': f'https://api.census.gov/data/{yr}/{DATASET}', 'rows': len(d)})
            return d

        for spec in S:
            if (spec.get('min_year') and yr < spec['min_year']) or (spec.get('max_year') and yr > spec['max_year']):
                continue
            if spec['races'] == 'all':
                variants = [(spec['table'], ALL, 'All women aged 15-50')]
            else:
                variants = [(spec['table'], ALL, 'All women aged 15-50')] + [(spec['table'] + sfx, (slug, lab), defn) for sfx, slug, lab, defn in RACE_ITER]
            for tbl, (rslug, rlab), basis in variants:
                d = get(tbl)
                if d is None:
                    continue
                try:
                    numv, denv = resolve(spec, tbl, lbls(tbl))
                except KeyError as e:
                    skips.append({'year': yr, 'table': tbl, 'indicator': spec['id'], 'reason': 'variable not found', 'detail': str(e)[:140]})
                    continue
                for gid, rec in d.items():
                    if geo == 'zcta' and gid not in zset:
                        stats['zcta_not_in_site_geography'] += 1
                        continue
                    if geo == 'tract' and gid not in tset:
                        stats['tract_not_in_site_geography'] += 1
                        continue
                    if geo == 'place' and gid not in pmap:
                        stats['place_not_in_bridge'] += 1
                        continue
                    value, moe, n_, d_, sup, reason = compute(spec, rec, numv, denv, yr, geo)
                    if sup and geo in ('place', 'tract') and not os.environ.get('KEEP_SUPP'):
                        stats[f'dropped_suppressed_{geo}'] += 1
                        continue
                    row = {
                        'indicator_id': spec['id'], 'indicator': spec['label'], 'domain': 'health',
                        'geography_id': gid, 'geography_level': geo, 'race_group': rslug, 'raceth_label': rlab,
                        'value': value, 'unit': spec['unit'], 'year': yr, 'moe': moe, 'numerator': n_, 'denominator': d_,
                        'suppressed': bool(sup), 'source': f'{SRC}-{yr}', 'table': tbl,
                    }
                    if geo == 'state':
                        row['geography_name'] = 'Nebraska'
                    elif geo == 'county':
                        row['geography_name'] = rec['NAME']
                    elif geo == 'place':
                        pm = pmap[gid]
                        row['geography_id'] = pm['city_id']
                        row['place_fips'] = gid
                        row['geography_name'] = pm['name']
                    elif geo == 'tract':
                        row['geography_name'] = rec['NAME']
                        row['tract_boundaries'] = '2020' if yr >= 2020 else '2010'
                    if value is not None:
                        row['reliability'] = c.cv_tier(value, moe)
                    if sup:
                        row['suppression_reason'] = reason
                    k = (spec['id'], row['geography_id'], yr, rslug)
                    if k in seen:
                        stats['duplicate_key'] += 1
                        continue
                    seen.add(k)
                    if DATASET == 'acs/acs1':
                        fname = 'geo_indicators_vital_births_acs1_2010_2025.json'
                    elif geo in ('state', 'county'):
                        fname = 'geo_indicators_vital_births_acs5_statecounty_2010_2024.json'
                    else:
                        fname = f'geo_indicators_vital_births_acs5_{geo}_{yr}.json'
                    out[fname].append(row)
                    stats[f'rows_{geo}'] += 1
                    stats['suppressed' if sup else 'valued'] += 1
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--years')
    ap.add_argument('--geos')
    ap.add_argument('--dry', action='store_true', help='compute (and measure) but write nothing')
    ap.add_argument('--one-year', action='store_true', help='ACS 1-year (vintages 2010-2025 except 2020): state, county, place of 65,000+ residents')
    ap.add_argument('--out-dir', help='write the batch files here instead of public/data (used to prove a refactor writes identical bytes)')
    ap.add_argument('--force', action='store_true', help='ignore the incremental manifest and recompute every year')
    a = ap.parse_args()
    global DATASET, SRC, PFX, YEARS, GEOS
    if a.one_year:
        DATASET, SRC, PFX = 'acs/acs1', 'ACS1', 'nea_births_acs1_'
        YEARS = [y for y in range(2010, 2026) if y != 2020]  # the Census published no standard 2020 1-year ACS
        GEOS = ['state', 'county', 'place']
    years = [int(y) for y in a.years.split(',')] if a.years else YEARS
    geos = a.geos.split(',') if a.geos else GEOS
    S = fix_direction(build_specs())
    if a.one_year:
        for sp in S:
            sp['label'] += ' - 1-year estimate'
    pmap, zset, tset = c.place_map(), set(c.ne_zctas()), c.ne_tracts()
    sig_specs = specs_signature(S, pmap, zset, tset)
    out_dir = a.out_dir or c.OUT
    os.makedirs(out_dir, exist_ok=True)
    chunk_dir = os.path.join(c.STAGE, 'acs_chunks', DATASET.split('/')[1])
    os.makedirs(chunk_dir, exist_ok=True)
    man_path = os.path.join(c.STAGE, 'acs_incremental_manifest.json')
    man = json.load(open(man_path, encoding='utf-8')) if os.path.exists(man_path) else {}
    mkey = lambda yr: f'{DATASET}|{yr}|{",".join(geos)}'  # noqa: E731
    stats, skips, prov = collections.Counter(), [], []
    combined = collections.defaultdict(dict)  # combined file name -> {year: chunk path}
    report = {'years': {}, 'files': {}}
    for yr in years:
        entry = man.get(mkey(yr))
        reuse = False
        if entry and not a.force and entry.get('specs') == sig_specs and entry.get('inputs_sig') == input_signature(entry.get('inputs', [])) \
                and all(os.path.exists(pth) for pth in entry['chunks'].values()) and all(os.path.exists(os.path.join(out_dir, fn)) for fn in entry.get('year_files', [])):
            reuse = True
        if reuse:
            for f, pth in entry['chunks'].items():
                combined[f][yr] = pth
            stats.update(entry['stats'])
            skips += entry.get('skips', [])
            prov += entry.get('prov', [])
            report['years'][yr] = {'status': 'skipped (inputs and code unchanged)', 'rows': entry['rows']}
            print(yr, 'skipped (unchanged)', flush=True)
            continue
        c.TOUCHED.clear()
        ystats, yskips, yprov = collections.Counter(), [], []
        with c.stage(f'acs {DATASET} {yr}') as st_:
            by_file = compute_year(yr, geos, S, pmap, zset, tset, ystats, yskips, yprov)
            st_.rows = sum(len(v) for v in by_file.values())
        chunks, year_files = {}, []
        for fname, rows in by_file.items():
            if fname.endswith(('statecounty_2010_2024.json', 'acs1_2010_2025.json')):
                cp = os.path.join(chunk_dir, f'{fname[:-5]}__{yr}.chunk')
                with open(cp, 'w', encoding='utf-8', newline='') as f:
                    f.write(','.join(json.dumps(r, separators=(',', ':'), ensure_ascii=False) for r in rows))
                chunks[fname] = cp
                combined[fname][yr] = cp
                report['files'][f'{fname}#{yr}'] = len(rows)
            else:
                path = os.path.join(out_dir, fname)
                if not a.dry:
                    res = write_if_different(path, itertools.chain(['['], (('' if i == 0 else ',') + json.dumps(r, separators=(',', ':'), ensure_ascii=False) for i, r in enumerate(rows)), [']']))
                else:
                    res = 'dry'
                year_files.append(fname)
                report['files'][fname] = {'rows': len(rows), 'bytes': os.path.getsize(path) if os.path.exists(path) else None, 'write': res}
        man[mkey(yr)] = {'specs': sig_specs, 'inputs': sorted(c.TOUCHED), 'inputs_sig': input_signature(c.TOUCHED), 'chunks': chunks, 'year_files': year_files, 'stats': dict(ystats), 'skips': yskips, 'prov': yprov,
                         'rows': sum(len(v) for v in by_file.values())}
        stats.update(ystats)
        skips += yskips
        prov += yprov
        report['years'][yr] = {'status': 'computed', 'rows': man[mkey(yr)]['rows']}
        c.dump_json(man_path, man)
        print(yr, 'done', dict(ystats), flush=True)
        del by_file
    # assemble combined files (state+county or ACS 1-year) from the per-year chunks, streaming, only for a complete year set
    for fname, per_year in combined.items():
        if sorted(per_year) != sorted(YEARS) or set(geos) != set(GEOS):
            print('skip partial combined file', fname)
            continue
        def pieces():
            yield '['
            first = True
            for y in sorted(per_year):
                with open(per_year[y], encoding='utf-8', newline='') as f:
                    txt = f.read()
                if not txt:
                    continue
                yield ('' if first else ',') + txt
                first = False
            yield ']'
        res = 'dry' if a.dry else write_if_different(os.path.join(out_dir, fname), pieces())
        report['files'][fname] = {'write': res, 'bytes': os.path.getsize(os.path.join(out_dir, fname)) if os.path.exists(os.path.join(out_dir, fname)) else None}
        print('combined', fname, res)
    summary = {'pulled_at': c.pulled_at(), 'years': years, 'geos': geos, 'stats': dict(stats), 'skips': skips, 'provenance': prov, 'report': report}
    c.dump_json(os.path.join(c.STAGE, 'acs_births_summary.json' if DATASET == 'acs/acs5' else 'acs1_births_summary.json'), summary)


if __name__ == '__main__':
    main()
