"""Coverage ledger for the CANCER topic: one row per measure family x geography level x race group x year range (published vs suppressed cells
counted from the staged files), plus hand-curated rows for everything that is not loaded (not publicly published / restricted / manual export).
Writes fix-reports/coverage-ledger-cancer.csv and coverage-ledger-cancer-rural-gaps.csv (rural counties with no published race-specific value)."""
import collections, csv, json, os, re
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
OUT = os.path.join(ROOT, 'public', 'data')
FR = r'C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports'
def load(fn): return json.load(open(os.path.join(OUT, fn), encoding='utf-8'))
def family(iid):
    m = re.match(r'cancer\.(\w+?)\.', iid)
    f = m.group(1) if m else iid
    return {'incidence_rate': 'Incidence rate (age-adjusted), single year', 'incidence_rate_5yr': 'Incidence rate (age-adjusted), 5-year pooled',
            'incidence_count_5yr': 'New cases, 5-year total', 'mortality_rate': 'Death rate (age-adjusted), single year',
            'mortality_rate_5yr': 'Death rate (age-adjusted), 5-year pooled', 'mortality_count_5yr': 'Deaths, 5-year total'}.get(f) or (
        'Late-stage share (regional + distant), derived from counts' if f == 'late_stage_pct' else 'Stage at diagnosis: percent ' + f.replace('stage_', '').replace('_pct', '').replace('_', ' '))
rows = collections.defaultdict(lambda: [0, 0, set()])
SRC = {'c500': 'CDC 500 Cities 2016-2019 releases (Omaha, Lincoln)', 'brfss10': 'BRFSS Prevalence Data (2010 and prior), data.cdc.gov y4ft-s73h', 'uscs': 'CDC USCS data visualizations API (NPCR + SEER; NVSS deaths)', 'places': 'CDC PLACES 2020-2023 releases (data.cdc.gov)'}
def add(fn, kind):
    for r in load(fn):
        if kind == 'brfss10':
            fam = 'BRFSS 2010: ' + r['indicator'].rsplit(' (', 2)[0]
        elif kind == 'c500':
            fam = '500 Cities (Omaha, Lincoln): ' + r['indicator'][:-4]
        elif kind == 'places':
            fam = {'places_cervical_crude_pct': 'PLACES cervical cancer screening (women 21-65)', 'places_mammouse_crude_pct': 'PLACES mammography use (women 50-74), earlier data years',
                   'places_cancer_nonskin_crude_pct': 'PLACES cancer excluding skin (adults), 2018-2021 definition',
                   'places_colon_screen_50_75_crude_pct': 'PLACES FOBT/sigmoidoscopy/colonoscopy 50-75, 2018-2020 definition'}[r['indicator_id']]
        else:
            fam = family(r['indicator_id'])
        yr = str(r['year'])
        yrange = yr if '-' in yr else 'annual'
        k = (fam, r['geography_level'], r['race_group'], yrange if kind == 'uscs' and '-' in yr else ('annual single years' if kind == 'uscs' else {'c500': 'data years 2014-2017', 'brfss10': '2010'}.get(kind, 'data years 2018-2021')), kind)
        c = rows[k]
        c[1 if r['suppressed'] else 0] += 1
        c[2].add(r['indicator_id'])
for fn in ('geo_indicators_cancer_uscs_incidence.json', 'geo_indicators_cancer_uscs_mortality.json', 'geo_indicators_cancer_uscs_stage.json',
           'geo_indicators_cancer_uscs_incidence_suppressed.json', 'geo_indicators_cancer_uscs_mortality_suppressed.json', 'geo_indicators_cancer_uscs_stage_suppressed.json'):
    add(fn, 'uscs')
for lv in ('county', 'place', 'tract', 'zcta'):
    add(f'geo_indicators_cancer_places_{lv}_2018_2021.json', 'places')
add('geo_indicators_cancer_500cities_place_2014_2017.json', 'c500')
add('geo_indicators_cancer_brfss_2010.json', 'brfss10')
out = []
for (fam, lv, race, yrange, kind), (p, s, ids) in sorted(rows.items()):
    st = 'loaded' if p and not s else ('partially loaded' if p else 'suppressed')
    note = ''
    if s and 'count' in fam.lower() or fam.startswith('New cases') or fam.startswith('Deaths'):
        note = 'suppressed count rows not staged (implied by the suppressed rate cell); '
    if race == 'asian' and 'Incidence' in fam or (race == 'asian' and fam.startswith('New cases')) or (race == 'asian' and fam.startswith('Stage')) or (race == 'asian' and fam.startswith('Late')):
        note += 'Asian = Asian and Pacific Islander combined (source does not separate); '
    if lv == 'county' and kind == 'uscs': note += 'source suppresses cells with fewer than 16 cases; rural counties are mostly suppressed for race-specific cells; '
    out.append([fam, 'cancer', lv, race, yrange, st, p, s, len(ids), SRC[kind], note.strip('; ')])
