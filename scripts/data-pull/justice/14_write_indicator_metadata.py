"""Write manifests/justice_indicator_metadata.json (consumed by scripts/data-quality/build-registry.mjs `*_indicator_metadata.json` providers).
One entry per indicator_id found in the justice/civic files: label, definition, unit, decimals, direction (higher_is_better|lower_is_better|neutral), source, vintage, files, race_basis.
Direction: arrests/incarceration/hate crime = lower_is_better; turnout/registration/completion/earnings = higher_is_better; composition shares (nativity, citizenship, veterans) = neutral."""
import sys, re, glob, os
sys.path.insert(0, os.path.dirname(__file__))
from _jcommon import *
reg = json.loads((MANIFEST_DIR / 'justice.json').read_text(encoding='utf8'))['sources']['indicator_registry']
FILES = {}   # id -> set(files); also pick up label/unit for ids not in the registry (Scorecard)
meta_rows = {}
for fp in sorted(glob.glob(str(OUT / 'geo_indicators_*.json'))):
    fn = os.path.basename(fp)
    if not re.match(r'geo_indicators_(civic_acs5|civic_cps|civic_eac|criminal_justice_(fbi|census_gq|opportunity_atlas|bjs|icpsr)|education_college_scorecard|education_crdc_discipline)', fn): continue
    for r in json.loads(Path(fp).read_text(encoding='utf8')):
        i = r['indicator_id']; FILES.setdefault(i, set()).add(fn)
        meta_rows.setdefault(i, {'label': r.get('indicator'), 'unit': r['unit'], 'domain': r['domain']})
RACE_BASIS = {'fbi': 'FBI arrest race = single-race alone INCLUDING Hispanic (FBI collects no Hispanic ethnicity for arrests); rate denominators are Census PEP race-alone populations (Hispanics included) so numerator and denominator match; "Unknown" is its own label (race_group other).',
              'census': 'Census race alone NOT Hispanic for White; Black/Asian/AIAN/NHPI/Other/Multiracial alone or in combination groups as published (any ethnicity); Hispanic/Latino any race.',
              'cps': 'CPS Voting Supplement: Hispanic any race; White = White-only non-Hispanic; Black/Asian/AIAN/NHPI = single race; Multiracial = 2+ races. Sample n<30 suppressed; MOE approximated (design effect 2).',
              'scorecard': 'IPEDS race categories (Hispanic separate); institutions located in the geography, not residents.'}
def lower(i): return bool(re.search(r'arrest|hate_crime|_gq_|noncitizen_share_x', i))
out = {}
for i, fs in sorted(FILES.items()):
    m = reg.get(i) or {}
    label = m.get('label') or meta_rows[i]['label']; unit = (m.get('unit') or meta_rows[i]['unit'])
    u = {'percent': 'percent', 'per_100k': 'per_100k', 'count': 'count', 'usd': 'usd'}[unit]
    if '_bjs_' in i: direction, basis = 'lower_is_better', 'BJS: White/Black/Asian/AIAN/NHPI/2+ races non-Hispanic; Hispanic any race; probation/parole Other = Asian+AIAN+NHPI+2+ combined; Unknown is its own label. Rates use all-age Census PEP populations.'
    elif '_oa_' in i: direction, basis = 'lower_is_better', 'Opportunity Atlas: non-Hispanic Black, non-Hispanic White, Hispanic any race; pooled = all children. Cohort born 1978-83 raised at parental 25th income percentile; childhood county.'
    elif i.startswith('nea_cj_'): direction, basis = 'lower_is_better', RACE_BASIS['fbi'] if '_fbi_' in i else RACE_BASIS['census']
    elif i.startswith('nea_civ_eac'): direction, basis = ('higher_is_better' if 'turnout' in i else 'neutral'), 'EAC EAVS has no race dimension: race_group all only. Jurisdictions are counties; turnout denominator = registered voters.'
    elif i.startswith('nea_civ_cps'): direction, basis = 'higher_is_better', RACE_BASIS['cps']
    elif i.startswith('nea_edu_crdc'): direction, basis = ('higher_is_better' if 'gifted' in i else 'lower_is_better'), 'CRDC: Hispanic any race; White/Black/Asian/AIAN/NHPI/two-or-more non-Hispanic. County = county of the school; rollups of school-reported student counts; students (not events).'
    elif i.startswith('nea_edu_scorecard'):
        direction = 'lower_is_better' if re.search(r'debt|net_price', i) else 'higher_is_better'; basis = RACE_BASIS['scorecard']
    elif re.search(r'lep_share|limited_english', i): direction, basis = 'lower_is_better', RACE_BASIS['census']
    else: direction, basis = 'neutral', RACE_BASIS['census']
    src = m.get('source') or ('US Dept of Education College Scorecard' if 'scorecard' in i else 'Opportunity Atlas (Opportunity Insights) county_outcomes_simple.csv' if '_oa_' in i else 'US Bureau of Justice Statistics (NPS / Annual Probation and Parole Surveys)' if '_bjs_' in i else 'EAC Election Administration and Voting Survey' if '_eac_' in i else 'ED Civil Rights Data Collection (school-level public files)' if 'crdc' in i else '')
    geo = 'state + 93 counties' if any('race_20' in f or 'county' in f for f in fs) else 'state'
    d = {'indicator': label, 'label': label, 'domain': {'criminal_justice': 'justice', 'civic': 'civic', 'education': 'education'}.get(meta_rows[i]['domain'], meta_rows[i]['domain']),
         'unit': u, 'scale': {'percent': 'percent 0-100', 'per_100k': 'rate per 100,000', 'count': 'count', 'usd': 'usd'}[u],
         'decimals': 0 if u in ('count', 'usd') else 1, 'direction': direction, 'definition': m.get('measure') and f"{label}. Source: {src}. Measure: {m['measure']}." or f'{label}. Source: {src}.',
         'source': src, 'race_basis': basis, 'files': sorted(fs)}
    if 'cohort_weighted' in i: d['definition'] = 'Cohort-weighted mean of institution-level 150%-time completion rates for Nebraska 4-year institutions located in the geography (Scorecard cohorts <30 suppressed). Not a residents measure.'
    if i.startswith('nea_civ_') and not i.startswith('nea_civ_cps'): d['definition'] = f"{label}. ACS 5-year race-iterated table; share = numerator / universe; MOE (90%) via ACS proportion formula; universe <100 suppressed."
    if i.startswith('nea_cj_fbi_') and 'count' in i: d['kind'] = 'count'
    out[i] = d
(MANIFEST_DIR / 'justice_indicator_metadata.json').write_text(json.dumps(out, indent=1, ensure_ascii=False), encoding='utf8')
print(len(out), 'indicator metadata entries')
