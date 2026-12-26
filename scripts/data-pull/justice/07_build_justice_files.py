"""Shape cached raw pulls into NEW public/data/geo_indicators_*.json files (never overwrites a pre-existing file).

Row schema (superset of the geo_indicators_*_allrace* family; both key spellings are carried so existing readers work):
  indicator_id, indicator, domain, geo_type, geography_id, geo_code_long, geography_name, GEO_NAME,
  race_group (canonical slug), raceth (code), raceth_label (canonical label), race_definition,
  year (int), period (str), value (null when suppressed), unit, measure, numerator, denominator, moe,
  suppressed (bool), quality_flag, source, vintage, pulled_at, pulled_by
Scale rule: unit 'percent' -> 0-100; 'per_100k' -> rate per 100,000 persons of that race; 'count' -> integer. One unit per indicator_id.
"""
import sys, math, collections
sys.path.insert(0, __import__('os').path.dirname(__file__))
from _jcommon import *

PULLED = now_iso()
BY = 'data-gap-justice'
RLAB = {'white': ('01', 'White'), 'black': ('02', 'Black'), 'hispanic': ('03', 'Hispanic/Latino'), 'asian': ('04', 'Asian'),
        'aian': ('05', 'American Indian/Alaska Native'), 'nhpi': ('06', 'Native Hawaiian/Pacific Islander'),
        'multiracial': ('07', 'Multiracial'), 'other': ('08', 'Other'), 'all': ('00', 'All')}
RDEF = {  # how each race slug is defined, per source family (documented per row)
    'fbi': {'all': 'all_races_reported_incl_unknown', 'white': 'white_alone_incl_hispanic', 'black': 'black_alone_incl_hispanic', 'aian': 'aian_alone_incl_hispanic',
            'asian': 'asian_alone_incl_hispanic', 'nhpi': 'nhpi_alone_incl_hispanic', 'other': 'unknown_race_not_reported', 'multiracial': 'multiple_races'},
    'census': {'white': 'white_alone_not_hispanic', 'black': 'black_alone_any_ethnicity', 'aian': 'aian_alone_any_ethnicity',
               'asian': 'asian_alone_any_ethnicity', 'nhpi': 'nhpi_alone_any_ethnicity', 'multiracial': 'two_or_more_races_any_ethnicity',
               'other': 'some_other_race_alone_any_ethnicity', 'hispanic': 'hispanic_any_race', 'all': 'all_persons'},
}
STATE_NAME = 'Nebraska'
REG = {}   # indicator_id -> provenance registry written to the sidecar manifest
def mk(ind_id, ind, domain, geo_type, gid, gname, race, year, period, value, unit, measure, source, vintage, rdef, num=None, den=None,
       moe=None, suppressed=False, flag=None):
    code, lab = RLAB[race]
    if rdef == 'unknown_race_not_reported': lab = 'Unknown'      # FBI 'Unknown' race is its own label, never sent as 'Other'
    e = REG.setdefault(ind_id, {'label': ind, 'domain': domain, 'unit': unit, 'measure': measure, 'source': source, 'pulled_at': PULLED, 'race_definitions': {}})
    e['race_definitions'][race] = rdef
    r = {'indicator_id': ind_id, 'indicator': ind, 'domain': domain, 'geo_type': geo_type, 'geography_level': geo_type, 'geography_id': gid, 'geo_code_long': gid,
         'geography_name': gname, 'race_group': race, 'raceth': code, 'raceth_label': lab,
         'year': int(year), 'period': period, 'value': None if suppressed or value is None else value, 'unit': unit,
         'numerator': num, 'denominator': den, 'moe': moe, 'suppressed': bool(suppressed or value is None), 'quality_flag': flag,
         'source': source.split(' ')[0] if False else source[:60], 'vintage': vintage, 'pulled_by': BY}
    return {k: v for k, v in r.items() if v is not None or k in ('value', 'suppressed')}