manual = [
 ['Incidence/mortality by site below county (place, ZIP/ZCTA, tract)', 'cancer', 'place/zcta/tract', 'all', 'any', 'not publicly published', 0, 0, 0, 'USCS / NPCR / SEER / State Cancer Profiles / Nebraska Cancer Registry', 'No permitted source publishes cancer incidence or mortality below county: registries suppress small areas; PLACES (modeled, all races) is the only sub-county cancer series (prevalence + screening).'],
 ['Incidence / mortality / stage by race at county for rural counties', 'cancer', 'county', 'black/aian/asian/hispanic/nhpi', '5-year pool', 'suppressed', 0, 0, 0, 'USCS', 'See coverage-ledger-cancer-rural-gaps.csv: counties with no published race-specific value; USCS has no coarser pooled-by-region series, state value is the only fallback (age-adjusted rates cannot be pooled from counts and populations).'],
 ['Stage at diagnosis by county', 'cancer', 'county', 'all', '2019-2023', 'not publicly published', 0, 0, 0, 'USCS (state only); State Cancer Profiles publishes county late-stage share but forbids automated access (robots.txt)', 'Manual export of State Cancer Profiles tables can be ingested with scripts/data-pull/cancer/ingest_scp_export.py.'],
 ['Age-specific incidence/mortality rates for Nebraska', 'cancer', 'state', 'all', '2023/2019-2023', 'not publicly published', 0, 0, 0, 'USCS Explore_*_byAge', 'Payload contains national (GeoLocationID 1) rows only.'],
 ['Stage at diagnosis by age group for Nebraska', 'cancer', 'state', 'all', '2019-2023', 'partially loaded', 0, 0, 0, 'USCS', 'Published for female breast only (8 age bands); staged as late_stage_pct age ids for breast; other sites: all ages only.'],
 ['Stage at diagnosis: testis and leukemia', 'cancer', 'state', 'all', '2019-2023', 'not publicly published', 0, 0, 0, 'USCS Stage_byState', 'Testis returns an empty payload; leukemia HTTP 500 (hematologic cancers are not staged).'],
 ['Cancer survival (relative survival) for Nebraska', 'cancer', 'state', 'all', 'any', 'not publicly published', 0, 0, 0, 'USCS Survival_byState / NCI SEER*Explorer', 'Nebraska is not among the 40 jurisdictions in the USCS survival payload (survival needs registry follow-up linkage); SEER*Explorer covers SEER registries only (Nebraska is not a SEER registry; its API also needs a key the project does not hold).'],
 ['Cancer survivors / limited-duration prevalence for Nebraska', 'cancer', 'state', 'all', 'any', 'not publicly published', 0, 0, 0, 'USCS PrevalencebyState', 'Nebraska absent from the 40-state payload. BRFSS self-reported survivor prevalence (ever told cancer) is already loaded at state level by race.'],
 ['Childhood cancer (0-19) incidence/mortality for Nebraska', 'cancer', 'state', 'all', 'any', 'not yet pulled', 0, 0, 0, 'USCS Childhood_Cancers_State_*', 'Payloads exist; not staged in this pass (small counts, would be almost entirely suppressed for race detail).'],
 ['Rural vs urban cancer rates for Nebraska', 'cancer', 'state', 'all', 'any', 'not publicly published', 0, 0, 0, 'USCS Explore_*_RuralUrban', 'National rows only.'],
 ['Hispanic ethnicity combined with race at county incidence', 'cancer', 'county', 'hispanic', '5-year pool', 'partially loaded', 0, 0, 0, 'USCS', 'Hispanic (any race) rates are published where >=16 cases.'],
 ['NHPI incidence (separate from Asian)', 'cancer', 'state', 'nhpi', 'any', 'not publicly published', 0, 0, 0, 'USCS', 'Incidence combines Asian and Pacific Islander; only mortality separates NHPI (state: suppressed).'],
 ['County rolling 5-year windows before 2019-2023 (incidence) / 2020-2024 (deaths)', 'cancer', 'county', 'all/race', '2006-2010 .. 2018-2022', 'not publicly published', 0, 0, 0, 'USCS payloads hold only the latest single year and the latest 5-year pool for counties; earlier USCS releases are archived on cdc.gov (403 to automated clients) and State Cancer Profiles (robots.txt); state annual series cover every year 1999-latest.', 'State annual series (by race and sex) already reach 2010-2023/2024. Age-adjusted rates cannot be pooled from annual rates, so no window was computed.'],
 ['Cancer census-tract screening/prevalence 2014-2017 (500 Cities)', 'cancer', 'tract', 'all', '2014-2017', 'not yet pulled', 0, 0, 0, 'CDC 500 Cities (Omaha, Lincoln tracts, 2010 boundaries)', 'Boundary change: 2010 tract ids cannot be mapped to the atlas 2020 tracts without a crosswalk (a reused id can cover different land).'],
 ['Cancer screening by race: pooled multi-year BRFSS estimates (Rule 8b)', 'cancer', 'state', 'all races', 'pooled', 'restricted', 0, 0, 0, 'BRFSS public-use microdata (cdc.gov)', 'Annual XPT downloads return HTTP 403 to automated clients (Akamai); needs a manual download. Published state estimates by race (already loaded, heavily suppressed) are never averaged across years.'],
 ['Cancer screening by age group / education / income (BRFSS breakouts)', 'cancer', 'state', 'all', 'any', 'not yet pulled', 0, 0, 0, 'data.cdc.gov dttw-5yxu', 'The BRFSS Prevalence dataset has age, education and income breakouts for the same questions; the atlas model carries race only, so not staged.'],
 ['Lung cancer screening eligibility/uptake', 'cancer', 'state', 'all races', '2024', 'loaded (existing)', 0, 0, 0, 'BRFSS _LCSPSTF (existing brfss_q.lcspstf)', 'Only 2024, state level; county/place lung screening is not published by PLACES (2025 release has no lung screening measure).'],
 ['County/place/ZIP/tract cervical cancer screening beyond 2018 and 2020', 'cancer', 'county/place/zcta/tract', 'all', '2022+', 'not publicly published', 0, 0, 0, 'CDC PLACES', 'CERVICAL was dropped from the 2024 and 2025 releases.'],
 ['State Cancer Profiles (county incidence, mortality, late-stage, screening, trends)', 'cancer', 'county', 'all/race', 'varies', 'restricted', 0, 0, 0, 'statecancerprofiles.cancer.gov', 'robots.txt disallows /incidencerates/ and /deathrates/ for automated clients: not scraped. Ingest script for a manually exported CSV: scripts/data-pull/cancer/ingest_scp_export.py.'],
 ['NAACCR CiNA / NPCR public use / USCS Public Use Databases', 'cancer', 'county', 'all/race', 'varies', 'restricted', 0, 0, 0, 'NAACCR, CDC', 'Public-use databases require a data use agreement/request; cdc.gov pages return 403 to automated clients. The USCS visualization API already carries the published aggregate.'],
 ['Nebraska Cancer Registry published tables', 'cancer', 'state/county', 'all/race', 'varies', 'restricted', 0, 0, 0, 'Nebraska DHHS', 'PDF/report tables without an API; reuse licence not confirmed; the same registry data feed USCS (NPCR).'],
 ['CDC WONDER cancer statistics (API)', 'cancer', 'state/county', 'all/race', 'varies', 'restricted', 0, 0, 0, 'wonder.cdc.gov', 'API documentation returns 403 to automated clients so terms could not be checked; deaths by cancer site come from USCS (NVSS) instead; WONDER deaths belong to topic-vital-deaths.'],
 ['County Health Rankings cancer measures', 'cancer', 'county', 'all', '2025', 'loaded (existing)', 0, 0, 0, 'CHR', 'Mammography screening (Medicare) already loaded (nea_health_chr_screened); CHR publishes no other cancer measure.'],
]
with open(os.path.join(FR, 'coverage-ledger-cancer.csv'), 'w', newline='', encoding='utf-8') as f:
    w = csv.writer(f); w.writerow(['measure', 'sub_topic', 'geography_level', 'race_group', 'year_range', 'status', 'n_cells_published', 'n_cells_suppressed', 'n_indicators', 'source', 'note'])
    w.writerows(out); w.writerows(manual)
