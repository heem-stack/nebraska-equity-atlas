"""ICPSR/NACJD jail populations by race, Nebraska counties + state (BJS Census of Jails 2019 DS2; Annual Survey of Jails 2021/2022/2023 DS1).
Inputs (user-accepted ICPSR Terms of Use; raw files stay in the git-ignored cache and are NEVER redistributed; only derived county/state aggregates are written):
  38323 Census of Jails 2019 DS2 reporting-unit public-use | 38573 ASJ 2021 DS1 public-use | 38900 ASJ 2022 DS1 | 39202 ASJ 2023 DS1
Race: jail forms ask White/Black/Asian/AIAN/NHPI/Two+ 'not of Hispanic origin' + 'Hispanic or Latino' -> mutually exclusive = site scheme (non-Hispanic race + Hispanic any race). RACEDK -> Unknown.
County value = persons confined (reference day) in jail reporting units LOCATED in the county, as reported/imputed in the file (unweighted: the survey weight stands in for unsampled jails, not this one).
State value = survey-weighted estimate (sum FINALWT x count) -- an estimate, no variance published in the public file.
Counties with no jail (2019 census) or no sampled jail (ASJ years) are explicit suppressed rows (api_no_estimate), never zero-filled.
Disclosure rule: where a county's total confined < 10, race-specific cells are suppressed (low_n) with the raw count dropped.  Rate = count per 100,000 county residents of the same race (ACS 5-yr B03002 ending that year; all ages); denominators < 100 -> low_n.
Imputation flags (0 reported, 1 respondent estimate, 2 adjusted for consistency, 3 item imputed, 4 unit imputed) are summarised in quality_flag.
Output (staged in .cache/justice/staged until wiring's wave is clear): geo_indicators_criminal_justice_icpsr_jails_2019_2023.json"""
import sys, csv, glob, hashlib, collections, zipfile
sys.path.insert(0, __import__('os').path.dirname(__file__))
import _jcommon
from _jcommon import *

ICP = CACHE / 'icpsr'
STAGED = CACHE / 'staged'; STAGED.mkdir(exist_ok=True)
_jcommon.OUT = STAGED                      # write_json() writes to the module-level OUT; stage first, copy to public/data only after wiring's go
PULLED = now_iso(); ck = key('CENSUS_API_KEY')
SRC = {2019: ('38323', '38323_ds2/ICPSR_38323/DS0002/38323-0002-Data.tsv', 'Census of Jails, 2019 (ICPSR 38323, DS2 Reporting Unit Level Public-Use Data)', '2019-06-28', 'census'),
       2021: ('38573', '38573_data/ICPSR_38573/DS0001/38573-0001-Data.tsv', 'Annual Survey of Jails, 2021 (ICPSR 38573, DS1 Public-Use)', 'midyear 2021', 'sample'),
       2022: ('38900', '38900_data/ICPSR_38900/DS0001/38900-0001-Data.tsv', 'Annual Survey of Jails, 2022 (ICPSR 38900, DS1)', 'midyear 2022', 'sample'),
       2023: ('39202', '39202_data/ICPSR_39202/DS0001/39202-0001-Data.tsv', 'Annual Survey of Jails, 2023 (ICPSR 39202, DS1)', 'midyear 2023', 'sample')}
RACECOL = {'white': 'WHITE', 'black': 'BLACK', 'hispanic': 'HISP', 'aian': 'AIAN', 'asian': 'ASIAN', 'nhpi': 'NHOPI', 'multiracial': 'TWORACE', 'other': 'OTHERRACE', 'unknown': 'RACEDK', 'all': 'RACETOTAL'}
RL = {'all': ('00', 'All'), 'white': ('01', 'White'), 'black': ('02', 'Black'), 'hispanic': ('03', 'Hispanic/Latino'), 'asian': ('04', 'Asian'), 'aian': ('05', 'American Indian/Alaska Native'),
      'nhpi': ('06', 'Native Hawaiian/Pacific Islander'), 'multiracial': ('07', 'Multiracial'), 'other': ('08', 'Other'), 'unknown': ('08', 'Unknown')}
