"""stat-apidata-fixdata (justice family): coverage gap ledger. Reads the SERVED shards (public/data/geo_shards, read-only) and compares with what each
source publishes (source years recorded from the live probes in README of each package / the gap ledger notes).
Usage: python -I justice_gap_ledger.py <out_csv>"""
import csv, json, os, re, sys, collections
ROOT = 'C:/Users/meeha/Desktop/State of Black Nebraska/nebraska-equity-atlas'
OUT = sys.argv[1]
def shard(level, i):
    p = f'{ROOT}/public/data/geo_shards/{level}/{i}.json'
    return json.load(open(p, encoding='utf8')) if os.path.exists(p) else None
def served(level, i, pat):
    s = shard(level, i); d = collections.defaultdict(set)
    for r in s['rows']:
        iid = s['ind'][r[0]][0]
        if re.search(pat, iid):
            ex = (r[6] if len(r) > 6 and r[6] else {})
            if r[3] is None and not (r[4] and r[4] > 0): continue
            d[(iid, s['race'][r[1]][0])].add(ex.get('period') or str(r[2]))
    return d
COLS = ['series_id', 'indicator_id', 'source', 'geo_level', 'race', 'source_first_year', 'source_last_year', 'served_first_year', 'served_last_year', 'years_missing', 'reason_missing', 'obtainable', 'package', 'note']
rows = []
def add(**k): rows.append({c: k.get(c, '') for c in COLS})
def yrs(ps):
    ys = sorted({int(re.match(r'\d{4}', p).group()) if '-' not in p[:5] else int(p.split('-')[0]) for p in ps if re.match(r'\d{4}', p)})
    return ys
def span(missing):
    missing = sorted(missing)
    if not missing: return ''
    out = []; a = b = missing[0]
    for y in missing[1:]:
        if y == b + 1: b = y
        else: out.append(f'{a}-{b}' if a != b else str(a)); a = b = y
    out.append(f'{a}-{b}' if a != b else str(a)); return ';'.join(out)

# ---------- 1. FBI CDE state (arrests, offense, hate, SHR): target 2010..2025, source 1991..2025 (counts)
SRC_FBI = 'FBI CDE (cde.ucr.cjis.gov/LATEST) state'
st = served('state', '31', r'^nea_cj_fbi_')
fam = collections.defaultdict(list)
for (iid, race), ps in sorted(st.items()):
    ys = yrs(ps)
    is_rate = 'rate_per100k' in iid
    sf = 2010 if is_rate else 1991   # rates are derived with PEP race denominators from 2010 (2000-2009 intercensal exists; before the directive's 2010 floor)
    tgt = set(range(max(sf, 2010), 2026))
    miss = tgt - set(ys)
    reason = ''; obt = ''
    if miss:
        if race in ('asian', 'nhpi') and min(miss) >= 2010 and max(miss) <= 2012:
            reason, obt = 'boundary_change', 'no'
        else: reason, obt = 'not_pulled', 'yes'
    add(series_id=f'state:{iid}:{race}', indicator_id=iid, source=SRC_FBI, geo_level='state', race=race, source_first_year=1991 if not is_rate else 2010, source_last_year=2025,
        served_first_year=min(ys) if ys else '', served_last_year=max(ys) if ys else '', years_missing=span(miss), reason_missing=reason, obtainable=obt, package='',
        note=('CDE reports Asian and NHPI only as one combined category 1991-2012: cannot be split into canonical asian / nhpi; combined count is inside all' if reason == 'boundary_change' else ('served = every published year' if not miss else 'sparse series: the missing years are years where CDE reports 0 events for this group (the pipeline does not emit zero cells); obtainable as explicit zeros, NOT built (see README of the run)')))
add(series_id='state:fbi_all:2026ytd', indicator_id='nea_cj_fbi_* (all state series)', source=SRC_FBI, geo_level='state', race='all', source_first_year=1991, source_last_year='2026 (partial)', served_first_year=1991, served_last_year=2025,
    years_missing='2026', reason_missing='not_published', obtainable='no', package='', note='CDE serves Jan-Oct 2026 year-to-date only (population coverage 99.4% Jan falling to 42.7% Dec 2026); 2025 is the newest COMPLETE year (12 months, mean coverage 99.46%). A partial year must not be mixed with full years.')
