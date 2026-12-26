"""Coverage ledger for the CRDC family: one row per measure x geography level x race group x year range.
Reads the build stats written by build_crdc.py (stage dir) and the catalog; writes
C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports/coverage-ledger-education-crdc.csv"""
import sys, os, json, csv, collections
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from crdc_core import *
import crdc_catalog as CAT

TMP = Path('C:/Users/meeha/gate-scratch/stat-verify/topic-education/crdc/stage')
OUT = Path('C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports/coverage-ledger-education-crdc.csv')
st = json.loads((TMP / 'build_stats.json').read_text(encoding='utf8'))['stats']
cells = collections.defaultdict(lambda: collections.defaultdict(lambda: [0, 0]))   # (iid, level, race) -> year -> [rows, supp]
for iid, lv, race, y, n, ns in json.loads((TMP / 'ledger_cells.json').read_text(encoding='utf8')):
    cells[(iid, 'school_district' if lv == 'district' else lv, race)][int(y)] = [n, ns]
omit = json.loads((TMP / 'suppressed_pct_rows_omitted.json').read_text(encoding='utf8')) if (TMP / 'suppressed_pct_rows_omitted.json').exists() else {}
ALLY = list(VINT)
LEVELS = ['state', 'county', 'place', 'zcta', 'school_district', 'school']
RACES = ['all'] + SLUGS
ROUTE_NOTE = {1: {'state': 'geo file t1_statecounty', 'county': 'geo file t1_statecounty', 'place': 'geo file t1_place', 'zcta': 'geo file t1_zcta', 'school_district': 'education_entities crdc_ext_district', 'school': 'education_entities crdc_ext_school (latest collection only)'},
              2: {'state': 'education_entities crdc_ext_state', 'county': 'geo file t2_county', 'place': 'not staged as a geography file (volume; district and school entity files carry the fine geography)',
                  'zcta': 'not staged as a geography file (volume)', 'school_district': 'education_entities crdc_ext_district', 'school': 'education_entities crdc_ext_school (latest collection only)'},
              3: {'state': 'education_entities crdc_ext_state', 'county': 'education_entities crdc_ext_county', 'place': 'not staged (tier 3, volume)', 'zcta': 'not staged (tier 3, volume)',
                  'school_district': 'education_entities crdc_ext_district (school-level attribute measures only)', 'school': 'not staged (tier 3)'}}
rows = []
for s in CAT.SPECS:
    kinds = (['cnt'] if s['has_cnt'] else []) + (['pct'] if s['has_pct'] else [])
    stm = st.get(s['mid'], {})
    loaded = sorted(int(y) for y, v in stm.items() if v.get('status') == 'loaded')
    why = {}
    for y in ALLY:
        v = stm.get(str(y), {})
        if v.get('status') == 'columns_not_in_collection':
            why[y] = 'not published in this collection (no column in the CRDC file)'
        elif v.get('status') == 'no_valid_school':
            why[y] = 'every school value is a CRDC reserve code (not applicable / missing)'
    for k in kinds:
        iid = CAT.iid_of(s, k)
        for lv in LEVELS:
            for race in RACES:
                if s['kind'] == 'sch' and race != 'all':
                    continue
                cy = cells.get((iid, lv, race), {})
                yrs = sorted(cy)
                n = sum(v[0] for v in cy.values()); ns = sum(v[1] for v in cy.values())
                if yrs:
                    miss = [y for y in ALLY if y not in yrs]
                    missing = '; '.join(f"{y}: {why.get(y, 'no unit with data for this race')}" for y in miss)
                    status = 'loaded' if (len(yrs) == len(loaded) or lv in ('school',)) else 'partially loaded'
                    note = ROUTE_NOTE[s['tier']][lv] + f"; tier {s['tier']}"
                    if lv in ('place', 'zcta', 'school_district'):
                        note += '; pct rows suppressed (low_n) omitted at this level (count rows carry the denominator)'
                    rows.append([s['mid'], iid, lv, race, yrs[0], yrs[-1], missing, status, n, ns, f'CRDC public-use school files ({", ".join(VINT[y][0] for y in loaded)})', 'scripts/data-pull/education/crdc/build_crdc.py', note])
                else:
                    rn = ROUTE_NOTE[s['tier']][lv]
                    if not loaded:
                        status, note = 'not publicly published', 'no collection publishes this measure with valid Nebraska values; ' + '; '.join(f"{y}: {w}" for y, w in why.items())
                    elif rn.startswith('not staged'):
                        status, note = 'partially loaded', rn + f"; tier {s['tier']}"
                    else:
                        status, note = 'suppressed', 'no unit has a valid value for this race (reserve codes or no enrolled students of the race)'
                    rows.append([s['mid'], iid, lv, race, '', '', '', status, 0, 0, 'CRDC public-use school files', 'scripts/data-pull/education/crdc/build_crdc.py', note])
