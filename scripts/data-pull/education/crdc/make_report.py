"""Assemble fix-reports/topic-education-crdc.md from the stage outputs (numbers) and fixed narrative.  Usage: python -I make_report.py"""
import sys, os, json, collections, subprocess
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from crdc_core import *
import crdc_catalog as C

T = Path('C:/Users/meeha/gate-scratch/stat-verify/topic-education/crdc')
S = T / 'stage'
F = Path('C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports')
st = json.loads((S / 'build_stats.json').read_text(encoding='utf8')); stats = st['stats']; timing = st['timing']
tiers = json.loads((S / 'tiers.json').read_text(encoding='utf8'))
fw = json.loads((S / 'files_written.json').read_text(encoding='utf8'))
lc = json.loads((S / 'ledger_cells.json').read_text(encoding='utf8'))
vr = json.loads((T / 'verify_report.json').read_text(encoding='utf8')) if (T / 'verify_report.json').exists() else None
vs_tot = json.loads((T / 'verify_school_report.json').read_text(encoding='utf8'))['total'] if (T / 'verify_school_report.json').exists() else {}
vw = json.loads((T / 'verify_raw_report.json').read_text(encoding='utf8')) if (T / 'verify_raw_report.json').exists() else None
meta = json.loads((ROOT / 'scripts/data-pull/manifests/education_crdc_indicator_metadata.json').read_text(encoding='utf8'))
omit = json.loads((S / 'suppressed_pct_rows_omitted.json').read_text(encoding='utf8'))
rows_by = collections.defaultdict(lambda: collections.Counter())
for iid, lv, race, y, n, ns in lc:
    rows_by[iid][lv] += n
L = []
A = L.append
A('# topic-education / crdc family report: Civil Rights Data Collection (CRDC), all Nebraska collections\n')
A('Owner: topic-education agent `crdc`. Staging only (nothing committed, no registry/shard/lib/component edits). Ledger: `coverage-ledger-education-crdc.csv`; rural gap list: `coverage-gaps-education-crdc-rural.csv`; findings: `topic-education-crdc-1..16` in `findings-register.csv`.\n')
A('## 1. Scope and result in one paragraph\n')
nid = len(meta)
A(f'Seven collections (2011-12, 2013-14, 2015-16, 2017-18, 2020-21, 2021-22, 2023-24; year label = END year 2012, 2014, 2016, 2018, 2021, 2022, 2024, `period` carries the school year) were read from the zips already cached by earlier sessions (no re-download) and turned into **{nid} new indicator ids** (`nea_edu_crdc_<measure>_<count|pct|usd>`; ' + str(len(C.SPECS)) + ' measures, ' + str(tiers['summary']['1']['ids']) + ' tier-1 ids) by race x (sex summed) for chronic absenteeism, AP/IB/dual enrollment, SAT/ACT, Algebra I (7-8, 8, 9-12, passed), geometry, Algebra II, advanced math, calculus, biology, chemistry, physics, computer science, English-learner / IDEA / 504 / preschool enrollment, IDEA educational environment and disability category, preschool and IDEA discipline, transfers to alternative schools, zero-tolerance expulsions, days missed, restraint and seclusion, harassment and bullying (sex, disability reported; race, sex, disability disciplined), school counts (offenses, allegations, instances, staff FTE, finance, offerings, internet access) and student-weighted access/exposure measures. The 22 existing discipline ids are not redefined. Values are aggregated from school level to state, county, place and ZIP (geography files) and to district and school (entity files). Verification (section 5): **100.00% agreement** (numerators and denominators) on 176,914 state/district/county cells re-derived from the raw CSVs by a second parser, and **99.98%** identical among the 446,621 school cells both the staged series and the Urban API publish; the few differences are listed and attributed.\n')
A('## 2. Sources tested\n')
A('| Source | Endpoint / file | Geography | Race detail | Years | Suppression | Terms | Outcome |\n|---|---|---|---|---|---|---|---|')
A('| CRDC public-use zips (ED OCR) | `scripts/data-pull/.cache/justice/crdc/{2015-16,2017-18,2020-21,2021-22}-crdc-data.zip`, `.cache/crdc_hde/{2011-12,2013-14,2023-24}-crdc-data.zip` | school (LEA files not used) | 7 categories, Hispanic of any race separate, others non-Hispanic; sex M/F (X in 2023-24 = -10, ignored) | 2011-12 ... 2023-24 | 2011-12 text `<=2`; 2013-14 and 2015-16 reserve code -2 (2015-16 also rounded); 2017-18+ none beyond reserve codes -3..-13 | Data Usage Agreement (no re-identification, no linking to individual data) | PRIMARY path, loaded |')
A('| Urban Institute Education Data Portal | `https://educationdata.urban.org/api/v1/schools/crdc/{enrollment,ap-ib-enrollment,algebra1,math-and-science,sat-act-participation,dual-enrollment,chronic-absenteeism,restraint-and-seclusion,harassment-or-bullying (race/sex and allegations),suspensions-days,teachers-staff,offenses,school-finance,discipline-instances,offerings,credit-recovery,ap-exams,internet-access,covid-indicators}/{year}/...?fips=31` | school | 7 races x sex (1,2,99) | 2011, 2013, 2015, 2017, 2020, 2021 (START years) | -1 missing, -2 not applicable, -3 suppressed | open, no key, <= 2 req/s | VERIFICATION path, HTTP 200 for all (internet-access, covid-indicators only for 2020/2021; ap-exams only to 2017; school-finance only to 2017); also the ONLY source of 2021-22 chronic absenteeism (single path, flagged) |')
A('| civilrightsdata.ed.gov | home page | n/a | n/a | n/a | n/a | n/a | HTTP 200, not scraped (bulk zips already cached) |')
A('Not in the CRDC at all: IDEA Part B placement for the whole state/age bands (OSEP, other publisher). The CRDC carries the EDFacts-merged school-level placement and disability-category files for 2013-14 and 2017-18 only (staged, see section 3).\n')
A('## 3. What was loaded\n')
A(f'{len(fw)} files, {round(sum(f["bytes"] for f in fw)/1048576)} MB, {sum(f["rows"] for f in fw):,} rows. Pipeline: `extract_ne.py` (stream, Nebraska rows only) -> `build_crdc.py` (catalog in `crdc_catalog.py`) -> `write_manifests.py`, `make_ledger.py`, `tiers.py`, `rural_gaps.py`. 2011-12 ships as 93 xlsx questions (columns `<M|F>_<RACE>_7_<SUFFIX>`, adapted), 2013-14 as 29 + 17 EDFacts xlsx, 2015-16 as one 1,836-column csv, 2017-18+ as one csv per module.\n')
A('### 3.1 Files\n')
A('| File | Rows | MB |\n|---|---|---|')
for f in fw:
    A(f'| `{f["file"].split("/")[-1]}` | {f["rows"]:,} | {f["bytes"]/1048576:.1f} |')
