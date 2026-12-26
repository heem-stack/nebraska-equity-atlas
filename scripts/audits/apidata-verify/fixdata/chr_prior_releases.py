"""Package chr_prior_releases: County Health Rankings 2018-2024 release-year race-stratified county cells (Nebraska) for the 20 served nea_health_chr_* ids.
Usage: python -I chr_prior_releases.py <out_dir>. Sources: public CHR national analytic files (countyhealthrankings.org/sites/default/files/media/document/analytic_dataYYYY[_0].csv; 2018 at /sites/default/files/analytic_data2018.csv), cached in chr_dl/."""
import csv, json, os, sys, collections
csv.field_size_limit(10**9)
OUT = sys.argv[1]
DL = 'C:/Users/meeha/gate-scratch/stat-verify/stat-apidata/chr_dl/'
ROOT = 'C:/Users/meeha/Desktop/State of Black Nebraska/nebraska-equity-atlas'
MAP = {  # indicator -> (v code, scale, unit, label (year-less), domain)
 'nea_health_chr_children_in_poverty': ('v024', 100, 'percent_0_100', 'CHR: % Children in Poverty', 'economics'),
 'nea_health_chr_household_income': ('v063', 1, 'usd', 'CHR: Household Income', 'economics'),
 'nea_health_chr_age_adjusted_mortality': ('v127', 1, 'rate_per_100k', 'CHR: Age-Adjusted Mortality', 'health'),
 'nea_health_chr_average_grade_performance': ('v159', 1, 'percent_0_100', 'CHR: Average Grade Performance', 'health'),
 'nea_health_chr_child_mortality_rate': ('v128', 1, 'rate_per_100k', 'CHR: Child Mortality Rate', 'health'),
 'nea_health_chr_drive_alone': ('v067', 100, 'percent_0_100', 'CHR: % Drive Alone', 'health'),
 'nea_health_chr_drug_overdose_mortality_rate': ('v138', 1, 'rate_per_100k', 'CHR: Drug Overdose Mortality Rate', 'health'),
 'nea_health_chr_firearm_fatalities_rate': ('v148', 1, 'rate_per_100k', 'CHR: Firearm Fatalities Rate', 'health'),
 'nea_health_chr_homicide_rate': ('v015', 1, 'rate_per_100k', 'CHR: Homicide Rate', 'health'),
 'nea_health_chr_infant_mortality_rate': ('v129', 1, 'rate', 'CHR: Infant Mortality Rate', 'health'),
 'nea_health_chr_injury_death_rate': ('v135', 1, 'rate_per_100k', 'CHR: Injury Death Rate', 'health'),
 'nea_health_chr_lbw': ('v037', 100, 'percent_0_100', 'CHR: % LBW', 'health'),
 'nea_health_chr_life_expectancy': ('v147', 1, 'years', 'CHR: Life Expectancy', 'health'),
 'nea_health_chr_mv_mortality_rate': ('v039', 1, 'rate_per_100k', 'CHR: MV Mortality Rate', 'health'),
 'nea_health_chr_preventable_hosp_rate': ('v005', 1, 'rate', 'CHR: Preventable Hosp. Rate', 'health'),
 'nea_health_chr_screened': ('v050', 100, 'percent_0_100', 'CHR: % Screened', 'health'),
 'nea_health_chr_suicide_rate': ('v161', 1, 'rate_per_100k', 'CHR: Suicide Rate', 'health'),
 'nea_health_chr_teen_birth_rate': ('v014', 1, 'rate', 'CHR: Teen Birth Rate', 'health'),
 'nea_health_chr_vaccinated': ('v155', 100, 'percent_0_100', 'CHR: % Vaccinated', 'health'),
 'nea_health_chr_ypll_rate': ('v001', 1, 'rate_per_100k', 'CHR: YPLL Rate', 'health'),
}
RL = {'black': 'Black, non-Hispanic', 'white': 'White, non-Hispanic', 'hispanic': 'Hispanic', 'aian': 'American Indian or Alaska Native, non-Hispanic',
      'asian': 'Asian, non-Hispanic', 'nhpi': 'Native Hawaiian or Other Pacific Islander, non-Hispanic'}
FILES = {y: DL + f'analytic_data{y}.csv' for y in range(2018, 2025)}
URL = {y: ('https://www.countyhealthrankings.org/sites/default/files/analytic_data2018.csv' if y == 2018 else
           'https://www.countyhealthrankings.org/sites/default/files/media/document/' + {2019: 'analytic_data2019.csv', 2020: 'analytic_data2020_0.csv', 2021: 'analytic_data2021.csv', 2022: 'analytic_data2022.csv', 2023: 'analytic_data2023_0.csv', 2024: 'analytic_data2024.csv'}[y]) for y in FILES}

