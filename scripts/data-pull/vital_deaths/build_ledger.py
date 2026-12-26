"""Build the coverage ledger for topic-vital-deaths: one row per measure x geography level x race group x year range (loaded rows are counted from the staged files;
everything else wanted by the brief is listed with its status and the reason).  Also writes the county-gap list (every Nebraska county with no published race-specific value).
Usage: python -I scripts/data-pull/vital_deaths/build_ledger.py <fix-reports dir>
"""
import collections, csv, glob, json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
DATA = os.path.join(ROOT, 'public', 'data')
OUT = sys.argv[1] if len(sys.argv) > 1 else os.getcwd()
meta = {}
for f in glob.glob(os.path.join(ROOT, 'scripts', 'data-pull', 'manifests', 'health_vital_deaths_*_indicator_metadata.json')):
    meta.update(json.load(open(f, encoding='utf-8')))
SRC_OF = lambda iid, r: (meta.get(iid) or {}).get('source') or r.get('source') or ''

rows = []
groups = collections.defaultdict(lambda: {'n': 0, 'sup': 0, 'years': set(), 'src': '', 'label': ''})
for fn in sorted(glob.glob(os.path.join(DATA, 'geo_indicators_health_vital_deaths_*.json'))):
    for r in json.load(open(fn, encoding='utf-8')):
        g = groups[(r['indicator_id'], r['geography_level'], r['race_group'])]
        g['label'] = r['indicator']; g['src'] = SRC_OF(r['indicator_id'], r)
        g['years'].add(str(r['year']))
        if r['suppressed']: g['sup'] += 1
        else: g['n'] += 1
        g['file'] = os.path.basename(fn)

def yr(ys):
    ys = sorted(ys, key=lambda s: (len(s), s))
    return ys[0] if len(ys) == 1 else f'{ys[0]} to {ys[-1]}'

for (iid, lvl, race), g in sorted(groups.items()):
    status = 'loaded' if g['sup'] == 0 else ('partially loaded' if g['n'] else 'suppressed')
    note = f"{g['file']}; {g['sup']} cell(s) suppressed or not estimated by the source" if g['sup'] else g['file']
    rows.append(['topic-vital-deaths', g['label'] + f' [{iid}]', lvl, race, yr(g['years']), status, g['n'], g['src'], note])

def gap(measure, lvl, race, years, status, src, note):
    rows.append(['topic-vital-deaths', measure, lvl, race, years, status, 0, src, note])

W = 'CDC WONDER web tool'
man = f'needs manual export: {W} state/county queries cannot use the API (national only); ingest script ready at scripts/data-pull/vital_deaths/wonder/'
for m in ['Leading causes of death (113 cause groups), deaths and age-adjusted rate', 'Heart disease, cancer, stroke, CLRD, unintentional injury, Alzheimer disease, diabetes, kidney disease, influenza and pneumonia, suicide, homicide deaths']:
    gap(m, 'state', 'all races and 6 race groups + Hispanic', '2018-2024', 'needs manual export', W, man)
    gap(m, 'county', 'all races; race pooled', '2018-2024 (pooled where single years suppress)', 'needs manual export', W, man)
for m in ['Alcohol-induced deaths', 'Drug-induced deaths (all drugs)', 'Deaths of despair (alcohol-induced + drug-induced + suicide)', 'Firearm deaths by race', 'Motor vehicle deaths by race', 'Suicide deaths by race', 'Homicide deaths by race']:
    gap(m, 'state', 'by race and Hispanic origin', '2018-2024', 'needs manual export', W, man)
    gap(m, 'county', 'all races (race pooled)', '2018-2024 pooled', 'needs manual export', W, man)
