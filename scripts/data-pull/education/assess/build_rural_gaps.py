"""Rural gap ledger: for each RURAL county (geo_rural_classification.json flags.rural_primary) and rural-class place/ZIP, which race groups have no published (non-suppressed) value
for the main assess measures, and why. Writes coverage-ledger-education-assess-rural-gaps.csv (counties in full; places and ZIPs summarised per group). Run: python -I build_rural_gaps.py"""
import json, os, csv, collections, importlib.util
HERE = os.path.dirname(os.path.abspath(__file__))
s = importlib.util.spec_from_file_location('edcommon', os.path.join(HERE, 'edcommon.py')); E = importlib.util.module_from_spec(s); s.loader.exec_module(E)
OUT = r'C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports\coverage-ledger-education-assess-rural-gaps.csv'
rc = json.load(open(os.path.join(E.DATA, 'geo_rural_classification.json'), encoding='utf-8'))
rural_counties = [k for k, v in rc['counties'].items() if v['flags'].get('rural_primary')]
XW2CITY = {b['crosswalk_id']: b['city_id'] for b in json.load(open(os.path.join(E.DATA, 'geo_place_bridge.json'), encoding='utf-8-sig'))}   # classification keys are crosswalk ids (city_omaha); staged ids are City:Omaha
rural_places = {XW2CITY[k] for k, v in rc['places'].items() if v.get('census_class') in ('all_rural', 'mostly_rural') and k in XW2CITY}
rural_zcta = {k for k, v in rc['zctas'].items() if v.get('census_class') in ('all_rural', 'mostly_rural')}
MEAS = [('nea_edu_edfacts_math_prof_pct', 'EDFacts math proficiency'), ('nea_edu_edfacts_read_prof_pct', 'EDFacts reading proficiency'), ('nea_edu_edfacts_acgr_pct', 'EDFacts four-year graduation rate'),
        ('nea_edu_edfacts_chronic_absent_pct_by_race_derived', 'EDFacts chronic absence (derived)'), ('nea_edu_nde_absent_gt20_days_pct', 'NDE >20 days absent (all students only below state)')]
RACES = ['all', 'black', 'hispanic', 'aian', 'asian', 'multiracial', 'white']
cell = collections.defaultdict(lambda: collections.defaultdict(lambda: {'ok': set(), 'sup': collections.Counter()}))   # (id,level,geo) -> race -> ...
for f in sorted(os.listdir(E.DATA)):
    if not f.startswith('geo_indicators_education_assess_'): continue
    for r in json.load(open(os.path.join(E.DATA, f), encoding='utf-8')):
        if r['indicator_id'] not in {m[0] for m in MEAS} or r['geography_level'] == 'state': continue
        c = cell[(r['indicator_id'], r['geography_level'], r['geography_id'])][r['race_group']]
        if r.get('suppressed'): c['sup'][r.get('suppression_reason')] += 1
        else: c['ok'].add(r['year'])
rows = []
for iid, lab in MEAS:
    for race in RACES:
        if iid.startswith('nea_edu_nde') and race != 'all': continue
        # counties
        none = []; some = 0; reasons = collections.Counter()
        for g in rural_counties:
            c = cell.get((iid, 'county', g), {}).get(race)
            if c and c['ok']: some += 1
            else:
                none.append(g)
                if c:
                    for k, v in c['sup'].items(): reasons[k] += v
                else: reasons['no_row_group_absent_or_below_10_students'] += 1
        rows.append([lab, iid, 'county', race, len(rural_counties), some, len(none), ' '.join(none) if len(none) <= 60 else ' '.join(none[:60]) + ' ...', '; '.join(f'{k}={v}' for k, v in reasons.most_common(4)),
                     'rural_primary counties (OMB non-metro, RUCC 4-9) with NO published (non-suppressed) value in any year; reasons: small group/denominator below 100, bounds wider than 20 points, or the group has no tested/enrolled students there.'])
        for lvl, pool in (('place', rural_places), ('zcta', rural_zcta)):
            allg = {g for (i, l, g) in cell if i == iid and l == lvl}
            have = sum(1 for g in pool if cell.get((iid, lvl, g), {}).get(race, {}).get('ok'))
            rows.append([lab, iid, lvl, race, len(pool), have, len(pool) - have, '(list: derive from geo_rural_classification.json census_class all_rural/mostly_rural minus staged published cells)', '',
                         f'{lvl} units that are mostly/all rural by Census class; {len(allg)} have any staged row for this measure; the rest have no schools located there or fewer than 10 students.'])
with open(OUT, 'w', newline='', encoding='utf-8') as f:
    w = csv.writer(f); w.writerow(['measure', 'indicator_id', 'geography_level', 'race_group', 'n_rural_units', 'n_with_published_value', 'n_without', 'units_without_published_value', 'reasons_cell_counts', 'note']); w.writerows(rows)
print(len(rows), 'rows;', len(rural_counties), 'rural counties,', len(rural_places), 'rural places,', len(rural_zcta), 'rural ZIPs')