# measures requested but not loadable
MANUAL = [
 ('chronic_absent', 'nea_edu_crdc_chronic_absent_count', 'all', 'student chronic absenteeism by race: 2013-14, 2015-16, 2017-18 and 2020-21 (EDFacts file in the EDFacts/FS195 DG814 folder of the 2020-21 zip) come from the CRDC zips; 2021-22 is not in the cached CRDC zip and is staged from the Urban Institute API republication (single path, quality_flag source_urban_institute_api_republication_single_path); 2011-12 did not collect it and the 2023-24 zip has none (only teacher absence)', 'partially loaded'),
 ('ap_exam_*', 'nea_edu_crdc_ap_exam_taken_count', 'all', 'AP exam taker and passer counts are published for 2011-12 to 2017-18 only; removed from the 2020-21, 2021-22, 2023-24 collections', 'partially loaded'),
 ('covid_instruction_type', 'not staged', 'all', 'SCH_DIND_INSTRUCTIONTYPE and REMOTETYPE are letter codes (A-D) whose definitions are not in the cached CRDC files (the Urban API publishes numeric recodes 1-4 without a codebook returned by the API); not staged to avoid a guessed label', 'restricted'),
 ('school_finance_2011_12', 'not staged', 'all', '2011-12 finance workbook columns (TOT_SALARIES, INST_SALARIES, EXPEND) are not defined in the cached files (layout PDF only); not mapped. Finance is collected 2011-12 to 2017-18 only (not in 2020-21 or later)', 'partially loaded'),
 ('idea_placement_by_state_ocse', 'not staged', 'all', 'IDEA educational environments for the whole state with age/race detail are OSEP IDEA Part B data (a different publisher), not the CRDC; CRDC publishes the school-level EDFacts placement file for 2013-14 and 2017-18 only', 'partially loaded'),
 ('school_level_other_modules', 'not staged', 'all', 'single-sex athletics and classes, interscholastic athletics, justice-facility, transfers-in, school characteristics, LEA-level distance education and high school equivalency files exist in the zips but were not in the requested scope', 'not yet pulled'),
 ('ap_exam_2012_2016_rounding', 'all ids year 2016', 'all', '2015-16 public-use values are rounded and small cells suppressed (-2) by ED; staged with quality_flag', 'partially loaded'),
]
for mid, iid, race, note, status in MANUAL:
    rows.append([mid, iid, 'all levels', race, '', '', '', status, 0, 0, 'CRDC public-use school files', 'cached zips', note])
OUT.parent.mkdir(parents=True, exist_ok=True)
with open(OUT, 'w', newline='', encoding='utf8') as f:
    w = csv.writer(f); w.writerow(['measure', 'indicator_id', 'geography_level', 'race_group', 'first_year', 'last_year', 'years_missing', 'status', 'n_cells', 'n_suppressed', 'source', 'endpoint_or_file', 'note']); w.writerows(rows)
print(len(rows), 'ledger rows', collections.Counter(r[7] for r in rows))