gap('Overdose deaths by drug type and race (opioids, fentanyl, stimulants)', 'state', 'by race', '2018-2024', 'needs manual export', W + '; CDC VSRR publishes drug-type counts for all races only', 'VSRR/NCHS drug-type counts are loaded for ALL races (nea_vital_vsrr_overdose_deaths_*); race detail needs the WONDER export')
gap('Age-adjusted death rate by sex and age group, state and county', 'state/county', 'all', '2018-2024', 'needs manual export', W, man)
gap('Years of potential life lost (YPLL) by race, cause', 'state/county', 'all', '2018-2023', 'needs manual export', 'CDC WISQARS (https://wisqars.cdc.gov): no public API; YPLL before 75 by county all races is loaded from County Health Rankings (nea_vital_chr_premature_death_trend)', 'manual WISQARS export')
gap('Life expectancy at birth by race, state (NCHS)', 'state', 'by race', '2018-2023', 'not publicly published', 'NCHS U.S. State Life Tables', 'NCHS state life tables are published by sex only; by race the site already serves the National Equity Atlas series nea_life_expectancy_20221216 and CHR county values')
gap('Life expectancy at birth by race, census tract', 'tract', 'by race', 'any', 'not publicly published', 'USALEEP', 'USALEEP publishes all races and sexes combined for 2010-2015 only (loaded); no race-specific tract life expectancy exists')
gap('Life expectancy at birth, census tract, newer than 2010-2015', 'tract', 'all', '2016+', 'not publicly published', 'USALEEP', 'NCHS has not released a newer small-area life expectancy product')
gap('Deaths by cause or race at place, ZIP code (ZCTA)', 'place / zcta', 'all', 'any', 'not publicly published', 'NCHS/NVSS', 'death records are not tabulated below county in any open source (CDC suppresses below county; census tract groups exist only for suicide/homicide/firearm/overdose via MIOV, loaded as tract_group ids)')
gap('Deaths by race at census tract (cause-specific)', 'tract', 'by race', 'any', 'not publicly published', 'NCHS/NVSS', 'no open source publishes race-specific deaths for tracts or tract groups')
gap('COVID-19 deaths by race, county', 'county', 'by race', '2020-2023', 'partially published', 'CDC NCHS k8wy-p9cg', 'only 10 Nebraska counties have a published distribution (shares, not counts) and Black shares exist for 2 counties; not loaded as counts (the source gives percent distributions of deaths, not counts or rates)')
gap('Deaths by race, weekly counts (all causes)', 'state', 'by race', '2014-2023', 'suppressed', 'CDC NCHS qfhf-uhaa', '13,678 of 18,252 Nebraska weekly cells (75%) are counts under 10; annual sums would be lower bounds, not loaded')
gap('Leading-cause counts: diabetes, Alzheimer, stroke, COVID-19, influenza and pneumonia, kidney disease (annual, state)', 'state', 'all', '2014-2022', 'suppressed', 'CDC NCHS weekly counts (3yf8-kanr, muzy-jte6)', 'weeks with 1-9 deaths are suppressed so the annual sum is a lower bound; cause counts for diabetes, stroke and others by race 2019-2022 are loaded from CDI (nea_vital_cdi_*)')
gap('NCHS leading causes of death 1999-2017 (existing cdc_mort_* series)', 'state', 'all', '1999-2017', 'loaded (existing)', 'NCHS bi63-dtpu (updated 2019-10-24, ends 2017)', 'supersession proposal: keep the 1999-2017 years clearly labelled; newer years come from WONDER (manual) and CDI (loaded 2019-2022 for diabetes, heart, stroke, COPD, liver, asthma, cancer)')
gap('KIDS COUNT child, teen and infant death counts by race', 'state', 'by race', '2004-2024', 'not reachable', 'Annie E. Casey KIDS COUNT Data Center', 'HTTP 403 Cloudflare challenge to automated requests (stat-apidata); bypass not permitted; existing kidscount_* series stay as loaded, nearly all cells suppressed')
gap('Nebraska DHHS vital statistics tables (county deaths by race)', 'county', 'by race', 'varies', 'restricted / manual', 'Nebraska DHHS Office of Vital Records', 'pages are script-rendered (no static data links); the Child Death Review Team annual report is a PDF: manual extraction only, not done')
gap('Infant and neonatal mortality, SUID, maternal and fetal deaths', 'state/county', 'by race', 'any', 'owned by topic-vital-births', 'NCHS natality / WONDER', 'births session owns natality, maternal and infant measures')
gap('Cancer deaths by site and race, county', 'county', 'by race', '2015-2021', 'owned by topic-cancer', 'State Cancer Profiles / U.S. Cancer Statistics', 'state-level cancer deaths by race are loaded here from CDI (all sites, breast, cervical, colorectal, lung, prostate); topic-cancer owns county detail and incidence')
gap('Heart disease and stroke death rates 35+, county, by race (existing health.heart_disease_mortality, stroke_mortality)', 'county', 'by race', '2014-2024', 'loaded (existing)', 'CDC Atlas', 'existing series; 382 All/White/Black 2022-2024 county rows listed by stat-apidata as missing from shards (stat-datawriter)')
gap('Heart disease, stroke, CVD, CHD, heart failure, hypertension-related CVD death rates 2000-2009 (county, race, age)', 'county', 'by race', '2000-2009', 'not yet pulled (available)', 'CDC Atlas (data.cdc.gov 7b9s-s8ck, uc9k-vc2j)', 'available in the same datasets; not loaded because the data are more than 15 years old and the file size (about 28 MB per 5 years); the pull script accepts a year range')
gap('Atlas CVD death rates by sex (Male/Female) and the Asian/Pacific Islander combined group', 'county', 'sex; API', '2010-2019', 'not yet pulled (available)', 'CDC Atlas', 'Asian/Pacific Islander is not a canonical race group; sex strata not loaded to limit ids')
gap('CDI crude death rates and age-group strata', 'state', 'all/age', '2019-2022', 'not yet pulled (available)', 'CDC CDI hksd-2xuw', 'crude rates are derivable from deaths and population; age strata not loaded (shard budget)')
gap('MIOV trailing-twelve-month rates', 'state/county/tract group', 'all', 'TTM to 2026-07', 'not yet pulled (available)', 'CDC MIOV', 'a moving window with a different date range per measure; calendar years are loaded')
gap('Smoking-attributable mortality, potentially excess deaths (state)', 'state', 'sex/age', '2005-2014', 'not yet pulled (available, stale)', 'CDC SAMMEC 4yyu-3s69; NCHS vdpk-qzpr', 'tobacco and benchmark-excess measures; vintages end 2009-2019 / 2014')
gap('Motor vehicle crash deaths by race', 'state/county', 'by race', '2022-2023', 'suppressed', 'NHTSA FARS race.csv', 'race of the deceased is collected only from 2022 and is Unknown for about a third of Nebraska deaths')