B03 = {'all': 'B03002_001E', 'white': 'B03002_003E', 'black': 'B03002_004E', 'aian': 'B03002_005E', 'asian': 'B03002_006E', 'nhpi': 'B03002_007E', 'other': 'B03002_008E', 'multiracial': 'B03002_009E', 'hispanic': 'B03002_012E'}
CITE = {'38323': 'United States Department of Justice. Office of Justice Programs. Bureau of Justice Statistics. Census of Jails, 2019. ICPSR38323-v1. Ann Arbor, MI: ICPSR, 2021.',
        '38573': 'United States Department of Justice. Office of Justice Programs. Bureau of Justice Statistics. Annual Survey of Jails, 2021. ICPSR38573-v2. Ann Arbor, MI: ICPSR, 2023.',
        '38900': 'United States Department of Justice. Office of Justice Programs. Bureau of Justice Statistics. Annual Survey of Jails, 2022. ICPSR38900-v1. Ann Arbor, MI: ICPSR, 2023.',
        '39202': 'United States Department of Justice. Office of Justice Programs. Bureau of Justice Statistics. Annual Survey of Jails, 2023. ICPSR39202-v1. Ann Arbor, MI: ICPSR, 2025.'}

def acs(year):
    """county + state race populations, ACS 5-year B03002 (vintage = year)."""
    cols = ','.join(['NAME'] + list(B03.values()))
    out = {}
    for geo in ('county:*&in=state:31', 'state:31'):
        if geo.startswith('county'):
            rows = get(f'https://api.census.gov/data/{year}/acs/acs5', params={'get': cols, 'for': 'county:*', 'in': 'state:31'}, secret_param=('key', ck), timeout=120)
        else:
            rows = get(f'https://api.census.gov/data/{year}/acs/acs5', params={'get': cols, 'for': 'state:31'}, secret_param=('key', ck), timeout=120)
        ix = {h: i for i, h in enumerate(rows[0])}
        for r in rows[1:]:
            gid = '31' if 'county' not in ix else '31' + r[ix['county']]
            out[gid] = {'name': 'Nebraska' if gid == '31' else r[ix['NAME']].split(',')[0], **{g: int(r[ix[c]]) for g, c in B03.items()}}
    return out

def num(s):
    try: v = float(s)
    except Exception: return None
    return int(v) if v >= 0 else None                     # -1 / -9 etc. = not applicable / missing

def flagsum(fl):
    f = set(fl)
    t = []
    if 1 in f: t.append('respondent_estimate')
    if f & {2, 3, 4}: t.append('imputed_or_adjusted')
    return ';'.join(t)

rows_out = []; REG = {}; SUMMARY = {}
IND = {'count': ('nea_cj_jail_population_count', 'Persons confined in county jail(s) on the survey reference day - count', 'count'),
       'rate': ('nea_cj_jail_rate_per100k', 'Persons confined in county jail(s) per 100,000 county residents of the same race', 'per_100k')}
def reg(ind, lab, unit):
    REG[ind] = {'label': lab, 'domain': 'criminal_justice', 'unit': unit, 'source': 'BJS Census of Jails 2019 / Annual Survey of Jails 2021-2023 via ICPSR/NACJD (public-use)', 'pulled_at': PULLED, 'race_definitions': {}}

def emit(kind, geo, gname, slug, year, value, suppressed_reason=None, num_=None, den_=None, flag='', src='', period='', vintage=''):
    ind, lab, unit = IND[kind]; reg(ind, lab, unit)
    code, rl = RL[slug]
    level = 'state' if geo == '31' else 'county'
    r = {'indicator_id': ind, 'indicator': lab, 'domain': 'criminal_justice', 'geo_type': level, 'geography_level': level, 'geography_id': geo, 'geo_code_long': geo, 'geography_name': gname,
         'race_group': slug, 'raceth': code, 'raceth_label': rl, 'year': year, 'period': period, 'value': None if suppressed_reason else value, 'unit': unit,
         'suppressed': bool(suppressed_reason), 'source': src, 'vintage': vintage, 'pulled_by': 'data-gap-justice'}
    if num_ is not None and not (suppressed_reason == 'low_n' and kind == 'count'): r['numerator'] = num_
    if den_ is not None: r['denominator'] = den_
    if flag: r['quality_flag'] = flag
    if suppressed_reason: r['suppression_reason'] = suppressed_reason
    rows_out.append(r)

