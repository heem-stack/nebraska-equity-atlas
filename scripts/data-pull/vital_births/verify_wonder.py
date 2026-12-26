"""Independent verification of the WONDER-derived LBW / preterm rows.

(a) Re-parse the raw export with a minimal tab splitter (not the csv module) and re-derive visible counts per group.
(b) Brute-force the bounds: every hidden cell is an integer 0-9; the share is monotone in each hidden cell, so its extremes sit at the
    corners {0, 9}. Enumerate all corners (groups with <= 14 hidden cells) and compare with bounds_low / bounds_high of the staged rows.
(c) Every published (non-suppressed) value lies inside its bounds and its one-decimal display equals both bounds' one-decimal display.
(d) Cross-source: the all-race LBW bounds contain the NCHS DQS state LBW (data.cdc.gov ga7k-kycn) for every year 2016-2023.
(e) Sanity: visible births per year are within 3% of the Census PEP births of the overlapping July-June periods.
"""
import itertools
import json
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402

HEALTH = r'C:\Users\meeha\Desktop\State of Black Nebraska\Health'
FILES = {'birthweight': 'wonder_ne_natality_by_race_birthweight_2016_2024.tsv', 'gestation': 'wonder_ne_natality_by_race_gestation_2016_2024.tsv'}
NUM = {'birthweight': {'lbw': {'01', '02', '03', '04', '05'}, 'vlbw': {'01', '02', '03'}, 'valid': {f'{i:02d}' for i in range(1, 12)}},
       'gestation': {'preterm': {'01', '02', '03', '04', '05'}, 'very_preterm': {'01', '02', '03'}, 'valid': {f'{i:02d}' for i in range(1, 11)}}}
IND = {'lbw': 'nea_births_wonder_lbw_pct', 'vlbw': 'nea_births_wonder_vlbw_pct', 'preterm': 'nea_births_wonder_preterm_pct', 'very_preterm': 'nea_births_wonder_very_preterm_pct'}
RACE = {'American Indian or Alaska Native': 'aian', 'Asian': 'asian', 'Black or African American': 'black', 'More than one race': 'multiracial',
        'Native Hawaiian or Other Pacific Islander': 'nhpi', 'White': 'white'}


def raw_cells(path):
    cells = {}
    for line in open(path, encoding='utf-8-sig'):
        line = line.rstrip('\r\n')
        if line.startswith('"---"'):
            break
        parts = line.split('\t')
        if len(parts) != 8 or parts[0] == '"Notes"' or parts[1] == '':
            continue
        yr, race, code, n = int(parts[1].strip('"')), parts[3].strip('"'), parts[6].strip('"'), int(parts[7])
        cells[(RACE[race], yr, code)] = n
    return cells


def corner_bounds(cells, races, years, num_codes, valid):
    S_num = S_den = 0
    num_hidden = other_hidden = 0
    for r in races:
        for y in years:
            for code in sorted(valid):
                n = cells.get((r, y, code))
                if n is None:
                    if code in num_codes:
                        num_hidden += 1
                    else:
                        other_hidden += 1
                else:
                    S_den += n
                    if code in num_codes:
                        S_num += n
    if num_hidden + other_hidden > 14:
        return None
    lo, hi = 1.0, 0.0
    for corner in itertools.product((0, 9), repeat=num_hidden + other_hidden):
        xn = sum(corner[:num_hidden])
        xo = sum(corner[num_hidden:])
        p = (S_num + xn) / (S_den + xn + xo)
        lo, hi = min(lo, p), max(hi, p)
    return lo * 100, hi * 100