def check_unique(rows, name):
    c = collections.Counter((r['indicator_id'], r['geo_type'], r['geography_id'], r['race_group'], r['year'], r.get('period')) for r in rows)
    d = [k for k, v in c.items() if v > 1]
    assert not d, f'{name}: duplicate identity keys {d[:5]}'
    return len(d)

pep = json.loads((CACHE / 'pep_denominators.json').read_text(encoding='utf8'))
county_names = {}
for r in get('https://api.census.gov/data/2023/acs/acs5', params={'get': 'NAME', 'for': 'county:*', 'in': 'state:31'},
             secret_param=('key', key('CENSUS_API_KEY')), timeout=60)[1:]:
    county_names['31' + r[2]] = r[0].replace(', Nebraska', '')

# ───────────────────────── 1. FBI CDE — state ─────────────────────────
fb = json.loads((CACHE / 'fbi_state.json').read_text(encoding='utf8'))['years']
CAT = {'White': 'white', 'Black or African American': 'black', 'American Indian or Alaska Native': 'aian', 'Asian': 'asian',
       'Native Hawaiian or Other Pacific Islander': 'nhpi', 'Multiple': 'multiracial', 'Unknown': 'other'}
BIAS = {'Anti-White': 'white', 'Anti-Black or African American': 'black', 'Anti-American Indian or Alaska Native': 'aian', 'Anti-Asian': 'asian',
        'Anti-Native Hawaiian or Other Pacific Islander': 'nhpi', 'Anti-Hispanic or Latino': 'hispanic', 'Anti-Multiple Races, Group': 'multiracial'}
