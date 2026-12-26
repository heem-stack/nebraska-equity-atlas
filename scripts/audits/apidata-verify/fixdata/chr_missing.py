"""Package 2: County Health Rankings 2025 race-stratified county cells published by CHR but absent from the county shards.
Usage: python -I chr_missing.py <out_dir>. Source: C:/Users/meeha/gate-scratch/stat-verify/stat-apidata/chr_dl/analytic_data2025_v2.csv (key-free public file)."""
import csv, json, os, sys, collections
OUT = sys.argv[1]
CSV = 'C:/Users/meeha/gate-scratch/stat-verify/stat-apidata/chr_dl/analytic_data2025_v2.csv'
ROOT = 'C:/Users/meeha/Desktop/State of Black Nebraska/nebraska-equity-atlas'
SHARDS = ROOT + '/public/data/geo_shards/county/'
# indicator -> (v code, scale, registry unit, existing fold label)
MAP = {
 'nea_health_chr_children_in_poverty': ('v024', 100, 'percent_0_100', 'CHR 2025: % Children in Poverty', 'economics'),
 'nea_health_chr_household_income': ('v063', 1, 'usd', 'CHR 2025: Household Income', 'economics'),
 'nea_health_chr_age_adjusted_mortality': ('v127', 1, 'rate_per_100k', 'CHR 2025: Age-Adjusted Mortality', 'health'),
 'nea_health_chr_average_grade_performance': ('v159', 1, 'percent_0_100', 'CHR 2025: Average Grade Performance', 'health'),
 'nea_health_chr_child_mortality_rate': ('v128', 1, 'rate_per_100k', 'CHR 2025: Child Mortality Rate', 'health'),
 'nea_health_chr_drive_alone': ('v067', 100, 'percent_0_100', 'CHR 2025: % Drive Alone', 'health'),
 'nea_health_chr_drug_overdose_mortality_rate': ('v138', 1, 'rate_per_100k', 'CHR 2025: Drug Overdose Mortality Rate', 'health'),
 'nea_health_chr_firearm_fatalities_rate': ('v148', 1, 'rate_per_100k', 'CHR 2025: Firearm Fatalities Rate', 'health'),
 'nea_health_chr_homicide_rate': ('v015', 1, 'rate_per_100k', 'CHR 2025: Homicide Rate', 'health'),
 'nea_health_chr_infant_mortality_rate': ('v129', 1, 'rate', 'CHR 2025: Infant Mortality Rate', 'health'),
 'nea_health_chr_injury_death_rate': ('v135', 1, 'rate_per_100k', 'CHR 2025: Injury Death Rate', 'health'),
 'nea_health_chr_lbw': ('v037', 100, 'percent_0_100', 'CHR 2025: % LBW', 'health'),
 'nea_health_chr_life_expectancy': ('v147', 1, 'years', 'CHR 2025: Life Expectancy', 'health'),
 'nea_health_chr_mv_mortality_rate': ('v039', 1, 'rate_per_100k', 'CHR 2025: MV Mortality Rate', 'health'),
 'nea_health_chr_preventable_hosp_rate': ('v005', 1, 'rate', 'CHR 2025: Preventable Hosp. Rate', 'health'),
 'nea_health_chr_screened': ('v050', 100, 'percent_0_100', 'CHR 2025: % Screened', 'health'),
 'nea_health_chr_suicide_rate': ('v161', 1, 'rate_per_100k', 'CHR 2025: Suicide Rate', 'health'),
 'nea_health_chr_teen_birth_rate': ('v014', 1, 'rate', 'CHR 2025: Teen Birth Rate', 'health'),
 'nea_health_chr_vaccinated': ('v155', 100, 'percent_0_100', 'CHR 2025: % Vaccinated', 'health'),
 'nea_health_chr_ypll_rate': ('v001', 1, 'rate_per_100k', 'CHR 2025: YPLL Rate', 'health'),
}
RACES = {'black': ('black', 'Black, non-Hispanic'), 'white': ('white', 'White, non-Hispanic'), 'hispanic': ('hispanic', 'Hispanic'), 'aian': ('aian', 'American Indian or Alaska Native, non-Hispanic'),
         'asian': ('asian', 'Asian, non-Hispanic'), 'nhopi': ('nhpi', 'Native Hawaiian or Other Pacific Islander, non-Hispanic')}