for year, (study, rel, title, ref, design) in sorted(SRC.items()):
    p = ICP / rel
    if not p.exists():
        print(f'SKIP {year}: {p.name} not downloaded yet'); continue
    rd = csv.DictReader(open(p, encoding='latin-1'), delimiter='\t')
    ne = [x for x in rd if x['STATEFIPS'].strip() == '31']
    den = acs(year); src = f'BJS via ICPSR/NACJD: {title}'; vint = f'{ref}; denominators ACS {year-4}-{year} 5-year B03002'
    by_cty = collections.defaultdict(list)
    for x in ne: by_cty[x['CNTYFIPS'].strip()].append(x)
    SUMMARY[year] = {'units': len(ne), 'counties_with_jail': len(by_cty), 'sha256_zip': None}
    for geo, d in sorted(den.items()):
        gname = d['name']
        if geo == '31':
            for slug in RACECOL:
                col = RACECOL[slug]; vals = [(num(x[col]), float(x['FINALWT'])) for x in ne]
                if any(v is None for v, _ in vals): est = None
                else: est = int(round(sum(v * w for v, w in vals)))
                fl = [int(x[col + '_FLAG']) for x in ne if x.get(col + '_FLAG', '').lstrip('-').isdigit()]
                qf = ('survey_weighted_state_estimate_no_variance' if design == 'sample' else 'census_weighted_for_unit_nonresponse') + (';' + flagsum(fl) if flagsum(fl) else '')
                emit('count', '31', gname, slug, year, est, None if est is not None else 'api_no_estimate', flag=qf, src=src, period=ref, vintage=vint)
                if slug not in ('unknown',) :
                    pop = d.get(slug)
                    if est is None or pop is None: emit('rate', '31', gname, slug, year, None, 'api_no_estimate', flag=qf, src=src, period=ref, vintage=vint)
                    elif pop < 100: emit('rate', '31', gname, slug, year, None, 'low_n', num_=est, den_=pop, flag=qf, src=src, period=ref, vintage=vint)
                    else: emit('rate', '31', gname, slug, year, round(est / pop * 1e5, 1), num_=est, den_=pop, flag=qf + ';all_ages_denominator', src=src, period=ref, vintage=vint)
            continue
        units = by_cty.get(geo, [])
        for slug in RACECOL:
            if not units:
                why = 'no_jail_facility_in_county_in_census' if design == 'census' else 'county_jail_not_in_asj_sample'
                emit('count', geo, gname, slug, year, None, 'api_no_estimate', flag=why, src=src, period=ref, vintage=vint)
                if slug != 'unknown': emit('rate', geo, gname, slug, year, None, 'api_no_estimate', flag=why, src=src, period=ref, vintage=vint)
                continue
            col = RACECOL[slug]; vs = [num(x[col]) for x in units]
            tot = sum(num(x['RACETOTAL']) or 0 for x in units)
            fl = [int(x[col + '_FLAG']) for x in units if x.get(col + '_FLAG', '').lstrip('-').isdigit()]
            qf = ('jails_in_county=%d' % len(units)) + (';' + flagsum(fl) if flagsum(fl) else '') + (';county_value_unweighted_reported_in_sampled_jails_only' if design == 'sample' else '')
            if any(v is None for v in vs):
                emit('count', geo, gname, slug, year, None, 'api_no_estimate', flag=qf, src=src, period=ref, vintage=vint)
                if slug != 'unknown': emit('rate', geo, gname, slug, year, None, 'api_no_estimate', flag=qf, src=src, period=ref, vintage=vint)
                continue
            v = sum(vs)
            if slug != 'all' and tot < 10:                                   # disclosure rule: small facility, race-specific cells withheld (raw dropped)
                emit('count', geo, gname, slug, year, None, 'low_n', flag=qf + ';county_total_confined_lt10_disclosure_suppression', src=src, period=ref, vintage=vint)
                if slug != 'unknown': emit('rate', geo, gname, slug, year, None, 'low_n', flag=qf + ';county_total_confined_lt10_disclosure_suppression', src=src, period=ref, vintage=vint)
                continue
            emit('count', geo, gname, slug, year, v, flag=qf, src=src, period=ref, vintage=vint)
            if slug == 'unknown': continue
            pop = d.get(slug)
            if pop is None: emit('rate', geo, gname, slug, year, None, 'api_no_estimate', flag=qf, src=src, period=ref, vintage=vint)
            elif pop < 100: emit('rate', geo, gname, slug, year, None, 'low_n', num_=v, den_=pop, flag=qf + ';denominator_lt100', src=src, period=ref, vintage=vint)
            else: emit('rate', geo, gname, slug, year, round(v / pop * 1e5, 1), num_=v, den_=pop, flag=qf + ';all_ages_denominator;residents_may_be_held_in_other_counties' + (';small_count_lt20_unstable' if v < 20 else ''), src=src, period=ref, vintage=vint)