# ---------- 2. FBI county pooled windows
SRC_C = 'FBI CDE /arrest|shr|hate-crime/agency/{ORI} aggregated to county'
d = served('county', '31055', r'^nea_cj_fbi_.*_pooled5yr$')
PK = lambda iid: ('fbi_county_shr_hate_pooled_back' if ('shr_' in iid or 'hate_' in iid) else ('fbi_county_arrests_pooled_back' if re.match(r'^nea_cj_fbi_arrest(s_count|_rate)_pooled5yr$', iid) else 'fbi_county_offense_pooled_back'))
for (iid, race), ps in sorted(d.items()):
    ys = yrs(ps); pk = PK(iid)
    comb = race in ('asian', 'nhpi') and pk != 'fbi_county_shr_hate_pooled_back'
    add(series_id=f'county:{iid}:{race}', indicator_id=iid, source=SRC_C, geo_level='county', race=race, source_first_year=1991, source_last_year=2025, served_first_year=min(ys), served_last_year=max(ys),
        years_missing='2010-2015 (windows 2006-2010, 2011-2015)', reason_missing='boundary_change' if comb else 'not_pulled', obtainable='no' if comb else 'yes', package='' if comb else pk,
        note=('arrests: Asian/NHPI published only as one combined category before 2013; windows 2006-2010 and 2011-2015 cannot be split (count is inside all)' if comb else ('SHR/hate: Asian value before 2013 may include Pacific Islanders (flagged in package)' if race in ('asian', 'nhpi') else 'windows continue the served 5-year scheme backwards; 2010 sits in window 2006-2010')))
add(series_id='county:fbi_all:hispanic_arrests', indicator_id='nea_cj_fbi_arrests_*_pooled5yr', source=SRC_C, geo_level='county', race='hispanic', source_first_year='', source_last_year='', served_first_year='', served_last_year='', years_missing='all', reason_missing='not_published', obtainable='no', package='', note='FBI arrest tables carry no ethnicity (Hispanic are inside White/Black/...); only SHR and hate-crime carry Hispanic')
add(series_id='place:fbi_agency_to_place', indicator_id='nea_cj_fbi_* (place level)', source=SRC_C, geo_level='place', race='all', source_first_year=1991, source_last_year=2025, served_first_year='', served_last_year='', years_missing='2010-2025', reason_missing='not_pulled', obtainable='manual', package='', note='FEASIBLE, report only: ~110 city/town police agencies in the CDE agency list map to places by name (e.g. Omaha PD NB0280200, Lincoln PD) with the same per-agency pulls; needs an agency-to-place crosswalk (sheriffs and tribal police are county/reservation based) and ACS place race denominators (PEP has no place x race); NOT built here')
for lv in ('tract', 'zcta'):
    add(series_id=f'{lv}:fbi', indicator_id='nea_cj_fbi_*', source=SRC_C, geo_level=lv, race='all', years_missing='all', reason_missing='not_published', obtainable='no', package='', note='FBI publishes agency-level data only; no tract or ZCTA geography')
# ---------- 3. BJS NPS / APS
SBJS = 'BJS National Prisoner Statistics (Prisoners in YYYY appendix race tables) / Annual Probation and Parole Surveys'
def bjs(kind, races, served_years, src_years, pk, missing_note):
    pass
bj = served('state', '31', r'^nea_cj_bjs_')
for (iid, race), ps in sorted(bj.items()):
    ys = yrs(ps)
    if 'prisoners' in iid:
        pubs = [2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023]; tgt = set(range(2010, 2026)); fix = {2015, 2016, 2017, 2021}
        miss = tgt - set(ys)
        add(series_id=f'state:{iid}:{race}', indicator_id=iid, source=SBJS, geo_level='state', race=race, source_first_year=2015, source_last_year=2023, served_first_year=min(ys), served_last_year=max(ys),
            years_missing=span(miss), reason_missing='not_published', obtainable='manual', package='bjs_state_back (2015,2016,2017,2021)',
            note='2015-2017 and 2021 delivered in package (rows exist for the cell); 2010-2014 state x race NPS counts are not in any downloadable BJS table (national only; state data = NPS microdata, ICPSR/NACJD or BJS CSAT, manual); 2024: BJS publication page is login-gated in this session (not retrievable); 2025 not yet published')
    else:
        miss = set(range(2010, 2026)) - set(ys)
        add(series_id=f'state:{iid}:{race}', indicator_id=iid, source=SBJS, geo_level='state', race=race, source_first_year=2010, source_last_year=2024, served_first_year=min(ys), served_last_year=max(ys),
            years_missing=span(miss), reason_missing='not_published', obtainable='manual', package='bjs_state_back (2010)',
            note='2010 delivered (Probation and Parole in the US 2010, App. Tables 7 and 17); 2011-2020 bundles (ppus11-ppus20) carry NO state x race table (verified: no Nebraska row with race columns); 2021-2024 served; 2025 not yet published. 2010 parole Other suppressed: Two-or-more not known (**)')