print('ledger rows', len(out), '+', len(manual))
# rural gaps: counties with no published race-specific value for all-sites 5-year pooled incidence and mortality
rc = json.load(open(os.path.join(OUT, 'geo_rural_classification.json'), encoding='utf-8-sig'))['counties']
pub = collections.defaultdict(set)
for fn, iid in (('geo_indicators_cancer_uscs_incidence.json', 'cancer.incidence_rate_5yr.all_sites'), ('geo_indicators_cancer_uscs_mortality.json', 'cancer.mortality_rate_5yr.all_sites')):
    for r in load(fn):
        if r['indicator_id'] == iid and r['geography_level'] == 'county':
            pub[(iid, r['race_group'])].add(r['geography_id'])
with open(os.path.join(FR, 'coverage-ledger-cancer-rural-gaps.csv'), 'w', newline='', encoding='utf-8') as f:
    w = csv.writer(f); w.writerow(['indicator_id', 'race_group', 'county_fips', 'county', 'rural_primary_nonmetro', 'rucc2023', 'status', 'reason'])
    for (iid, race) in [(i, r) for i in ('cancer.incidence_rate_5yr.all_sites', 'cancer.mortality_rate_5yr.all_sites') for r in ('all', 'white', 'black', 'aian', 'asian', 'hispanic') + (('nhpi',) if 'mortality' in i else ())]:
        for fips, c in sorted(rc.items()):
            if fips not in pub[(iid, race)]:
                w.writerow([iid, race, fips, c['name'], c.get('omb2023') not in ('metro',), c.get('rucc2023'), 'suppressed',
                            'USCS suppresses cells with fewer than 16 cases (5-year pool); no coarser regional pool is published'])
print('rural gap rows written')