def num(s):
    s = (s or '').strip()
    try: return float(s) if s != '' else None
    except ValueError: return None

cw = {x['geography_id']: x['name'] for x in json.load(open(ROOT + '/public/data/geo_crosswalk.json', encoding='utf-8-sig')) if x['geography_type'] == 'county'}
out = []; per = collections.Counter(); perrel = {}; byrace = collections.Counter(); flagged = collections.Counter()
for y, fn in FILES.items():
    rd = csv.reader(open(fn, encoding='utf-8-sig')); h1 = next(rd); h2 = next(rd)
    hi = {c: i for i, c in enumerate(h2)}
    ne = {r[2]: r for r in rd if r[2].startswith('31') and not r[2].endswith('000')}
    assert len(ne) == 93 and set(ne) == set(cw), (y, len(ne))
    n_y = 0
    for iid, (v, scale, unit, label, dom) in MAP.items():
        # race columns of this release for this measure
        cols = []  # (slug, valcol, cilow, cihigh, flagcol, asianPI)
        if y == 2018:
            for k, slug in (('1', 'white'), ('2', 'black'), ('3', 'hispanic')):
                c = f'{v}_other_data_{k}'
                if c in hi: cols.append((slug, c, None, None, None, False))
        else:
            has_nhopi = f'{v}_race_nhopi' in hi
            for slug, tag in (('black', 'black'), ('white', 'white'), ('hispanic', 'hispanic'), ('aian', 'aian'), ('asian', 'asian'), ('nhpi', 'nhopi')):
                c = f'{v}_race_{tag}'
                if c in hi: cols.append((slug, c, c + '_cilow' if c + '_cilow' in hi else None, c + '_cihigh' if c + '_cihigh' in hi else None, c + '_flag' if c + '_flag' in hi else None, slug == 'asian' and not has_nhopi))
        for slug, c, clo, chi, cfl, api in cols:
            for fips in sorted(ne):
                r = ne[fips]; raw = num(r[hi[c]])
                if raw is None: continue
                val = round(raw * scale, 4)
                lo = num(r[hi[clo]]) if clo else None; hg = num(r[hi[chi]]) if chi else None
                fl = r[hi[cfl]].strip() if cfl else ''
                q = [f'chr_release_{y}_not_trend_comparable_with_other_releases']
                if fl == '1': q.append('chr_flag_unreliable'); flagged['unreliable'] += 1
                if api: q.append('asian_includes_pacific_islander')
                row = {'indicator_id': iid, 'indicator': label, 'domain': dom, 'geography_level': 'county', 'geography_id': fips, 'geography_name': cw[fips],
                       'race_group': slug, 'raceth_label': ('Asian/Pacific Islander, non-Hispanic' if api else RL[slug]), 'year': y, 'period': str(y), 'value': val, 'unit': unit,
                       'numerator': None, 'denominator': None, 'moe': None, 'suppressed': False, 'suppression_reason': None, 'quality_flag': ';'.join(q),
                       'source': f'County Health Rankings & Roadmaps {y} (analytic_data{y} national file)', 'vintage': f'CHR {y} release; release year used as data year, measure data years follow CHR {y} documentation',
                       'pulled_by': 'stat-apidata-fixdata', 'source_url': URL[y]}
                if lo is not None and hg is not None:
                    row['ci_low'] = round(lo * scale, 4); row['ci_high'] = round(hg * scale, 4); row['moe'] = round((hg - lo) / 2 * scale, 4)
                out.append(row); per[iid] += 1; byrace[slug] += 1; n_y += 1
    perrel[y] = n_y
keys = {(x['indicator_id'], x['geography_id'], x['race_group'], x['year']) for x in out}; assert len(keys) == len(out)
out.sort(key=lambda x: (x['year'], x['indicator_id'], x['geography_id'], x['race_group']))
os.makedirs(OUT, exist_ok=True)
json.dump(out, open(os.path.join(OUT, 'rows.json'), 'w'), indent=1)
st = {'rows': len(out), 'by_release': perrel, 'by_indicator': dict(per), 'by_race': dict(byrace), 'flag_unreliable': flagged['unreliable'], 'with_ci': sum(1 for x in out if x['moe'] is not None), 'json_kb': round(os.path.getsize(os.path.join(OUT, 'rows.json')) / 1024)}
json.dump(st, open(os.path.join(OUT, '_stats.json'), 'w'), indent=1)
print(json.dumps(st, indent=1))