add(series_id='state:bjs_jail_by_race', indicator_id='(none)', source='BJS Annual Survey of Jails / Census of Jails', geo_level='state', race='all', years_missing='all', reason_missing='not_published', obtainable='manual', package='', note='BJS publishes jail race tables nationally only; county ASJ/COJ microdata need NACJD/ICPSR login. Vera county package (vera_county_jail) is the open alternative')
# ---------- 4. EAC EAVS
e = served('county', '31055', r'^nea_civ_eac_')
for (iid, race), ps in sorted(e.items()):
    ys = yrs(ps)
    add(series_id=f'county+state:{iid}', indicator_id=iid, source='EAC EAVS public release', geo_level='county (and state sum)', race=race, source_first_year=2004, source_last_year=2024, served_first_year=min(ys), served_last_year=max(ys),
        years_missing='2010', reason_missing='not_pulled', obtainable='yes', package='eac_eavs_2010', note='2010 delivered (93 counties + state sum). 2004-2008 EAVS exist (outside the 2010 floor). EAVS has no race dimension. 2026 EAVS not yet released (published mid-2027)')
# ---------- 5. Census CPS voting
c = served('state', '31', r'^nea_civ_cps_voter_(turnout|registered)_pct$')
for (iid, race), ps in sorted(c.items()):
    ys = yrs(ps)
    add(series_id=f'state:{iid}:{race}', indicator_id=iid, source='Census CPS Voting and Registration Supplement (Nov)', geo_level='state', race=race, source_first_year=1994, source_last_year=2024, served_first_year=min(ys), served_last_year=max(ys),
        years_missing='' if set(range(2010, 2025, 2)) <= set(ys) else span(set(range(2010, 2025, 2)) - set(ys)), reason_missing='', obtainable='', package='',
        note='every biennial supplement 2008-2024 served (2010, 2012, ..., 2024); Nov 2026 supplement is released about April 2027. Small-sample cells are suppressed (n under 100) by design; no county CPS estimate exists (sample too small)')
# ---------- 6. Decennial group quarters
g = served('state', '31', r'^nea_cj_gq_.*_count$')
for (iid, race), ps in sorted(g.items()):
    ys = yrs(ps)
    add(series_id=f'state+county+place+tract+zcta:{iid}:{race}', indicator_id=iid, source='Census 2010 SF1 PCT20 / 2020 DHC PCT19', geo_level='state/county/place/tract/zcta', race=race, source_first_year=2010, source_last_year=2020, served_first_year=min(ys), served_last_year=max(ys),
        years_missing='', reason_missing='', obtainable='', package='', note='decennial: only 2010 and 2020 exist for this table; both served at every level')
# ---------- 7. Opportunity Atlas
add(series_id='county:nea_cj_oa_incarceration_rate_p25_pct', indicator_id='nea_cj_oa_incarceration_rate_p25_pct', source='Opportunity Insights county_outcomes_simple.csv', geo_level='county', race='black;hispanic;white;all', source_first_year=2010, source_last_year=2010, served_first_year=2010, served_last_year=2010,
    years_missing='', reason_missing='', obtainable='', package='', note='single vintage (children born 1978-83, outcome 2010-04-01); county file publishes only these 4 groups (no Asian/AIAN); complete')