SRC = 'FBI Crime Data Explorer (api.usa.gov/crime/fbi/cde) via api.data.gov'
st_rows = []; notes = {'asian_nhpi_combined_years_excluded': {}, 'race_total_vs_monthly_total_mismatch_gt5pct': {}}
for ys, r in sorted(fb.items()):
    y = int(ys); race = r.get('race') or {}
    cov = r.get('coverage_pct_mean')
    cflag = None if cov is None or cov >= 99 else ('low_agency_coverage_lt80pct' if cov < 80 else 'agency_coverage_80_90pct' if cov < 90 else 'agency_coverage_90_99pct_rate_understated')   # rate = reported arrests / FULL-state population: understated by (100 - coverage)% (stat-apidata 2026-12-23: 93% coverage in 2010 -> rate 6.9% low), so every year under 99% is flagged
    comb = race.get('Asian, Native Hawaiian, or Other Pacific Islander', 0) or 0
    if comb: notes['asian_nhpi_combined_years_excluded'][ys] = comb
    tot = sum(v or 0 for k, v in race.items())
    mt = r.get('arrests_total_monthly_sum')
    if mt and abs(tot - mt) / mt > 0.05: notes['race_total_vs_monthly_total_mismatch_gt5pct'][ys] = {'race_sum': tot, 'monthly_total': mt}
    ratio = (tot / mt) if mt else None
    rflag = f'race_counts_cover_{round(ratio * 100)}pct_of_total_arrests' if ratio is not None and ratio < 0.95 else None
    pops = pep['state'].get(ys)
    for cat, slug in CAT.items():
        n = race.get(cat)
        if n is None: continue
        if slug == 'multiracial' and not n: continue
        if slug in ('asian', 'nhpi') and y < 2013 and not n: continue          # combined category era: no separate counts
        f = '; '.join(x for x in [cflag and f'{cflag} ({cov}% pop coverage)', rflag] if x) or None
        st_rows.append(mk('nea_cj_fbi_arrests_count', 'Arrests reported to FBI (all offenses) - count', 'criminal_justice', 'state', '31', STATE_NAME, slug, y, str(y),
                          n, 'count', 'arrest_count', SRC + ' /arrest/state/NE/all', f'{y}', RDEF['fbi'][slug], flag=f))
        if pops and slug in ('white', 'black', 'aian', 'asian', 'nhpi') and not (slug in ('asian', 'nhpi') and y < 2013):
            rate = n / pops[slug] * 1e5
            sup = cov is not None and cov < 80
            st_rows.append(mk('nea_cj_fbi_arrest_rate_per100k', 'Arrests per 100,000 residents of the same race (all offenses)', 'criminal_justice', 'state', '31', STATE_NAME, slug, y, str(y),
                              round(rate, 1), 'per_100k', 'arrest_rate_per_100k_race_pop', SRC + ' /arrest/state/NE/all; denominator Census PEP race-alone pop (Hispanics included)', f'{y}',
                              RDEF['fbi'][slug], num=n, den=pops[slug], suppressed=sup,
                              flag='; '.join(x for x in [cflag and f'{cflag} ({cov}% pop coverage)', rflag] if x) or None))
    # all-race benchmark = every race category reported (incl. Unknown / combined Asian-NHPI era) / total population
    n_all = sum(v or 0 for v in race.values())
    fa_ = '; '.join(x for x in [cflag and f'{cflag} ({cov}% pop coverage)', rflag] if x) or None
    st_rows.append(mk('nea_cj_fbi_arrests_count', 'Arrests reported to FBI (all offenses) - count', 'criminal_justice', 'state', '31', STATE_NAME, 'all', y, str(y),
                      n_all, 'count', 'arrest_count', SRC + ' /arrest/state/NE/all', f'{y}', RDEF['fbi']['all'], flag=fa_))
    if pops and pops.get('total'):
        st_rows.append(mk('nea_cj_fbi_arrest_rate_per100k', 'Arrests per 100,000 residents of the same race (all offenses)', 'criminal_justice', 'state', '31', STATE_NAME, 'all', y, str(y),
                          round(n_all / pops['total'] * 1e5, 1), 'per_100k', 'arrest_rate_per_100k_race_pop', SRC + ' /arrest/state/NE/all; denominator Census PEP total population', f'{y}',
                          RDEF['fbi']['all'], num=n_all, den=pops['total'], suppressed=(cov is not None and cov < 80), flag=fa_))
    # hate crime incident counts by bias category (race / ethnicity)
    hb = r.get('hate_bias') or {}
    for b, slug in BIAS.items():
        if b not in hb: continue
        n = hb[b]
        st_rows.append(mk('nea_cj_fbi_hate_crime_incidents_count', 'Hate crime incidents motivated by anti-race/ethnicity bias - count', 'criminal_justice', 'state', '31', STATE_NAME, slug, y, str(y),
                          n, 'count', 'hate_crime_incident_count', SRC + ' /hate-crime/state/NE (incident_section.bias)', f'{y}', 'targeted_group_bias_category',
                          flag='race_group_is_targeted_group_not_offender'))
        if pops and slug in ('white', 'black', 'aian', 'asian', 'nhpi'):
            st_rows.append(mk('nea_cj_fbi_hate_crime_incident_rate_per100k', 'Hate crime incidents per 100,000 residents of the targeted group', 'criminal_justice', 'state', '31', STATE_NAME, slug, y, str(y),
                              round(n / pops[slug] * 1e5, 2), 'per_100k', 'hate_crime_incident_rate_per_100k_group_pop', SRC + ' /hate-crime/state/NE; denominator Census PEP race alone', f'{y}',
                              'targeted_group_bias_category', num=n, den=pops[slug],
                              flag=('small_count_lt5' if n < 5 else None)))
OMAHA_GAP = {2021, 2022, 2023}   # Omaha PD (largest agency; ~40% of NE Black arrests) reported 0 arrests 2021-2022 and only Aug-Dec 2023 (NIBRS start 2023-08-01)
OMAHA_FLAG = 'omaha_pd_not_reporting_2021_to_jul2023_state_totals_incomplete'
for r_ in st_rows:
    if r_['year'] in OMAHA_GAP:
        r_['quality_flag'] = '; '.join(x for x in [r_.get('quality_flag'), OMAHA_FLAG] if x)
        suppress_keep_raw(r_, 'agency_not_reporting')           # counts AND rates: state totals exclude Omaha PD for 2021-Jul 2023
