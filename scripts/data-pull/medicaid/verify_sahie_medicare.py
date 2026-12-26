"""Independent re-pull (different code path: one targeted request per cell, explicit filters, no group fetch) of a seeded random sample of staged SAHIE and Medicare rows.
Compares every sampled value to the staged value. Writes the agreement report to the scratch folder (and prints it). Key read in-process; never printed."""
import json
import os
import random
import sys

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402

SEED = 20261224
random.seed(SEED)
OUT = {}


def load(name):
    return json.load(open(os.path.join(c.OUT, name), encoding='utf-8'))


def sahie(n=450):
    ck = c.key('CENSUS_API_KEY')
    rows = load('geo_indicators_health_insurance_sahie_state_county_2006_2024.json') + load('geo_indicators_health_insurance_sahie_backfill_2006_2014.json')
    RACECAT = {'all': 0, 'white': 1, 'black': 2, 'hispanic': 3, 'aian': 4, 'asian': 5, 'nhpi': 6, 'multiracial': 7}
    AI = {'sahie_uninsured_under65_pct': (0, 0, 'PCTUI'), 'sahie_uninsured_under19_pct': (4, 0, 'PCTUI'), 'nea_hi_sahie_unins_18_64_pct': (1, 0, 'PCTUI'), 'nea_hi_sahie_unins_u65_le138_pct': (0, 3, 'PCTUI'),
          'nea_hi_sahie_unins_21_64_le138_pct': (5, 3, 'PCTUI'), 'nea_hi_sahie_unins_u65_le200_pct': (0, 1, 'PCTUI'), 'nea_hi_sahie_unins_u65_le250_pct': (0, 2, 'PCTUI'), 'nea_hi_sahie_unins_u65_le400_pct': (0, 4, 'PCTUI'),
          'nea_hi_sahie_unins_u65_138_400_pct': (0, 5, 'PCTUI'), 'nea_hi_sahie_unins_u19_le200_pct': (4, 1, 'PCTUI'), 'nea_hi_sahie_uninsured_u65_count': (0, 0, 'NUI'),
          'nea_hi_sahie_uninsured_u65_le138_count': (0, 3, 'NUI'), 'nea_hi_sahie_uninsured_u19_count': (4, 0, 'NUI'), 'nea_hi_sahie_unins_u65_males_pct': (0, 0, 'PCTUI', 1), 'nea_hi_sahie_unins_u65_females_pct': (0, 0, 'PCTUI', 2)}
    rows = [r for r in rows if r['indicator_id'] in AI]
    smp = random.sample(rows, min(n, len(rows)))
    ok = bad = 0
    miss = []
    for r in smp:
        a = AI[r['indicator_id']]
        sex = a[3] if len(a) > 3 else 0
        geo = f"state:31" if r['geography_level'] == 'state' else f"county:{r['geography_id'][2:]}&in=state:31"
        u = (f"https://api.census.gov/data/timeseries/healthins/sahie?get={a[2]}_PT,{a[2]}_MOE&for={geo}&time={r['year']}&RACECAT={RACECAT[r['race_group']]}&AGECAT={a[0]}&IPRCAT={a[1]}&SEXCAT={sex}&key={ck}")
        try:
            d = c.http_json(u)
            v = float(d[1][0]) if d[1][0] not in (None, '') else None
            m = float(d[1][1]) if d[1][1] not in (None, '') else None
        except Exception as e:
            v = m = None
        sv = r['value']
        good = (v is None and sv is None) or (v is not None and sv is not None and abs(v - sv) < 1e-6 and (m is None or r['moe'] is None or abs(m - r['moe']) < 1e-6))
        ok += good
        bad += (not good)
        if not good:
            miss.append({'id': r['indicator_id'], 'geo': r['geography_id'], 'year': r['year'], 'race': r['race_group'], 'staged': sv, 'refetched': v})
    return {'sample': len(smp), 'agree': ok, 'disagree': bad, 'rate': ok / len(smp), 'disagreements': miss[:30]}


def medicare(n=450):
    rows = load('geo_indicators_health_insurance_cms_medicare_enrollment_state_county_2013_2025.json')
    COL = {'nea_medicare_beneficiaries_count': 'TOT_BENES', 'nea_medicare_original_count': 'ORGNL_MDCR_BENES', 'nea_medicare_advantage_count': 'MA_AND_OTH_BENES', 'nea_medicare_disabled_count': 'DSBLD_TOT_BENES',
           'nea_medicare_dual_count': 'DUAL_TOT_BENES', 'nea_medicare_full_dual_count': 'FULL_DUAL_TOT_BENES'}
    RC = {'white': 'WHITE_TOT_BENES', 'black': 'BLACK_TOT_BENES', 'asian': 'API_TOT_BENES', 'hispanic': 'HSPNC_TOT_BENES', 'aian': 'NATIND_TOT_BENES', 'other': 'OTHR_TOT_BENES'}
    cnt = [r for r in rows if r['indicator_id'] in COL or r['indicator_id'] == 'nea_medicare_beneficiaries_race_count']
    smp = random.sample(cnt, min(n, len(cnt)))
    ok = bad = 0
    miss = []
    B = 'https://data.cms.gov/data-api/v1/dataset/d7fabe1e-d19b-4333-9eff-e80e0643f2fd/data'
    for r in smp:
        col = COL.get(r['indicator_id']) or RC[r['race_group']]
        d = c.http_json(f"{B}?size=5&filter[BENE_FIPS_CD]={r['geography_id']}&filter[YEAR]={r['year']}&filter[MONTH]=Year")
        v = c.parse_num(d[0][col])[0] if d else None
        good = (v is None and r['value'] is None) or (v is not None and r['value'] is not None and abs(v - r['value']) < 1e-9)
        ok += good
        bad += (not good)
        if not good:
            miss.append({'id': r['indicator_id'], 'geo': r['geography_id'], 'year': r['year'], 'race': r['race_group'], 'staged': r['value'], 'refetched': v})
    # state total vs sum of counties (+ unknown county 31999 is excluded from staged, so the sum is a lower bound within the unknown share)
    tot = {}
    for r in rows:
        if r['indicator_id'] == 'nea_medicare_beneficiaries_count' and r['value'] is not None:
            tot.setdefault(r['year'], {'state': None, 'county': 0, 'masked': 0})
            if r['geography_level'] == 'state':
                tot[r['year']]['state'] = r['value']
            else:
                tot[r['year']]['county'] += r['value']
    return {'sample': len(smp), 'agree': ok, 'disagree': bad, 'rate': ok / len(smp), 'disagreements': miss[:30],
            'state_vs_county_sum_beneficiaries': {str(y): {'state': v['state'], 'sum_counties': v['county'], 'diff_pct': round((v['state'] - v['county']) / v['state'] * 100, 3)} for y, v in sorted(tot.items()) if v['state']}}


if __name__ == '__main__':
    OUT['sahie'] = sahie()
    OUT['medicare'] = medicare()
    c.dump_json(os.path.join(c.SCRATCH, 'verify', 'verify_sahie_medicare.json'), OUT, indent=1)
    for k, v in OUT.items():
        print(k, {a: b for a, b in v.items() if a not in ('disagreements', 'state_vs_county_sum_beneficiaries')})
        print('  disagreements', v['disagreements'][:5])
    print(OUT['medicare']['state_vs_county_sum_beneficiaries'])