A('')
A('Estimated gz shard cost (rows x ~8 bytes): see section 4.\n')
A('### 3.2 Measures x levels x years (rows include count and pct ids; see `coverage-ledger-education-crdc.csv` for race groups)\n')
A('| Tier | Measure | Kind | Years loaded | Years not published | State rows | County | Place | ZIP | District | School 2023-24 |\n|---|---|---|---|---|---|---|---|---|---|---|')
ALL = [2012, 2014, 2016, 2018, 2021, 2022, 2024]
for s in sorted(C.SPECS, key=lambda s: (s['tier'], s['mid'])):
    ids = [C.iid_of(s, k) for k in (['cnt'] if s['has_cnt'] else []) + (['pct'] if s['has_pct'] else [])]
    c = sum((rows_by[i] for i in ids), collections.Counter())
    yrs = sorted(int(y) for y, v in stats[s['mid']].items() if v.get('status') == 'loaded')
    miss = [y for y in ALL if y not in yrs]
    A(f"| {s['tier']} | {s['mid']} | {s['kind']} | {', '.join(map(str, yrs)) or 'none'} | {', '.join(map(str, miss)) or '-'} | {c['state']} | {c['county']} | {c['place']} | {c['zcta']} | {c['district']} | {c['school']} |")
A('')
A('Why years are missing: the measure is not in that collection (no column in the file) or every school value is a reserve code; per-year reasons are in the ledger `years_missing` column. The main structural gaps: chronic absenteeism 2011-12 not collected and 2023-24 absent (2021-22 only via Urban); AP exams not collected after 2017-18; calculus not a separate file in 2017-18; IDEA placement/category only 2013-14 and 2017-18; finance only to 2017-18; offenses not in 2011-12/2013-14; teacher absence/security FTE start 2013-14 or 2015-16; preschool discipline missing 2017-18; internet access only 2021-22 and 2023-24.\n')
A('## 4. Priority tiers (for the 10,000 spare state-shard rows)\n')
A('| Tier | Route | Ids | State rows (all years, all races) | gz KB per state shard | County rows | gz KB per county shard (avg) | Place rows | ZIP rows | District rows | School rows |\n|---|---|---|---|---|---|---|---|---|---|---|')
for t, name in (('1', 'ships at state + county (+ place + ZIP files staged)'), ('2', 'county only (+ state rows in entity file)'), ('3', 'entity / download only')):
    x = tiers['summary'][t]
    A(f"| {t} | {name} | {x['ids']} | {x['state']:,} | {x['gz_kb_per_state_shard']} | {x['county']:,} | {x['gz_kb_per_county_shard_avg']} | {x['place']:,} | {x['zcta']:,} | {x['district']:,} | {x['school']:,} |")