for r_ in st_rows:
    if r_['indicator_id'].startswith('nea_cj_fbi_arrest'):
        rr_ = fb[str(r_['year'])]; r_['agency_population_coverage_pct'] = rr_.get('coverage_pct_mean')
        m_ = rr_.get('arrests_total_monthly_sum'); t_ = sum((rr_.get('race') or {}).values())
        r_['race_report_completeness_pct'] = round(t_ / m_ * 100, 1) if m_ else None
check_unique(st_rows, 'fbi_state')
write_json('geo_indicators_criminal_justice_fbi_cde_state_2025.json', st_rows)

# ───────────────────────── 2. FBI CDE — county (agency aggregation, pooled 5-yr windows) ─────────────────────────
fa = json.loads((CACHE / 'fbi_agency.json').read_text(encoding='utf8'))
meta = fa['agencies']; WIN = {'2016-2020': range(2016, 2021), '2021-2025': range(2021, 2026)}
agg = collections.defaultdict(lambda: collections.defaultdict(lambda: collections.Counter()))
sextot = collections.defaultdict(lambda: collections.Counter()); racetot = collections.defaultdict(lambda: collections.Counter())
nag = collections.defaultdict(lambda: collections.Counter()); sheriff0 = collections.defaultdict(set)
excluded = collections.defaultdict(lambda: {'agencies': 0, 'arrests': 0})
for r in fa['results']:
    m = meta[r['ori']]; w = r['window']
    if 'err' in r or not r.get('race'): continue
    tot = sum(r['race'].values())
    if not m['fips']:
        excluded[w]['agencies'] += 1; excluded[w]['arrests'] += tot; continue
    f = m['fips']; nag[w][f] += 1
    sextot[w][f] += sum((r.get('sex') or {}).values()); racetot[w][f] += tot
    if m['type'] == 'County' and tot == 0: sheriff0[w].add(f)
    for cat, n in r['race'].items():
        if cat in CAT and n: agg[w][f][CAT[cat]] += n
        elif cat.startswith('Asian,') and n: agg[w][f]['asian_nhpi_combined'] += n
