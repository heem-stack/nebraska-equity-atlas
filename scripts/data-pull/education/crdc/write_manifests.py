"""Write scripts/data-pull/manifests/education_crdc.json and education_crdc_indicator_metadata.json from the catalog + build stats + files_written.json of build_crdc.py.
Usage: python -I write_manifests.py"""
import sys, os, json, time, collections
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from crdc_core import *
import crdc_catalog as CAT

TMP = Path('C:/Users/meeha/gate-scratch/stat-verify/topic-education/crdc/stage')
MAN = ROOT / 'scripts' / 'data-pull' / 'manifests'
stats = json.loads((TMP / 'build_stats.json').read_text(encoding='utf8'))['stats']
files = json.loads((TMP / 'files_written.json').read_text(encoding='utf8'))
RACE_BASIS = ('CRDC (U.S. Department of Education, Office for Civil Rights) race/ethnicity: seven mutually exclusive categories. Hispanic/Latino of any race is its own category; the other six '
              'are NON-Hispanic: American Indian/Alaska Native, Asian, Native Hawaiian/Pacific Islander, Black/African American, White, Two or more races. So white = White non-Hispanic and groups never '
              'overlap; the "all" row is the sum of the seven (or the CRDC total column; where a school reports only some race cells and the collection has no total column, the sum of the cells it does report, so "all" is never below a single race). Students are counted by the sex-specific cells summed (male + female; a third non-binary column exists from 2023-24 and is '
              'not applicable in Nebraska).')
REL = ('Administrative census of every public school (no sampling error, no margin of error). Numerator and denominator are carried on every percent row; a percent whose denominator is below 100 is '
       'null (suppression_reason low_n) and the share above 100% is null (high_moe). Values describe students and staff in schools LOCATED in the unit (county, place, ZIP), not residents. '
       'CRDC reserve codes (negative values: -9 not applicable/skipped, -2 small cell in 2015-16, -3/-5/-6/-7/-8/-10/-11/-13 missing or system codes) make a school cell unknown: the school is left out of both numerator and '
       'denominator for that race. 2015-16 public-use values were rounded and small cells replaced by -2 by the Department of Education (disclosure avoidance), so 2015-16 is approximate. '
       'A race group with no enrolled students in the unit has no row (absence is not zero). Schools that the CRDC lists under a placeholder id (school number 99997 to 99999) or that the CCD directory cannot place (0.1 percent or less of CRDC enrollment in most collections, 1.6 percent in 2013-14) are in the state and district rows but not in the county, place or ZIP rows, so county totals can sit slightly below the state total.')
UNIT_KIND = {'count': 'count', 'index': 'index', 'usd': 'amount', 'percent_0_100': 'share'}
YR = {y: VINT[y][0] for y in VINT}

meta = {}
for s in CAT.SPECS:
    yrs = sorted(int(y) for y, v in stats.get(s['mid'], {}).items() if v.get('status') == 'loaded')
    per = [YR[y] for y in yrs]
    sch_like = s['kind'] in ('sch',)
    for kind in (['cnt'] if s['has_cnt'] else []) + (['pct'] if s['has_pct'] else []):
        iid = CAT.iid_of(s, kind)
        unit = s['cnt_unit'] if kind == 'cnt' else s['pct_unit']
        label = s['cnt_label'] if kind == 'cnt' else s['pct_label']
        meta[iid] = {
            'label': label, 'domain': 'education', 'unit': unit, 'kind': UNIT_KIND[unit], 'decimals': {'count': 0, 'index': 1, 'usd': 0, 'percent_0_100': 1}[unit],
            'direction': s['direction'], 'comparableAcrossRaces': bool(kind == 'pct' and unit == 'percent_0_100' and s['kind'] in ('race', 'expo')),
            'definition': f"{s['defn']}. Collections {', '.join(per) if per else 'none loaded'}; year = END year of the school year (2021-22 -> 2022). Universe: "
                          + {'all': 'every school with valid enrollment', 'hs': 'schools serving any of grades 9-12', 'g78': 'schools serving grade 7 or 8', 'ps': 'schools with preschool'}[s.get('univ', 'all')]
                          + (f". Denominator: {s['pct_label'].split(' as a share of ')[-1]}." if kind == 'pct' and ' as a share of ' in (s['pct_label'] or '') else '.'),
            'source': 'U.S. Department of Education Civil Rights Data Collection (CRDC) public-use school files', 'vintage': ', '.join(f'CRDC {p}' for p in per),
            'race_basis': RACE_BASIS, 'reliability_note': REL + (' Race rows are all-student totals; this measure has no race detail in the source (race_group is all).' if s['kind'] == 'sch' else ''),
            'pooled': False, 'sub_topic': 'education_crdc', 'tier': s['tier'], 'first_year': yrs[0] if yrs else None, 'last_year': yrs[-1] if yrs else None,
            'years': yrs, 'year_convention': 'END year of the school year; period carries the school-year string',
            'per_denominator': ('students of the same race in the unit\'s schools' if s['kind'] in ('race', 'expo') else ('number of schools' if (kind == 'cnt' and s['kind'] == 'sch' and not s.get('attr_den')) else 'FTE or students of the school total')),
        }
(MAN / 'education_crdc_indicator_metadata.json').write_text(json.dumps(meta, indent=1, ensure_ascii=False), encoding='utf8')
man = {'domain': 'education_crdc', 'pulled_at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'owner': 'topic-education/crdc',
       'note': 'Staged only; integration (registry, shards) is done by stat-datawriter. Geography files are public/data/geo_indicators_education_crdc_ext_*; entity (district/school/state/county lookups) files are public/data/education_entities/crdc_ext_*; school-aggregated, not residents.',
       'file': {}}
for f in files:
    man['file'][f['file']] = {'rows': f['rows'], 'bytes': f['bytes'], 'source': 'CRDC public-use school files 2011-12 to 2023-24 (ED OCR) via scripts/data-pull/education/crdc/build_crdc.py',
                              'script': 'scripts/data-pull/education/crdc/build_crdc.py'}
(MAN / 'education_crdc.json').write_text(json.dumps(man, indent=1), encoding='utf8')
print(len(meta), 'ids', len(files), 'files')