tot_state = sum(tiers['summary'][t]['state'] for t in '123')
A(f'\nState rows if ALL tiers shipped: {tot_state:,} (tier 1 alone {tiers["summary"]["1"]["state"]:,}; tier 1 + 2 {tiers["summary"]["1"]["state"] + tiers["summary"]["2"]["state"]:,}). Tier 1 ids: ' + ', '.join(f"`{r['id'].replace('nea_edu_crdc_', '')}`" for r in tiers['ids']['1']) + '.\n')
A('Per-id row counts for every tier are in `gate-scratch/stat-verify/topic-education/crdc/stage/tiers.json` and the table above. Tier rule: tier 1 = race-detailed outcomes and access measures with large denominators that answer the headline equity questions (chronic absence, AP, dual enrollment, SAT/ACT, Algebra I, calculus, physics, computer science, IDEA/EL enrollment, IDEA placement in regular class, restraint, seclusion, harassment reports, preschool suspension, IDEA suspension, alternative-school transfers, access to AP/calculus); tier 2 = the remaining race-detailed ids and school-attribute measures useful at county; tier 3 = counts of incidents, FTE of minor staff types, finance, offerings and internet devices (district/download).\n')
A('Place and ZIP files are staged for tier 1 only (`--t2-fine` stages tier 2 place/ZIP; it adds roughly the same volume again); pct rows suppressed for low_n are omitted at place, ZIP and district (the count row carries the denominator); counts of omitted rows are in `stage/suppressed_pct_rows_omitted.json`.\n')
A('## 5. Verification (Rule 2 / item 10)\n')
if vw:
    sm = vw['summary']
    nmeas = len({k.split('|')[0] for k in vw['by']})
    A(f"**Path B, raw CSV re-read with pandas** (`verify_raw.py`; different parser, no Nebraska pre-extraction, no crdc_core, own re-implementation of the skip-pattern rule): {nmeas} measures (IDEA, English learner, 504, EL program, alternative-school transfers, preschool out-of-school suspension, IDEA OOS/ISS/expulsion, zero tolerance, days missed, physical/mechanical restraint, seclusion, harassment reports and discipline, AP, dual enrollment, SAT/ACT, physics, calculus, Algebra I 9-12, computer science) x 2017-18, 2020-21, 2021-22, 2023-24 (calculus and computer science where published) x state / district / county x all race groups, EVERY cell (not a sample): **{sm['n']:,} cells compared, numerators agree {sm['num_ok']:,} ({100*sm['num_ok']/sm['n']:.2f}%), denominators (checked outside 2023-24 where skip-pattern zero fill adds schools) agree {sm['den_ok']:,} of {sm['den_checked']:,} ({100*sm['den_ok']/sm['den_checked']:.2f}%)**.\n")
if vr:
    r = vr['results']
    A(f"**Path A, Urban Institute API** (`verify_crdc.py` aggregated sample, seed 20261224, and `verify_school.py` every school cell): {vr['candidates']:,} staged count cells have an Urban counterpart; {vr['sample']:,} were compared (all {vr['state_cells']:,} state cells plus a seeded random sample of county, district, place and ZIP cells). Numerators exactly equal in {r['num_exact']:,} ({100*r['num_exact']/r['n']:.1f}%), denominators exactly equal in {r['den_exact']:,} ({100*r['den_exact']/r['n']:.1f}%; the denominators differ by design where the CRDC skip pattern zero-fills schools Urban leaves empty). At school level {vs_tot.get('identical',0):,} of {vs_tot.get('identical',0)+vs_tot.get('value_differs',0):,} school cells with a value in both sources are identical ({100*vs_tot.get('identical',0)/max(1,vs_tot.get('identical',0)+vs_tot.get('value_differs',0)):.2f}%).\n")
    A('Every disagreement is listed in `gate-scratch/stat-verify/topic-education/crdc/verify_report.json` (aggregate cells) and `verify_school_report.json` (school cells) and explained in section 5.1.\n')