cty_rows = []
for w, yrs in WIN.items():
    end = max(yrs)
    for fips, name in county_names.items():
        cnt = agg[w].get(fips, collections.Counter())
        flagbits = []
        if fips in sheriff0[w]: flagbits.append('county_sheriff_reported_zero_arrests_possible_nonreporting')
        if nag[w].get(fips, 0) == 0: flagbits.append('no_single_county_agency_mapped')
        st_ = sextot[w].get(fips, 0); comp = (racetot[w].get(fips, 0) / st_) if st_ else None
        if comp is not None and comp < 0.9: flagbits.append(f'race_counts_cover_{round(comp * 100)}pct_of_total_arrests')
        if w == '2021-2025':
            late = [m_['name'] for m_ in meta.values() if m_['fips'] == fips and m_['nibrs_start_date'] and '2021-01-01' < m_['nibrs_start_date'] <= '2025-12-31']
            if late: flagbits.append('agency_nibrs_start_after_2021_possible_gap: ' + ', '.join(late))
        omaha_ = (fips == '31055' and w == '2021-2025')
        if omaha_: flagbits.append('omaha_pd_not_reporting_2021_to_jul2023_county_rates_suppressed')
        base_flag = '; '.join(flagbits) or None
        n_all = sum(cnt.values())
        cty_rows.append(mk('nea_cj_fbi_arrests_count_pooled5yr', 'Arrests reported by agencies in the county (all offenses), 5-year pooled - count', 'criminal_justice', 'county', fips, name,
                           'all', end, w, n_all, 'count', 'arrest_count_pooled_5yr', SRC + ' /arrest/agency/{ORI}/all aggregated to county', w, RDEF['fbi']['all'], flag=base_flag))
        if omaha_: suppress_keep_raw(cty_rows[-1], 'agency_not_reporting')
        py_all = sum(pep['county'][fips][str(y)]['total'] for y in yrs if str(y) in pep['county'].get(fips, {}) and 'total' in pep['county'][fips][str(y)])
        if py_all:
            va = n_all / py_all * 1e5; sup_a = (py_all / len(yrs)) < 100 or omaha_
            cty_rows.append(mk('nea_cj_fbi_arrest_rate_per100k_pooled5yr', 'Average annual arrests per 100,000 residents of the same race (all offenses), 5-year pooled',
                               'criminal_justice', 'county', fips, name, 'all', end, w, round(va, 1), 'per_100k', 'arrest_rate_per_100k_race_pop_pooled_5yr',
                               SRC + ' /arrest/agency/{ORI}/all aggregated to county; denominator Census PEP total person-years', w, RDEF['fbi']['all'],
                               num=n_all, den=round(py_all), suppressed=sup_a, flag='; '.join(x for x in [base_flag, 'omaha_pd_not_reporting_2021_to_jul2023_county_rates_suppressed' if omaha_ and False else None] if x) or None))
        for slug in ('white', 'black', 'aian', 'asian', 'nhpi', 'other'):
            n = cnt.get(slug, 0)
            cty_rows.append(mk('nea_cj_fbi_arrests_count_pooled5yr', 'Arrests reported by agencies in the county (all offenses), 5-year pooled - count', 'criminal_justice', 'county', fips, name,
                               slug, end, w, n, 'count', 'arrest_count_pooled_5yr', SRC + ' /arrest/agency/{ORI}/all aggregated to county', w, RDEF['fbi'][slug], flag=base_flag))
            if omaha_: suppress_keep_raw(cty_rows[-1], 'agency_not_reporting')
            if slug in ('white', 'black', 'aian', 'asian', 'nhpi'):
                pops = [pep['county'][fips][str(y)][slug] for y in yrs if str(y) in pep['county'].get(fips, {}) and slug in pep['county'][fips][str(y)]]
                py = sum(pops)
                avgpop = py / len(yrs)
                sup = avgpop < 100 or omaha_
                val = n / py * 1e5 if py else None
                f2 = '; '.join(x for x in [base_flag, 'denominator_lt100_avg_pop_suppressed' if sup else ('small_denominator_lt1000_unstable' if avgpop < 1000 else None)] if x) or None
                cty_rows.append(mk('nea_cj_fbi_arrest_rate_per100k_pooled5yr', 'Average annual arrests per 100,000 residents of the same race (all offenses), 5-year pooled',
                                   'criminal_justice', 'county', fips, name, slug, end, w, None if val is None else round(val, 1), 'per_100k', 'arrest_rate_per_100k_race_pop_pooled_5yr',
                                   SRC + ' /arrest/agency/{ORI}/all aggregated to county; denominator Census PEP person-years (race alone, Hispanics included)', w, RDEF['fbi'][slug],
                                   num=n, den=round(py), suppressed=sup or val is None, flag=f2))
check_unique(cty_rows, 'fbi_county')
write_json('geo_indicators_criminal_justice_fbi_cde_county_2025.json', cty_rows)
notes['county_multi_county_or_unmapped_agencies_excluded'] = dict(excluded)

# ───────────────────────── 3. Census decennial GQ (incarceration proxy) ─────────────────────────
SRCG = {'2010': 'Census 2010 SF1 PCT20/PCT20A-I (+P1/P3/P5 denominators)', '2020': 'Census 2020 DHC PCT19/PCT18A-I (+P1/P8/P9 denominators)'}
GQ_INDS = [('gq_adult_correctional', 'nea_cj_gq_adult_correctional', 'Residents of adult correctional facilities'),
           ('gq_juvenile', 'nea_cj_gq_juvenile_facility', 'Residents of juvenile facilities'),
           ('gq_institutionalized', 'nea_cj_gq_institutionalized', 'Residents of institutional group quarters (all types)')]