c = collections.Counter((r['indicator_id'], r['geography_id'], r['race_group'], r['raceth_label'], r['year']) for r in rows_out)
assert not [k for k, v in c.items() if v > 1], [k for k, v in c.items() if v > 1][:3]
NAME = 'geo_indicators_criminal_justice_icpsr_jails_2019_2023.json'
write_json(NAME, rows_out)
print(len(rows_out), 'rows; years', sorted({r['year'] for r in rows_out}), collections.Counter(r.get('suppression_reason') for r in rows_out))
print('state counts', {(r['race_group'], r['year']): r['value'] for r in rows_out if r['indicator_id'] == IND['count'][0] and r['geography_id'] == '31' and r['race_group'] in ('all', 'black')})
print('Douglas black rate', {r['year']: r['value'] for r in rows_out if r['indicator_id'] == IND['rate'][0] and r['geography_id'] == '31055' and r['race_group'] == 'black'})
mp = MANIFEST_DIR / 'justice.json'; m = json.loads(mp.read_text(encoding='utf8'))
reg_ = m['sources'].get('indicator_registry', {}); reg_.update(REG); m['sources']['indicator_registry'] = reg_
m['sources']['icpsr_jails'] = {'source': 'BJS Census of Jails 2019 and Annual Survey of Jails 2021-2023 via ICPSR/NACJD (user-accepted Terms of Use; raw files kept in git-ignored cache, not redistributed)',
    'citations': [CITE[s[0]] for s in SRC.values()], 'terms': 'https://www.icpsr.umich.edu/web/NACJD/ (ICPSR Terms of Use: use for research/statistical purposes only; no identification of research subjects; cite the data; no redistribution of the raw files)',
    'pulled_at': PULLED, 'files': [NAME], 'script': '24_icpsr_jails.py', 'years_built': sorted({r['year'] for r in rows_out}),
    'known_limits': ['Census of Jails 2019 covers all jails; ASJ 2021-2023 is a national SAMPLE: county rows exist only for counties whose jail was sampled (others are suppressed api_no_estimate).',
                     'County value = unweighted reported/imputed count in the sampled jail(s) in that county; state value = survey-weighted estimate with no published variance.',
                     'Counts are persons confined on a single reference day (midyear), not annual admissions; residents may be held in another county, so the per-100k rate is a location-based indicator.',
                     'Where a county jail held fewer than 10 people in total, race-specific cells are suppressed (disclosure rule).',
                     'Public-use files only; restricted-use files (38323 DS3, 38573 DS2) were never requested.']}
mp.write_text(json.dumps(m, indent=1, ensure_ascii=False), encoding='utf8')