SRC = 'County Health Rankings & Roadmaps 2025 (analytic_data2025_v2.csv)'
VINT = 'CHR 2025 release (analytic_data2025_v2.csv); measure data years follow CHR 2025 documentation'

def num(s):
    s = (s or '').strip()
    if s == '': return None
    try: return float(s)
    except ValueError: return None

rd = list(csv.reader(open(CSV, encoding='utf-8-sig')))
h = rd[1]; hi = {c: i for i, c in enumerate(h)}
cw = {x['geography_id']: x['name'] for x in json.load(open(ROOT + '/public/data/geo_crosswalk.json', encoding='utf-8-sig')) if x['geography_type'] == 'county'}
rows_by = {r[2]: r for r in rd[2:] if r[2].startswith('31') and not r[2].endswith('000')}
assert len(rows_by) == 93 and set(rows_by) == set(cw), (len(rows_by), set(cw) ^ set(rows_by))

def served_keys(fips):
    s = json.load(open(SHARDS + fips + '.json', encoding='utf-8-sig'))
    out = {}
    for r in s['rows']:
        iid = s['ind'][r[0]][0]
        if iid in MAP and str(r[2]) == '2025':
            out[(iid, s['race'][r[1]][0])] = r[3]
    return out

out = []; stats = collections.Counter(); served_total = 0; served_match = 0; served_diff = []
bymeas = collections.Counter(); byrace = collections.Counter()
for fips in sorted(rows_by):
    r = rows_by[fips]; sk = served_keys(fips); served_total += len(sk)
    seen = set()
    for iid, (v, scale, unit, label, dom) in MAP.items():
        for col, (slug, rl) in RACES.items():
            raw = num(r[hi[f'{v}_race_{col}']]) if f'{v}_race_{col}' in hi else None
            if raw is None: continue
            val = round(raw * scale, 4)
            key = (iid, slug)
            assert key not in seen; seen.add(key)
            if key in sk:
                if sk[key] is not None and abs(sk[key] - val) < 0.0006 * max(1, abs(val)) + 1e-9: served_match += 1
                else: served_diff.append((fips, iid, slug, sk[key], val))
                continue
            lo = num(r[hi[f'{v}_race_{col}_cilow']]) if f'{v}_race_{col}_cilow' in hi else None
            hg = num(r[hi[f'{v}_race_{col}_cihigh']]) if f'{v}_race_{col}_cihigh' in hi else None
            row = {'indicator_id': iid, 'indicator': label, 'domain': dom, 'geography_level': 'county', 'geography_id': fips, 'geography_name': cw[fips],
                   'race_group': slug, 'raceth_label': rl, 'year': 2025, 'period': '2025', 'value': val, 'unit': unit, 'numerator': None, 'denominator': None,
                   'moe': None, 'suppressed': False, 'suppression_reason': None, 'quality_flag': None, 'source': SRC, 'vintage': VINT, 'pulled_by': 'stat-apidata-fixdata'}
            if lo is not None and hg is not None:
                row['ci_low'] = round(lo * scale, 4); row['ci_high'] = round(hg * scale, 4)
                row['moe'] = round((hg - lo) / 2 * scale, 4)  # half-width of the published 95% CI
            out.append(row); bymeas[iid] += 1; byrace[slug] += 1
            stats['white_only_black_blank' if (slug == 'white' and num(r[hi[f'{v}_race_black']]) is None) else 'other'] += 1
out.sort(key=lambda x: (x['indicator_id'], x['geography_id'], x['race_group']))
dk = {(x['indicator_id'], x['geography_id'], x['race_group']) for x in out}; assert len(dk) == len(out)
os.makedirs(OUT, exist_ok=True)
json.dump(out, open(os.path.join(OUT, 'rows.json'), 'w'), indent=1)
ci = sum(1 for x in out if x['moe'] is not None)
summary = {'rows': len(out), 'byrace': dict(byrace), 'bymeas': dict(bymeas), 'with_ci': ci, 'white_only_black_blank': stats['white_only_black_blank'],
           'served_county_2025_cells_compared': served_total, 'served_cells_equal_to_chr': served_match, 'served_diff': served_diff[:10], 'n_served_diff': len(served_diff)}
json.dump(summary, open(os.path.join(OUT, '_stats.json'), 'w'), indent=1)
print(json.dumps(summary, indent=1))