GQ_SLUGS = ['white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other', 'all']
def gq_build(dq, zcta=False):
    rows = []
    for yr, geos in dq.items():
        for gk, rec in geos.items():
            gtype, gid = gk.split(':')
            name = f'ZCTA5 {gid}' if zcta else (STATE_NAME if gtype == 'state' else county_names[gid])
            for race, x in rec.items():
                if race.startswith('_'): continue
                slug = 'white' if race == 'white_nh' else race
                if race == 'white': continue                 # canonical White = White alone NOT Hispanic ('white_nh')
                pop = x.get('pop') or 0
                for key_, ind, lab in GQ_INDS:
                    n = x.get(key_)
                    if n is None: continue
                    base = 'counted_at_facility_not_home_county' + ('; dp_noise_2020' if yr == '2020' else '')
                    rd = RDEF['census'].get(slug)
                    rows.append(mk(ind + '_count', lab + ' - count', 'criminal_justice', gtype, gid, name, slug, int(yr), yr, n, 'count', key_, SRCG[yr], yr, rd, flag=base))
                    sup = pop < 100
                    rate_ = (n / pop * 1e5) if pop else 0
                    artifact = '; rate_gt10pct_prison_location_artifact' if rate_ > 10000 else ''
                    rows.append(mk(ind + '_per100k', lab + ' per 100,000 residents of the same race', 'criminal_justice', gtype, gid, name, slug, int(yr),
                                   yr, round(n / pop * 1e5, 1) if pop else None, 'per_100k', key_ + '_per_100k_race_pop', SRCG[yr], yr, rd, num=n, den=pop,
                                   suppressed=sup or not pop, flag=base + ('; denominator_lt100_suppressed' if sup else '') + artifact))
                    if sup: rows[-1]['suppression_reason'] = 'zero_population' if not pop else 'low_n'
    return rows
dq = json.loads((CACHE / 'decennial_gq.json').read_text(encoding='utf8'))['data']
gq_rows = gq_build(dq)
# ZCTA file: complete grid (587 ZCTAs x 3 indicators x count/rate x 9 races x 2 years); cells the Census API did not return are SUPPRESSED, never dropped/zero-filled
xw_ = json.loads((OUT / 'geo_crosswalk.json').read_text(encoding='utf-8-sig'))
ZCTAS = sorted({r['geography_id'] for r in xw_ if r['geography_type'] == 'zcta'})
dqz = json.loads((CACHE / 'decennial_gq_zcta.json').read_text(encoding='utf8'))['data']
gqz_rows = gq_build(dqz, zcta=True)
have = {(r['indicator_id'], r['geography_id'], r['race_group'], r['year']) for r in gqz_rows}
for yr in ('2010', '2020'):
    for z in ZCTAS:
        for _, ind, lab in GQ_INDS:
            for sl in GQ_SLUGS:
                for sfx, unit, ml, ttl in (('_count', 'count', 'count', lab + ' - count'), ('_per100k', 'per_100k', 'rate', lab + ' per 100,000 residents of the same race')):
                    if (ind + sfx, z, sl, int(yr)) in have: continue
                    gqz_rows.append(mk(ind + sfx, ttl, 'criminal_justice', 'zcta', z, f'ZCTA5 {z}', sl, int(yr), yr, None, unit, ml + '_not_returned', SRCG[yr], yr,
                                       RDEF['census'].get(sl), suppressed=True, flag='zcta_not_in_decennial_geography_or_not_returned'))
                    gqz_rows[-1]['suppression_reason'] = 'api_no_estimate'
for r_ in gqz_rows:                                                    # lean ZCTA rows (constants live in the manifest / indicator metadata)
    for k_ in ('raceth', 'period', 'vintage', 'pulled_by', 'geo_code_long'): r_.pop(k_, None)
    r_['source'] = 'Census 2010 SF1' if r_['year'] == 2010 else 'Census 2020 DHC'
    fl_ = [f for f in (r_.get('quality_flag') or '').split('; ') if f and f not in ('counted_at_facility_not_home_county', 'dp_noise_2020', 'denominator_lt100_suppressed')]
    if r_.get('suppressed') and r_.get('suppression_reason'): fl_ = [f for f in fl_ if f.startswith('rate_gt10pct')]
    if fl_: r_['quality_flag'] = '; '.join(fl_)
    else: r_.pop('quality_flag', None)