def main():
    dqs = {int(x['time_period']): float(x['estimate']) for x in c.http_json('https://data.cdc.gov/resource/ga7k-kycn.json?%24where=state_fips%3D%2731%27&%24limit=100')}
    pep = {r['year']: r['value'] for r in c.load_rows('geo_indicators_vital_births_nchs_statecounty.json')
           if r['indicator_id'] == 'nea_births_pep_births_count' and r['geography_level'] == 'state'}
    out = {'groups_checked': 0, 'counts_match': 0, 'bounds_match_bruteforce': 0, 'bruteforce_skipped_too_many_hidden': 0, 'published_inside_bounds_and_display_exact': 0, 'published': 0,
           'dqs_containment': {}, 'births_vs_pep': {}, 'failures': []}
    for rc, fn in FILES.items():
        cells = raw_cells(os.path.join(HEALTH, fn))
        rows = c.load_rows(f'geo_indicators_vital_births_wonder_{rc}_state_2016_2024.json')
        years = sorted({k[1] for k in cells})
        valid = NUM[rc]['valid']
        for key, codes in ((k, v) for k, v in NUM[rc].items() if k != 'valid'):
            for r in rows:
                if r['indicator_id'] not in (IND[key], IND[key] + '_pooled'):
                    continue
                races = [r['race_group']] if r['race_group'] != 'all' else sorted(RACE.values())
                ys = [r['year']] if r.get('data_window') is None else years
                sn = sd = 0
                for rr in races:
                    for y in ys:
                        for code in valid:
                            n = cells.get((rr, y, code))
                            if n is not None:
                                sd += n
                                sn += n if code in codes else 0
                out['groups_checked'] += 1
                if (sn, sd) == (r['numerator'], r['denominator']):
                    out['counts_match'] += 1
                else:
                    out['failures'].append(('counts', r['indicator_id'], r['race_group'], r['year'], (sn, sd), (r['numerator'], r['denominator'])))
                b = corner_bounds(cells, races, ys, codes, valid)
                if b is None or sd < 100:
                    out['bruteforce_skipped_too_many_hidden'] += 1
                elif r.get('bounds_low') is None:
                    # exact (no hidden valid cell): bounds are the value itself
                    if abs(b[0] - b[1]) < 1e-9 and r['value'] is not None and abs(b[0] - r['value']) < 1e-3:
                        out['bounds_match_bruteforce'] += 1
                    else:
                        out['failures'].append(('exact', r['indicator_id'], r['race_group'], r['year'], b, r['value']))
                elif abs(b[0] - r['bounds_low']) < 5e-3 and abs(b[1] - r['bounds_high']) < 5e-3:
                    out['bounds_match_bruteforce'] += 1
                else:
                    out['failures'].append(('bounds', r['indicator_id'], r['race_group'], r['year'], b, (r['bounds_low'], r['bounds_high'])))
                if not r['suppressed']:
                    out['published'] += 1
                    lo, hi = (r.get('bounds_low'), r.get('bounds_high')) if r.get('bounds_low') is not None else (r['value'], r['value'])
                    if lo - 1e-6 <= r['value'] <= hi + 1e-6 and round(lo, 1) == round(hi, 1):
                        out['published_inside_bounds_and_display_exact'] += 1
                    else:
                        out['failures'].append(('published', r['indicator_id'], r['race_group'], r['year'], lo, hi, r['value']))
                if rc == 'birthweight' and key == 'lbw' and r['race_group'] == 'all' and r.get('data_window') is None and r['year'] in dqs:
                    lo, hi = r.get('bounds_low', r['value']), r.get('bounds_high', r['value'])
                    if lo is None:
                        continue
                    out['dqs_containment'][str(r['year'])] = {'dqs': dqs[r['year']], 'bounds': [round(lo, 3), round(hi, 3)], 'inside': lo - 0.005 <= dqs[r['year']] <= hi + 0.005}
        if rc == 'birthweight':
            for y in years:
                vis = sum(n for (rr, yy, code), n in cells.items() if yy == y)
                p = [pep[yy] for yy in (y, y + 1) if yy in pep]
                if p:
                    out['births_vs_pep'][str(y)] = {'wonder_visible_births': vis, 'pep_jul_jun_ending_y_and_y+1_mean': round(sum(p) / len(p), 1), 'ratio': round(vis / (sum(p) / len(p)), 3)}
    out['dqs_all_inside'] = all(v['inside'] for v in out['dqs_containment'].values()) if out['dqs_containment'] else None
    c.dump_json(os.path.join(c.STAGE, 'verify_wonder.json'), out, indent=1)
    print(json.dumps({k: v for k, v in out.items() if k != 'failures'}, indent=1)[:3500])
    print('failures', len(out['failures']), out['failures'][:5])


if __name__ == '__main__':
    main()
