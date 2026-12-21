"""Pull Census SAHIE (Small Area Health Insurance Estimates), timeseries/healthins/sahie.
State: uninsured under 65 by race (RACECAT 0-7, non-Hispanic race groups + Hispanic; modeled estimates).
County: uninsured under 65 and under 19, all races (SAHIE publishes county race detail: none).
Usage: python pull_sahie.py [--years 2015,...]"""
import argparse, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _common as c

RACE = {'0': ('all', 'All'), '1': ('white', 'White'), '2': ('black', 'Black'), '3': ('hispanic', 'Latino'), '4': ('aian', 'Native American'),
        '5': ('asian', 'Asian American'), '6': ('nhpi', 'Pacific Islander'), '7': ('multiracial', 'Mixed/other')}
BASIS = {'1': 'White alone, not Hispanic', '2': 'Black alone, not Hispanic', '3': 'Hispanic (any race)', '4': 'AIAN alone, not Hispanic',
         '5': 'Asian alone, not Hispanic', '6': 'NHPI alone, not Hispanic', '7': 'Two or more races, not Hispanic', '0': 'All races'}
ap = argparse.ArgumentParser(); ap.add_argument('--years')
a = ap.parse_args()
years = [int(y) for y in a.years.split(',')] if a.years else list(range(2015, 2025))
ck = c.key('CENSUS_API_KEY')
rows, skips = [], []
IND = {'0': ('sahie_uninsured_under65_pct', 'Uninsured rate, under 65 (SAHIE model estimate) (%)', 'pct_uninsured_under65'),
       '4': ('sahie_uninsured_under19_pct', 'Uninsured rate, children under 19 (SAHIE model estimate) (%)', 'pct_uninsured_under19')}
for yr in years:
    for geo, q in (('state', 'for=state:31'), ('county', 'for=county:*&in=state:31')):
        for age in ('0', '4'):
            url = (f'{c.BASE}/timeseries/healthins/sahie?get=NAME,PCTUI_PT,PCTUI_MOE,NIPR_PT,NUI_PT,RACECAT&{q}'
                   f'&time={yr}&AGECAT={age}&SEXCAT=0&IPRCAT=0&key={ck}')
            try:
                d = c.http_json(url)
            except c.CensusError as e:
                skips.append({'year': yr, 'geo': geo, 'age': age, 'reason': 'api error', 'detail': str(e)[:150]}); continue
            h = d[0]
            for r in d[1:]:
                rec = dict(zip(h, r))
                rc = rec['RACECAT']
                if age == '4' and rc != '0':
                    continue
                code, lab = RACE[rc]
                pct, moe, n = c.num(rec['PCTUI_PT']), c.num(rec['PCTUI_MOE']), c.num(rec['NIPR_PT'])
                gid = rec['state'] if geo == 'state' else rec['state'] + rec['county']
                iid, ilab, meas = IND[age]
                sup = pct is None
                if pct is not None and not (0 <= pct <= 100):
                    skips.append({'year': yr, 'geo': geo, 'gid': gid, 'reason': 'value out of 0-100', 'detail': pct}); continue
                nui = c.num(rec['NUI_PT'])
                row = ({'indicator_id': iid, 'indicator': ilab, 'domain': 'health_insurance', 'geography_id': gid, 'geography_level': geo,
                             'geography_name': rec['NAME'] if geo == 'state' else rec['NAME'].replace(', NE', ', Nebraska'),
                             'race_group': code, 'raceth_label': lab, 'value': pct, 'unit': 'percent', 'year': yr, 'moe': moe,
                             'numerator': None if nui is None else int(nui), 'denominator': None if n is None else int(n),
                             'suppressed': sup, 'source': f'SAHIE-{yr}', 'table': 'SAHIE', 'reliability': c.reliability(pct, moe)})
                if sup: row['suppression_reason'] = 'api_no_estimate'
                rows.append(row)
os.makedirs(os.path.join(c.CACHE, 'out'), exist_ok=True)
out = {'name': 'sahie_uninsured', 'pulled_at': c.pulled_at(), 'dataset': 'Census SAHIE (api.census.gov/data/timeseries/healthins/sahie)',
       'years': years, 'geos': ['state', 'county'], 'rows': rows, 'skips': skips,
       'provenance': [{'table': 'SAHIE', 'endpoint': f'{c.BASE}/timeseries/healthins/sahie', 'race_basis': BASIS, 'moe_level': '90% confidence'}]}
json.dump(out, open(os.path.join(c.CACHE, 'out', 'sahie_uninsured.json'), 'w'))
print(f'sahie: {len(rows)} rows, {len(skips)} skips')
