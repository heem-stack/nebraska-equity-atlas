import json, random, sys
import pandas as pd
OUT = sys.argv[1]
rows = json.load(open(OUT + '/rows.json'))
df = pd.read_csv('C:/Users/meeha/gate-scratch/stat-verify/stat-apidata/chr_dl/analytic_data2025_v2.csv', header=1, dtype=str, encoding='utf-8-sig').set_index('fipscode')
V = {'children_in_poverty':('v024',100),'household_income':('v063',1),'age_adjusted_mortality':('v127',1),'average_grade_performance':('v159',1),'child_mortality_rate':('v128',1),'drive_alone':('v067',100),'drug_overdose_mortality_rate':('v138',1),'firearm_fatalities_rate':('v148',1),'homicide_rate':('v015',1),'infant_mortality_rate':('v129',1),'injury_death_rate':('v135',1),'lbw':('v037',100),'life_expectancy':('v147',1),'mv_mortality_rate':('v039',1),'preventable_hosp_rate':('v005',1),'screened':('v050',100),'suicide_rate':('v161',1),'teen_birth_rate':('v014',1),'vaccinated':('v155',100),'ypll_rate':('v001',1)}
CM = {'nhpi':'nhopi'}
random.seed(7); ok = 0; n = 0
for r in random.sample(rows, 40):
    code, sc = V[r['indicator_id'].replace('nea_health_chr_', '')]
    col = f"{code}_race_{CM.get(r['race_group'], r['race_group'])}"
    raw = float(df.loc[r['geography_id'], col]); n += 1
    good = abs(raw * sc - r['value']) < 1e-3
    if r['moe'] is not None:
        lo = float(df.loc[r['geography_id'], col + '_cilow']); hg = float(df.loc[r['geography_id'], col + '_cihigh'])
        good = good and abs(lo*sc - r['ci_low']) < 1e-3 and abs(hg*sc - r['ci_high']) < 1e-3 and lo <= raw <= hg
    ok += good
    if n <= 12: print(r['geography_id'], r['geography_name'], r['indicator_id'], r['race_group'], r['value'], 'CI', r.get('ci_low'), r.get('ci_high'), 'raw', raw, 'OK' if good else 'DIFF')
print('independent pandas recheck', ok, '/', n)
print('value ranges per unit:', {u: (min(x['value'] for x in rows if x['unit']==u), max(x['value'] for x in rows if x['unit']==u)) for u in set(x['unit'] for x in rows)})
print('grade perf range', min(x['value'] for x in rows if 'grade' in x['indicator_id']), max(x['value'] for x in rows if 'grade' in x['indicator_id']))
