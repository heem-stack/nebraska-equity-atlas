"""Plausibility cross-check (NOT staged): NPPES primary care physicians per 100,000 vs County Health Rankings primary care physician rate (AMA-based, 2021, the last year in
the trends file) across the 93 Nebraska counties, and dentists vs CHR dentists (2022). Reports Spearman correlation and the median ratio."""
import json, os, sys
import pandas as pd
sys.path.insert(0, os.path.dirname(__file__))
import common as c
chr_ = pd.read_csv(r'C:\Users\meeha\gate-scratch\stat-verify\topic-vital-births\chr\chr_trends_csv_2025.csv', dtype=str)
chr_ = chr_[(chr_.state == 'NE') & (chr_.county != 'Nebraska')]
def num(s): return pd.to_numeric(s.str.replace(',', ''), errors='coerce')
rows = json.load(open(os.path.join(c.OUT, 'geo_indicators_providers_ems_npi_supply_statecounty_2026.json'), encoding='utf-8'))
mine = pd.DataFrame([r for r in rows if r['geography_level'] == 'county'])
out = {}
for name, yr, ind in (('Primary care physicians', '2021', 'nea_prov_npi_primary_care_physicians_per100k'), ('Dentists', '2022', 'nea_prov_npi_dentists_per100k')):
    d = chr_[(chr_.measurename == name) & (chr_.yearspan == yr)].copy()
    d['fips'] = '31' + d.countycode.str[-3:]
    d['chr'] = num(d.rawvalue)
    print(name, d[['county', 'rawvalue']].head(3).values.tolist())
    # the CHR trends file publishes the ratio of residents to providers (e.g. 1,108 = 1,108:1); convert to providers per 100,000
    d['chr_per100k'] = 100000.0 / d['chr']
    m = mine[mine.indicator_id == ind][['geography_id', 'value']].merge(d[['fips', 'chr_per100k']], left_on='geography_id', right_on='fips').dropna()
    out[name] = {'counties': len(m), 'spearman': round(float(m.value.corr(m.chr_per100k, method='spearman')), 3), 'median_ratio_npi_over_chr': round(float((m.value / m.chr_per100k).replace([float('inf')], float('nan')).median()), 2)}
print(json.dumps(out, indent=1))
c.dump_json(os.path.join(c.STAGE, 'crosscheck_chr.json'), out, indent=1)