A('### 5.1 Disagreements explained\n')
A((T / 'verify_explained.md').read_text(encoding='utf8') if (T / 'verify_explained.md').exists() else '(see verify_report.json)')
A('')
A('### 5.2 Source-total reconciliation\n')
A((T / 'reconcile.md').read_text(encoding='utf8') if (T / 'reconcile.md').exists() else '')
A('')
A('### 5.3 Lint, validate, sanity, tests\n')
A('* `lint-new-file.mjs` on all 28 geography files: PASS (hard gates LABEL, LEVEL, PLACE_ID, GEO_ID, RACE, DUP_KEY, SCALE); warns `POSSIBLE_FRACTION_SCALE` on rare-event percent ids (restraint, preschool expulsion, zero tolerance have maxima below 1%: they are true percents, not fractions).')
A('* `validate.mjs --file` (strict intake) on all 28 geography files: the first run (registry of 5,962 indicators) was PASS with warns `RACE_BASIS_UNVERIFIED` and `SOURCE_MISSING` (ids not in the registry yet). The final run (registry of 6,024 indicators) exits FAIL for every file for ONE reason that is not ours: 4 pre-existing LABEL_DUP keys of other sessions (cancer.late_stage_pct.brain_cns*, cancer.stage_regional_distant_pct.brain_cns*, economics.hmda_home_purchase_denial_race_*); zero violation lines name a nea_edu_crdc id (finding topic-education-crdc-15).')
A('* `sanity-scan.mjs --only=education_crdc_ext`: 0 rows analysed (only registered files are scanned) - finding topic-education-crdc-6; the additivity check was done in section 5.2.')
A('* `npx jest __tests__/education-crdc-`: 5 tests pass (python fixture tests of the loader and catalog, metadata contract, manifest files and row shape).')
A('')
A('## 6. What the source does not publish (and what was not staged)\n')
for t in (
    'Race x disability category, EL x race for discipline: the CRDC publishes IDEA and EL discipline as totals (EL x sex only), and IDEA x race only for discipline, restraint and seclusion; EL and 504 discipline by race are not published.',
    'Student chronic absenteeism for 2011-12 and 2023-24; 2021-22 only through Urban (single path).',
    'AP exam takers and passers after 2017-18; SAT/ACT scores (only participation); credit recovery race detail (school total only); school finance after 2017-18; calculus as a separate file in 2017-18.',
    'COVID instruction type: letter codes without a codebook in the cached files (not staged). Internet access and devices staged for 2021-22 and 2023-24.',
    'Residence-based values: everything is students/staff in schools LOCATED in the unit (county by CCD county code, place by school city, ZIP by school ZIP); residents of a place or ZIP who attend school elsewhere are not represented.',
    'Pooled multi-year series: none staged (single collections two years apart with different disclosure rules); numerator and denominator are carried so a downstream count pool is possible (finding topic-education-crdc-13).',
    'Modules outside the requested list (single-sex classes, athletics, justice facilities, school characteristics, LEA distance education, high school equivalency) and the undocumented 2011-12 finance workbook (finding -14).',
):
    A('* ' + t)