check_unique(gq_rows, 'gq')
write_json('geo_indicators_criminal_justice_census_gq_2010_2020.json', gq_rows)
check_unique(gqz_rows, 'gq_zcta')
for _y in (2010, 2020): write_json(f'geo_indicators_criminal_justice_census_gq_zcta_{_y}.json', [r_ for r_ in gqz_rows if r_['year'] == _y])   # one file per census year: the 2010+2020 file was 28 MB, over the 25 MiB Cloudflare Pages per-file limit

# ───────────────────────── 4. ACS civic -> built by 07c_build_civic_acs_grid.py (grid-complete incl. places + ZCTAs) ─────────────────────────

# ───────────────────────── 5. CPS voting ─────────────────────────
cp = json.loads((CACHE / 'cps_voting.json').read_text(encoding='utf8'))
cps_rows = []
SRCC = 'Census CPS Voting & Registration Supplement (Nov), Nebraska microdata via Census API'
def cps(slug, x, y, period, kind, pooled=None):
    sup = x['n'] < 30
    etype = 'presidential' if (pooled or '').startswith('presidential') else ('midterm' if (pooled or '').startswith('midterm') else ('presidential' if y % 4 == 0 else 'midterm'))
    sfx = '' if not pooled else f'_pooled_{etype}'
    for meas, ind, lab in [('turnout', 'nea_civ_cps_voter_turnout' + sfx + '_pct', 'Voter turnout, citizens 18+'),
                           ('registered', 'nea_civ_cps_voter_registered' + sfx + '_pct', 'Registered to vote, citizens 18+')]:
        cps_rows.append(mk(ind, lab, 'civic', 'state', '31', STATE_NAME, slug, y, period, x[f'{meas}_pct'], 'percent', 'pct_' + meas, SRCC,
                           period, {'white': 'white_alone_not_hispanic', 'hispanic': 'hispanic_any_race'}.get(slug, f'{slug}_alone_any_ethnicity' if slug != 'all' else 'all_citizens_18plus'),
                           num=None, den=None, moe=None if sup else x[f'{meas}_moe95_approx'], suppressed=sup,
                           flag='n_lt30_suppressed' if sup else ('small_sample_n_lt100_moe_approx' if x['n'] < 100 else 'moe_approx_assumes_design_effect_2')))
        cps_rows[-1]['sample_n'] = x['n']
        if sup: cps_rows[-1]['suppression_reason'] = 'low_n'
for ys, d in cp['years'].items():
    if 'error' in d: continue
    for slug, x in d.items():
        if slug not in RLAB: continue
        cps(slug, x, int(ys), ys, 'annual')
for name, d in cp['pooled'].items():
    yrs = cp['pool_defs'][name]
    for slug, x in d.items():
        if slug not in RLAB: continue
        cps(slug, x, max(yrs), f'{min(yrs)}-{max(yrs)} pooled', 'pooled', pooled=name)
check_unique(cps_rows, 'cps')
write_json('geo_indicators_civic_cps_voting_2008_2024.json', cps_rows)

# sidecar manifest (provenance for every indicator_id)
_mp = MANIFEST_DIR / 'justice.json'; _m = json.loads(_mp.read_text(encoding='utf8')) if _mp.exists() else {'domain': 'justice_civic', 'sources': {}}
_reg = _m['sources'].get('indicator_registry', {}); _reg.update(REG); update_manifest('indicator_registry', _reg)   # merge: 07b/07c entries survive reruns
# notes for manifest
(MANIFEST_DIR / '_justice_build_notes.json').write_text(json.dumps(notes, indent=1), encoding='utf8')
print(json.dumps(notes, indent=1)[:1500])
for nm, rows in [('fbi_state', st_rows), ('fbi_county', cty_rows), ('gq', gq_rows), ('gq_zcta', gqz_rows), ('cps', cps_rows)]:
    print(nm, len(rows), 'suppressed', sum(r['suppressed'] for r in rows))