add(series_id='tract:nea_cj_oa_incarceration_rate_p25_pct', indicator_id='nea_cj_oa_incarceration_rate_p25_pct', source='Opportunity Insights tract_outcomes_simple.csv', geo_level='tract', race='black;hispanic;white;all', source_first_year=2010, source_last_year=2010, served_first_year='', served_last_year='', years_missing='2010', reason_missing='not_pulled', obtainable='yes', package='', note='tract-level file is published (keyless CSV) but not served; NOT REACHED in this run')
# ---------- 8. Vera
add(series_id='state:criminal_justice.jail_rate_per100k_race', indicator_id='criminal_justice.jail_rate_per100k_race', source='Vera Incarceration Trends v3.1', geo_level='state', race='black;white', source_first_year=1990, source_last_year=2023, served_first_year=2010, served_last_year=2023, years_missing='', reason_missing='stale_vintage', obtainable='yes', package='vera_jail_current (already delivered)', note='values replaced by package vera_jail_current; 2024 race rows not published by Vera (all-race only); other groups in rows_optional_additional_groups.json')
add(series_id='county:criminal_justice.jail_rate_per100k_race', indicator_id='criminal_justice.jail_rate_per100k_race', source='Vera Incarceration Trends v3.1 county file', geo_level='county', race='all;black;white;hispanic;aian;asian', source_first_year=1970, source_last_year=2023, served_first_year='', served_last_year='', years_missing='2010-2023', reason_missing='not_pulled', obtainable='yes', package='vera_county_jail', note='state-only today; county file delivered (2010-2023). Vera 2024: all-race only')
# ---------- 9. Stanford, Lincoln PD, ICPSR jails, NIBRS legacy
add(series_id='state:stop_count|search_rate', indicator_id='stop_count; search_rate', source='Stanford Open Policing Project (Nebraska statewide)', geo_level='state', race='white;black;hispanic;other(asian/PI)', source_first_year=2002, source_last_year=2016, served_first_year=2002, served_last_year=2016, years_missing='', reason_missing='', obtainable='', package='stanford_policing_race_relabel (delivered)', note='Stanford ends 2016 for Nebraska (file dated 2020-04-01); no newer public release; county column exists in the stop file (Douglas, Lancaster ...) but county stops are NOT served: not reached')
add(series_id='county:stanford_stops', indicator_id='(none)', source='Stanford Open Policing Project (Nebraska statewide, county_name column)', geo_level='county', race='white;black;hispanic;asian;other', source_first_year=2002, source_last_year=2016, served_first_year='', served_last_year='', years_missing='2010-2016', reason_missing='not_pulled', obtainable='yes', package='', note='NOT REACHED: 9.0M-row file already in cache (gate-scratch stanford_dl); county aggregation + search rate by race is straightforward')
add(series_id='place:lincoln_pd_stops', indicator_id='arrest_given_stop; nea_sj_traffic_stop_disparity_index', source='Lincoln PD / Nebraska Crime Commission traffic stop reports', geo_level='place/county', race='black;hispanic;white', source_first_year='', source_last_year='', served_first_year=2013, served_last_year=2026, years_missing='', reason_missing='not_published', obtainable='manual', package='', note='no machine-readable endpoint found (annual PDF reports only); served values unverified')
j = served('state', '31', r'^nea_cj_jail_')
add(series_id='state+county:nea_cj_jail_population_count', indicator_id='nea_cj_jail_population_count; nea_cj_jail_rate_per100k', source='BJS Census of Jails 2019 / Annual Survey of Jails (ICPSR 38323 etc.)', geo_level='state/county', race='all races', source_first_year=2019, source_last_year=2023, served_first_year=2019, served_last_year=2023, years_missing='2020', reason_missing='not_pulled', obtainable='manual', package='', note='served 2019-06-28 and midyear 2021-2023; ICPSR requires login; ASJ 2020 and 2024 not retrievable without NACJD account')
add(series_id='state:nea_sj_nibrs_arrests_*', indicator_id='nea_sj_nibrs_arrests_*; justice.arrests', source='FBI NIBRS (CDE bulk downloads)', geo_level='state', race='all races', source_first_year=2016, source_last_year=2025, served_first_year=2025, served_last_year=2025, years_missing='2016-2024', reason_missing='not_pulled', obtainable='manual', package='', note='legacy fold series without lineage (R8); the CDE arrests series nea_cj_fbi_arrests_* already cover 1991-2025; NIBRS offense-level bulk files are manual downloads')
add(series_id='county:fbi_pooled:served_windows_reporting_gaps', indicator_id='nea_cj_fbi_*_pooled5yr (served windows 2016-2020, 2021-2025)', source=SRC_C, geo_level='county', race='all', source_first_year=2016, source_last_year=2025, served_first_year=2016, served_last_year=2025,
    years_missing='months inside the window', reason_missing='suppressed', obtainable='no', package='', note='per-agency monthly CDE counts show whole months with 0 arrests inside SERVED windows (Omaha PD Jan-Apr+Jul 2017 -> Douglas 2016-2020 about 12% understated; Lincoln PD 4 months; Wayne PD all 5 years; Dodge/Colfax/Sheridan 2016-2020; Dodge/Butler/Dawson 2021-2025): the source does not hold the data; datawriter should flag/suppress by the 10% rule; list in justice-fbi-county-agency-zero-months.csv')
add(series_id='county:fbi_pooled_back:suppressed_windows', indicator_id='nea_cj_fbi_*_pooled5yr (new windows 2006-2010, 2011-2015)', source=SRC_C, geo_level='county', race='all', source_first_year=2006, source_last_year=2015, served_first_year='', served_last_year='', years_missing='24 county-windows suppressed in the packages', reason_missing='suppressed', obtainable='no', package='fbi_county_*_pooled_back (suppressed rows keep raw values)', note='counties where agencies reported no arrests for whole months/years (e.g. Thurston 2006-2015: Omaha and Winnebago Tribal; Wayne, Colfax, Furnas, Merrick, Richardson, Santee, Douglas 2011-2015 (Omaha PD 2015)); see package README')
w = csv.DictWriter(open(OUT, 'w', newline='', encoding='utf-8'), fieldnames=COLS); w.writeheader(); w.writerows(rows)
print(len(rows), 'ledger rows ->', OUT)
c = collections.Counter((r['reason_missing'], r['obtainable']) for r in rows); print(c)