hdr = ['topic', 'measure', 'geography_level', 'race_group', 'year_range', 'status', 'n_cells', 'source', 'note']
os.makedirs(OUT, exist_ok=True)
with open(os.path.join(OUT, 'coverage-ledger-vital-deaths.csv'), 'w', encoding='utf-8', newline='') as f:
    w = csv.writer(f); w.writerow(hdr); w.writerows(rows)
print('ledger rows', len(rows), 'loaded groups', len(groups))

# ---- county gaps: counties with no non-suppressed race-specific CHR / Atlas value
cw = {x['geography_id']: x['name'] for x in json.load(open(os.path.join(DATA, 'geo_crosswalk.json'), encoding='utf-8-sig')) if x['geography_type'] == 'county'}
rural = {}
rp = os.path.join(DATA, 'geo_rural_classification.json')
if os.path.exists(rp):
    try:
        d = json.load(open(rp, encoding='utf-8-sig'))
        for gid, x in d['counties'].items():
            rural[gid] = f"RUCC {x.get('rucc2023')} ({x.get('rucc2023_desc')})"
    except Exception:
        pass
have = collections.defaultdict(set)
for fn in glob.glob(os.path.join(DATA, 'geo_indicators_health_vital_deaths_chr_county_2025.json')) + glob.glob(os.path.join(DATA, 'geo_indicators_health_vital_deaths_atlas_cvd_county_*.json')):
    for r in json.load(open(fn, encoding='utf-8')):
        if r['geography_level'] == 'county' and not r['suppressed']:
            have[(r['indicator_id'], r['race_group'])].add(r['geography_id'])
# existing served CHR cells (fold file) also count as published values
for r in json.load(open(os.path.join(DATA, 'geo_indicators_fold_health.json'), encoding='utf-8')):
    if str(r.get('indicator_id', '')).startswith('nea_health_chr_') and r.get('geography_level') == 'county':
        have[(r['indicator_id'], r.get('race_group'))].add(str(r['geography_id']))
out = []
for (iid, race), s in sorted(have.items()):
    if not iid.startswith(('nea_health_chr_', 'nea_vital_atlas_')):
        continue
    for gid, nm in sorted(cw.items()):
        if gid not in s:
            out.append([iid, race, gid, nm, rural.get(gid, 'n/a (geo_rural_classification.json not present)' if not rural else ''), 'no published race-specific value (source suppresses or does not publish: too few deaths or residents)'])
with open(os.path.join(OUT, 'coverage-ledger-vital-deaths-county-gaps.csv'), 'w', encoding='utf-8', newline='') as f:
    w = csv.writer(f); w.writerow(['indicator_id', 'race_group', 'county_fips', 'county', 'rural_class', 'reason']); w.writerows(out)
print('county gap rows', len(out))
