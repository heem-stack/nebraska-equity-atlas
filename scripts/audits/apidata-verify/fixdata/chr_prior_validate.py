"""Validate chr_prior_releases: independent re-read with pandas of 60 random package rows against the cached release CSV (by v-code and 5-digit FIPS); CI sanity; scale sanity per release."""
import json, random, sys, pandas as pd
OUT = sys.argv[1]
rows = json.load(open(OUT + '/rows.json'))
DL = 'C:/Users/meeha/gate-scratch/stat-verify/stat-apidata/chr_dl/'
VC = {'nea_health_chr_children_in_poverty': ('v024', 100), 'nea_health_chr_household_income': ('v063', 1), 'nea_health_chr_age_adjusted_mortality': ('v127', 1), 'nea_health_chr_average_grade_performance': ('v159', 1),
 'nea_health_chr_child_mortality_rate': ('v128', 1), 'nea_health_chr_drive_alone': ('v067', 100), 'nea_health_chr_drug_overdose_mortality_rate': ('v138', 1), 'nea_health_chr_firearm_fatalities_rate': ('v148', 1),
 'nea_health_chr_homicide_rate': ('v015', 1), 'nea_health_chr_infant_mortality_rate': ('v129', 1), 'nea_health_chr_injury_death_rate': ('v135', 1), 'nea_health_chr_lbw': ('v037', 100), 'nea_health_chr_life_expectancy': ('v147', 1),
 'nea_health_chr_mv_mortality_rate': ('v039', 1), 'nea_health_chr_preventable_hosp_rate': ('v005', 1), 'nea_health_chr_screened': ('v050', 100), 'nea_health_chr_suicide_rate': ('v161', 1),
 'nea_health_chr_teen_birth_rate': ('v014', 1), 'nea_health_chr_vaccinated': ('v155', 100), 'nea_health_chr_ypll_rate': ('v001', 1)}
random.seed(20261224)
dfs = {}
def df(y):
    if y not in dfs:
        d = pd.read_csv(DL + f'analytic_data{y}.csv', header=1, dtype=str, keep_default_na=False, encoding='utf-8-sig'); d['fips'] = d['fipscode'].str.zfill(5); dfs[y] = d.set_index('fips')
    return dfs[y]
sample = random.sample(rows, 60); ok = 0; bad = []; ci_ok = 0; ci_n = 0
for r in sample:
    v, sc = VC[r['indicator_id']]; y = r['year']; d = df(y)
    if y == 2018: col = f"{v}_other_data_" + {'white': '1', 'black': '2', 'hispanic': '3'}[r['race_group']]
    else: col = f"{v}_race_" + {'nhpi': 'nhopi'}.get(r['race_group'], r['race_group'])
    raw = float(d.loc[r['geography_id'], col]); val = round(raw * sc, 4)
    if abs(val - r['value']) < 1e-9: ok += 1
    else: bad.append((r['indicator_id'], r['geography_id'], r['race_group'], y, r['value'], val))
    if 'ci_low' in r:
        ci_n += 1; lo = float(d.loc[r['geography_id'], col + '_cilow']) * sc; hi = float(d.loc[r['geography_id'], col + '_cihigh']) * sc
        if abs(lo - r['ci_low']) < 1e-3 and abs(hi - r['ci_high']) < 1e-3 and lo <= r['value'] + 1e-6 <= hi + 2e-6: ci_ok += 1
# scale sanity: fraction measures must be <=100 after scaling
over = [r for r in rows if r['unit'] == 'percent_0_100' and (r['value'] > 100 or r['value'] < 0)]
res = {'sampled': len(sample), 'value_match': ok, 'bad': bad, 'ci_checked': ci_n, 'ci_ok': ci_ok, 'percent_out_of_range': len(over)}
json.dump(res, open(OUT + '/_validation.json', 'w'), indent=1); print(json.dumps(res))
