"""Independent verification (hard-coded variable codes, one explicit-variable request per cell) of the ACS 1-year, legacy age-18 and quality-history extensions."""
import glob
import json
import os
import random
import re
import sys

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402
import verify_acs_cms as v0  # noqa: E402
import pull_cms as pc  # noqa: E402

random.seed(20261224)
ACS1 = {k.replace('nea_hi_acs_', 'nea_hi_acs1_', 1): v for k, v in v0.T.items()}
ACS1.update({'nea_hi_acs1_medicaid_u18_pct': ('C27007', ['004', '014'], ['003', '013']), 'nea_hi_acs1_medicaid_a18_64_pct': ('C27007', ['007', '017'], ['006', '016'])})
LEG5 = {'nea_hi_acs_medicaid_u18_pct': ('C27007', ['004', '014'], ['003', '013']), 'nea_hi_acs_medicaid_a18_64_pct': ('C27007', ['007', '017'], ['006', '016']),
        'nea_hi_acs_employer_a18_64_pct': ('C27004', ['007', '017'], ['006', '016']), 'nea_hi_acs_medicare_a18_64_pct': ('C27006', ['007', '017'], ['006', '016'])}
RACE = {'white': 'H', 'black': 'B', 'hispanic': 'I', 'asian': 'D', 'aian': 'C', 'nhpi': 'E', 'multiracial': 'G', 'other': 'F'}
C27 = {'': (['004', '007', '010'], ['001']), '_19_64': (['007'], ['005']), '_under19': (['004'], ['002']), '_18_64': (['007'], ['005']), '_under18': (['004'], ['002'])}


def cell(ds, yr, tbl, nums, dens, geo_q, ck):
    dens = dens or []
    vs = [f'{tbl}_{s}E' for s in nums + dens] + [f'{tbl}_{s}M' for s in nums + dens]
    d = c.http_json(f'https://api.census.gov/data/{yr}/acs/{ds}?get={",".join(vs)}&{geo_q}&key={ck}')
    rec = dict(zip(d[0], d[1]))
    ne = sum(c.num(rec[f'{tbl}_{s}E']) for s in nums)
    de = sum(c.num(rec[f'{tbl}_{s}E']) for s in dens)
    nm = c.sum_moe([c.num(rec[f'{tbl}_{s}M']) for s in nums])
    dm = c.sum_moe([c.num(rec[f'{tbl}_{s}M']) for s in dens])
    if not dens:
        return int(ne), None, float(int(ne)), (None if nm is None else round(nm, 1))
    p, pm = c.prop_moe(ne, nm, de, dm)
    return int(ne), int(de), round(min(max(p * 100, 0), 100), 3), (None if pm is None else round(pm * 100, 3))


def geoq(r):
    g, lvl = r['geography_id'], r['geography_level']
    if lvl == 'state':
        return 'for=state:31'
    if lvl == 'county':
        return f'for=county:{g[2:]}&in=state:31'
    if lvl == 'place':
        return f"for=place:{r['place_fips'][2:]}&in=state:31"
    if lvl == 'zcta':
        return f'for=zip%20code%20tabulation%20area:{g}' + ('&in=state:31' if r['year'] < 2020 else '')
    return f'for=tract:{g[5:]}&in=state:31&in=county:{g[2:5]}'


