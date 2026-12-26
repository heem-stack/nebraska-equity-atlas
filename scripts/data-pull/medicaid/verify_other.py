"""Independent re-derivation (different code path) of: CMS-64 calendar-year sums (CSV download), Scorecard and Core Set values (CSV download, all rows), SDUD annual sums
(row-by-row GET pagination summed locally, three years), Marketplace and Medicaid opioid rows (single-record filters)."""
import csv
import io
import json
import os
import random
import re
import sys

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402
import pull_cms as pc  # noqa: E402
import verify_acs_cms as v0  # noqa: E402

random.seed(20261224)
OUT = {}


def load(n):
    return json.load(open(os.path.join(c.OUT, n), encoding='utf-8'))


def cms64():
    rows = {(r['indicator_id'], r['year']): r['value'] for r in load('geo_indicators_health_insurance_cms_medicaid_state_2013_2026.json') if 'cms64_' in r['indicator_id']}
    csvr = v0.csv_rows('00505e90', ('state', 'Nebraska'))
    latest = {}
    for r in csvr:
        uy, um = int(r['updated_year'] or 0), int(r['updated_month'] or 0)
        if uy < 100 and um > 1000:
            uy, um = um, uy
        q = r['quarter_end_date']
        if q not in latest or (uy, um) > latest[q][0]:
            latest[q] = ((uy, um), r)
    by = {}
    for q, (u, r) in latest.items():
        by.setdefault(int(re.search(r'\d{4}', q).group()), []).append(r)
    ck = ag = 0
    miss = []
    for col, sid in (('total_computable_all_medical_assistance_expenditures', 'nea_mcd_cms64_all_ma_total_computable_year'), ('total_federal_share_all_medical_assistance_expenditures', 'nea_mcd_cms64_all_ma_federal_share_year'),
                     ('total_computable_viii_group_expenditures', 'nea_mcd_cms64_expansion_adult_total_computable_year'), ('total_federal_share_viii_group_expenditures', 'nea_mcd_cms64_expansion_adult_federal_share_year')):
        for yr, lst in by.items():
            vals = [c.parse_num(x[col])[0] for x in lst]
            if len(lst) == 4 and all(v is not None for v in vals):
                ck += 1
                st = rows.get((sid, yr))
                if st is not None and abs(st - sum(vals)) < 0.5:
                    ag += 1
                else:
                    miss.append((sid, yr, st, sum(vals)))
    return {'checked': ck, 'agree': ag, 'rate': ag / ck, 'disagreements': miss[:10]}


def scorecard_coreset():
    res = {}
    for name, ds, f in (('scorecard', 'ce69c011', 'geo_indicators_health_insurance_cms_scorecard_state_2016_2025.json'), ('coreset', 'f3e3687a', 'geo_indicators_health_insurance_cms_coreset_state_2021_2025.json')):
        staged = load(f)
        csvr = v0.csv_rows(ds, ('state_abbreviation', 'NE'))
        # index CSV by (measure, parts, indicator, year)
        idx = {}
        for r in csvr:
            if r['measure_value'] in ('', 'null'):
                continue
            m = re.match(r'^(?:July )?(\d{4})$', r['data_period'].strip())
            if not m:
                continue
            parts = tuple(x.strip() for x in (r['strat_tier1_value'], r['strat_tier2_value'], r['strat_tier3_value'], r['group_tier1_value'], r['group_tier2_value'] if 'group_tier2_value' in r else '', r['cat_value']) if x.strip() and x.strip().lower() != 'null')
            idx.setdefault((r['measure_id'], parts, r['value_indicator'], int(m.group(1))), []).append(r['measure_value'])
        ck = ag = 0
        miss = []
        for row in staged:
            if row['indicator_id'] == 'nea_mcd_dq_race_missing_pct':
                continue
            ck += 1
            ok = False
            for (mid, parts, ind, yr), vals in idx.items():
                if yr != row['year']:
                    continue
                if ('_' + pc.slug(mid + '_' + '_'.join(parts))[:58].strip('_') + '_') not in ('_' + row['indicator_id'].split('_', 3)[3] if row['indicator_id'].count('_') >= 3 else row['indicator_id']):
                    continue
                for v in vals:
                    n = c.parse_num(v)[0]
                    if n is None:
                        continue
                    cand = n * 100 if ind == 'percent' else n
                    if abs(cand - row['value']) < 1e-6:
                        ok = True
                        break
                if ok:
                    break
            ag += ok
            if not ok:
                miss.append((row['indicator_id'], row['year'], row['value']))
        res[name] = {'checked': ck, 'agree': ag, 'rate': ag / ck, 'disagreements': miss[:8]}
    return res