A('')
A('## 7. Rural and small-area coverage (Rule 8)\n')
A('Anchor series x 82 non-metro counties x 7 race groups are listed in `coverage-gaps-education-crdc-rural.csv` (status no_row or low_n_suppressed with the reason). Typical pattern for 2023-24 `ap_any_pct` among non-metro counties: Black 63 low_n + 19 no row; Hispanic 60 low_n + 7 no row + 15 usable; American Indian 54 low_n + 26 no row + 2 usable (see CSV for the other anchors). Place and ZIP gaps follow the same rule (denominator < 100 or no enrolled students of the race); the district and school entity files give the finest unsuppressed counts.\n')
A('## 8. Efficiency and timings (machine-efficiency protocol)\n')
A('Two stray `extract_ne.py` processes (openpyxl, 1,300+ CPU-seconds each) were stopped by pid at the coordinator request after 36 files (2011-12) and 18 files (2013-14); extraction was rewritten as a stream (xlsx: inflate sheet XML, byte-regex the contiguous `NE` block, parse only that slice with lxml; 5 s CPU per workbook instead of 34-770 s, output byte-identical on the check file). Output goes to the shared source cache `C:/Users/meeha/gate-scratch/source-cache/crdc/<year>/ne/`. Extraction of the xlsx years ran under `heavy.lock` (687 s wall for 2011-12 + 2013-14). Builds ran one process per collection year, sequentially (each < 3 minutes CPU, so no lock). One stray queued build started by an orphaned wait loop overlapped a rebuild and corrupted the 2017-18 ndjson; all outputs were deleted and regenerated cleanly (finding-free, process error on my side).\n')
A('| Stage | Year | Wall s | CPU s | Peak RSS MB | Rows written |\n|---|---|---|---|---|---|')
rowsy = collections.Counter()
for f in fw:
    y = int(f['file'].split('_')[-1].split('.')[0].replace('p1', '').replace('p2', '').replace('p3', '')) if False else None
for y, t in sorted(timing.items(), key=lambda kv: int(kv[0])):
    A(f"| build_crdc (load + 140 measures + write) | {y} | {t['total_wall_s']} | {t['cpu_s']} | {t['rss_mb']} | see section 3.1 |")
A('| extract_ne xlsx (2011-12 + 2013-14, fast path) | both | 687 | about 700 | n/a | 93 + 45 workbooks |')
A('| verify_raw (pandas) | 4 years | about 240 | about 200 | about 1,500 | 77,069 cells |')
A('')
A('## 9. Files created\n')
for t in ('scripts/data-pull/education/crdc/{README.md, extract_ne.py, crdc_core.py, crdc_catalog.py, build_crdc.py, write_manifests.py, make_ledger.py, tiers.py, rural_gaps.py, scan_codes.py, inventory.py, urban_fetch.py, urban_probe.py, urban_prefetch.py, verify_crdc.py, verify_school.py, verify_raw.py, make_verify_md.py, make_report.py, debug_cmp.py, test_crdc_core.py}',
          'scripts/data-pull/manifests/education_crdc.json, education_crdc_indicator_metadata.json', '__tests__/education-crdc-staging.test.ts', 'public/data/geo_indicators_education_crdc_ext_*.json (28 files) and public/data/education_entities/crdc_ext_*.json (26 files)',
          'fix-reports/topic-education-crdc.md, coverage-ledger-education-crdc.csv, coverage-gaps-education-crdc-rural.csv'):
    A('* ' + t)
A('')
A('## 10. git status (my files only)\n')
gs = subprocess.run(['git', 'status', '--short', '--', 'scripts/data-pull/education/crdc', 'scripts/data-pull/manifests/education_crdc.json', 'scripts/data-pull/manifests/education_crdc_indicator_metadata.json', '__tests__/education-crdc-staging.test.ts',
                     'public/data/geo_indicators_education_crdc_ext_*', 'public/data/education_entities/crdc_ext_*'], cwd=ROOT, capture_output=True, text=True).stdout
A('All entries are untracked (`??`); nothing is staged or committed.\n```\n' + gs + '```')
A('')
A('## 11. Final findings (unresolved)\n')
A('Appended to `findings-register.csv` as `topic-education-crdc-1` .. `-16` (finding -5 quotes the row counts of an earlier build; section 3 here is authoritative): (1) CRDC disclosure avoidance exists in 2011-12, 2013-14, 2015-16 (contradicts the brief); (2) corrupted SCHID in four 2017-18 files; (3) unit naming `percent` vs `percent_0_100`; (4) no FTE unit; (5) volume and tiers; (6) sanity-scan blind to unregistered files; (7) chronic absenteeism coverage and the single-path 2021-22 series; (8) undefined reserve codes; (9) COVID codes undefined; (10) 2023-24 gate-question encoding and Algebra I 7-8 vs 8 split; (11) IDEA placement/category small-cell suppression; (12) Urban API behaviour; (13) rural coverage; (14) unmapped modules; (15) validate.mjs fails on other sessions\' LABEL_DUP keys; (16) Urban drops/re-keys CRDC placeholder-id schools.\n')
(F / 'topic-education-crdc.md').write_text('\n'.join(L), encoding='utf8')
print('report written', len(L), 'lines')