def run(n=450):
    ck = c.key('CENSUS_API_KEY')
    res = {}
    for name, files, T, ds, prefix in (('acs1', 'geo_indicators_health_insurance_acs1_*.json', ACS1, 'acs1', 'nea_hi_acs1_c27001_uninsured'),
                                       ('legacy5', 'geo_indicators_health_insurance_acs5_legacy18_*.json', LEG5, 'acs5', 'nea_hi_acs_c27001_uninsured')):
        rows = []
        for f in glob.glob(os.path.join(c.OUT, files)):
            if 'suppressed' in f:
                continue
            rows += [r for r in json.load(open(f, encoding='utf-8')) if not r['suppressed']]
        cand = [r for r in rows if (r['indicator_id'] in T and (r['year'] >= 2017 or name == 'legacy5')) or r['indicator_id'].startswith(prefix)]
        smp = random.sample(cand, min(n, len(cand)))
        ok = bad = 0
        miss = []
        for r in smp:
            sid = r['indicator_id']
            try:
                if sid in T:
                    tbl, nums, dens = T[sid]
                else:
                    sfx = sid[len(prefix):-4]
                    nums, dens = C27[sfx]
                    tbl = 'C27001' + RACE[r['race_group']]
                ne, de, val, moe = cell(ds, r['year'], tbl, nums, dens, geoq(r), ck)
                good = (ne == r['numerator'] and de == r['denominator'] and True and abs(val - r['value']) < 1e-6 and (moe is None or r['moe'] is None or abs(moe - r['moe']) < 1e-6))
            except Exception as e:
                good, val = False, str(e)[:60]
            ok += good
            bad += (not good)
            if not good:
                miss.append({'id': sid, 'geo': r['geography_id'], 'year': r['year'], 'race': r['race_group'], 'staged': r['value'], 'refetched': val})
        res[name] = {'sample': len(smp), 'agree': ok, 'disagree': bad, 'rate': ok / max(1, len(smp)), 'disagreements': miss[:12]}
    # quality history via CSV
    rows = json.load(open(os.path.join(c.OUT, 'geo_indicators_health_insurance_cms_quality_history_state_2014_2020.json'), encoding='utf-8'))
    items = c.http_json(f'{c.MCD}/api/1/metastore/schemas/dataset/items?show-reference-ids=false')
    ds_ = {int(re.match(r'^(\d{4})', x['title']).group(1)): x['identifier'] for x in items if re.match(r'^(\d{4}) Child and Adult Health Care Quality Measures', x['title']) and 2014 <= int(x['title'][:4]) <= 2020}
    seen = {}
    for yr, did in ds_.items():
        for x in v0.csv_rows_by_id(did) if hasattr(v0, 'csv_rows_by_id') else []:
            pass
    ck2 = ag2 = 0
    miss2 = []
    import csv
    import io
    for yr, did in sorted(ds_.items()):
        body = c.http_bytes(f'{c.MCD}/api/1/datastore/query/{did}/0/download?format=csv&conditions[0][property]=state&conditions[0][value]=Nebraska').decode('utf-8-sig', 'replace')
        src = {}
        for x in csv.DictReader(io.StringIO(body)):
            nx = {re.sub(r'[^a-z0-9]', '', k.lower()): v for k, v in x.items()}
            if nx['state'].strip() != 'Nebraska':
                continue
            rd = re.sub(r'\s+', ' ', (nx.get('ratedefinition') or nx.get('measuredescription') or nx['measurename'])).strip().lower()
            import hashlib
            h = hashlib.md5((nx['measureabbreviation'].strip() + '|' + nx['population'].strip() + '|' + rd).encode()).hexdigest()[:6]
            src[f'nea_mcd_cqh_{pc.slug(nx["measureabbreviation"].strip())}_{h}'] = nx['staterate']
        for r in rows:
            if r['year'] == yr or (r['source'].endswith(f'({yr} file)')):
                ck2 += 1
                v = c.parse_num(src.get(r['indicator_id']))[0]
                if v is not None and abs(v - r['value']) < 1e-9:
                    ag2 += 1
                else:
                    miss2.append((r['indicator_id'], r['year'], r['value'], v))
    res['quality_history'] = {'checked': ck2, 'agree': ag2, 'rate': ag2 / max(1, ck2), 'disagreements': miss2[:8]}
    return res


if __name__ == '__main__':
    out = run()
    c.dump_json(os.path.join(c.SCRATCH, 'verify', 'verify_ext.json'), out, indent=1)
    for k, v in out.items():
        print(k, {a: b for a, b in v.items() if a != 'disagreements'}, v['disagreements'][:4])