def sdud():
    import pull_sdud as ps
    items = c.http_json(f'{c.MCD}/api/1/metastore/schemas/dataset/items?show-reference-ids=false')
    sd = {int(re.search(r'(\d{4})$', x['title']).group(1)): x['identifier'] for x in items if re.match(r'State Drug Utilization Data \d{4}$', x['title'])}
    staged = {(r['indicator_id'], r['year']): r['value'] for r in load('geo_indicators_health_insurance_cms_sdud_state_1991_2025.json')}
    out = []
    for yr in (1998, 2008, 2016):
        rows = c.mcd_all(sd[yr], [('state', 'NE')], page=5000)
        rx = sum(c.parse_num(r['number_of_prescriptions'])[0] or 0 for r in rows)
        tot = sum(c.parse_num(r['total_amount_reimbursed'])[0] or 0 for r in rows)
        mcd = sum(c.parse_num(r['medicaid_amount_reimbursed'])[0] or 0 for r in rows)
        out.append({'year': yr, 'records': len(rows), 'rx_ok': abs(rx - staged[('nea_mcd_sdud_prescriptions_count', yr)]) < 1, 'tot_ok': abs(tot - staged[('nea_mcd_sdud_total_reimbursed_usd', yr)]) < 1,
                    'mcd_ok': abs(mcd - staged[('nea_mcd_sdud_medicaid_reimbursed_usd', yr)]) < 1, 'rx_local': rx, 'rx_staged': staged[('nea_mcd_sdud_prescriptions_count', yr)]})
    return out


def marketplace_opioid():
    B = 'https://data.cms.gov/data-api/v1/dataset/'
    mk = load('geo_indicators_health_insurance_cms_marketplace_state_2016_2026.json')
    ck = ag = 0
    for r in mk:
        if r['indicator_id'] == 'nea_hi_marketplace_effectuated_enrollment':
            d = c.http_json(f"{B}05979174-881c-4504-8d9b-a2edf61d5a47/data?size=2&filter[State]=NE&filter[Year]={r['year']}&filter[Platform]=HealthCare.gov")
            ck += 1
            ag += abs(float(d[0]['Effectuated_Enr']) - r['value']) < 1e-9
    op = [r for r in load('geo_indicators_health_insurance_cms_medicaid_opioid_state_county_2013_2024.json') if r['indicator_id'] == 'nea_mcd_opioid_claims_rate_pct']
    smp = random.sample(op, min(120, len(op)))
    ck2 = ag2 = 0
    for r in smp:
        d = c.http_json(f"{B}c37ebe6d-f54f-4d7d-861f-fefe345554e6/data?size=3&filter[Geo_Cd]={r['geography_id']}&filter[Year]={r['year']}&filter[Plan_Type]=All&filter[Geo_Lvl]={r['geography_level'].capitalize()}")
        ck2 += 1
        ag2 += bool(d) and abs(float(d[0]['Opioid_Prscrbng_Rate']) - r['value']) < 1e-9
    return {'marketplace': {'checked': ck, 'agree': ag}, 'opioid': {'checked': ck2, 'agree': ag2}}


if __name__ == '__main__':
    OUT['cms64'] = cms64()
    print('cms64', OUT['cms64'])
    OUT['scorecard_coreset'] = scorecard_coreset()
    print('sc/cs', OUT['scorecard_coreset'])
    OUT['sdud'] = sdud()
    print('sdud', OUT['sdud'])
    OUT['marketplace_opioid'] = marketplace_opioid()
    print(OUT['marketplace_opioid'])
    c.dump_json(os.path.join(c.SCRATCH, 'verify', 'verify_other.json'), OUT, indent=1)
