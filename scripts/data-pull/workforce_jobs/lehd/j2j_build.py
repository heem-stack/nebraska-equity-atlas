"""J2J (Job-to-Job Flows) for Nebraska: the public LEHD file j2j_ne_rh_f_gs_n_oslp_u.csv.gz (race x ethnicity, state geography, all industries, all
ownership, all sexes/ages/education/firm characteristics, quarterly, seasonally unadjusted; release R2026Q4, data 2000Q2-2025Q4).
Annual = sum of the four quarterly flows (all four need status flag 1 or 6, never 5/-1); rate = 100 x sum(J2JSep) / mean(MainB). State level only: J2J has
no county detail (metro areas exist in lehd .../j2j/latest_release/metro but are not a site geography).
Usage: python j2j_build.py [--years 2010-2025]"""
import argparse, csv, gzip, math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C
import meta as M
from qwi_pull import RH_COMBOS
from qwi_build import write_split, whole, FUZZ, DERIVED

URL = 'https://lehd.ces.census.gov/data/j2j/latest_release/ne/j2j/j2j_ne_rh_f_gs_n_oslp_u.csv.gz'
URL_ALL = 'https://lehd.ces.census.gov/data/j2j/latest_release/ne/j2j/j2j_ne_all.csv.gz'
VARS = [('J2JHire', 'j2j_job_to_job_hires'), ('J2JSep', 'j2j_job_to_job_separations'), ('NEHire', 'j2j_hires_from_nonemployment'), ('ENSep', 'j2j_separations_to_nonemployment')]
INV = {(rc, ec): race for race, (rc, ec) in RH_COMBOS.items()}
OK = {'1', '6', '9', '10', '12', '7'}


def load(path):
    out = {}
    with gzip.open(path, 'rt', encoding='utf-8') as fh:
        for r in csv.DictReader(fh):
            if not (r['geography'] == '31' and r['industry'] == '00' and r['ownercode'] == 'A00' and r['sex'] == '0' and r['agegrp'] == 'A00'
                    and r['education'] == 'E0' and r['firmage'] == '0' and r['firmsize'] == '0' and r['seasonadj'] == 'U' and r['geo_level'] == 'S'):
                continue
            race = INV.get((r['race'], r['ethnicity']))
            if race:
                out[(race, int(r['year']), int(r['quarter']))] = r
    return out


def main(years):
    p = C.public_file(URL, 'j2j_ne_rh_f_gs_n_oslp_u.csv.gz', shared=('lehd-j2j-ne', 'R2026Q4'))
    ver = C.public_file('https://lehd.ces.census.gov/data/j2j/latest_release/ne/j2j/version_j2j.txt', 'j2j_version.txt', shared=('lehd-j2j-ne', 'R2026Q4'))
    vtxt = open(ver).read().strip().splitlines()[0]
    d = load(p)
    rows = []
    for race in RH_COMBOS:
        for y in years:
            qs = [d.get((race, y, q)) for q in (1, 2, 3, 4)]
            for var, ind in VARS:
                if not any(qs):
                    continue
                vals = [None if r is None or r[var] == '' else float(r[var]) for r in qs]
                fl = [None if r is None else r['s' + var] for r in qs]
                ok = all(v is not None and f in OK for v, f in zip(vals, fl))
                fstr = ''.join('-' if f is None else f for f in fl)
                row = {'indicator_id': ind, 'domain': 'workforce', 'geography_id': '31', 'geography_name': 'Nebraska', 'geo_type': 'state', 'geography_level': 'state',
                       'race_group': race, 'raceth_label': C.LABEL[race], 'year': y, 'period': str(y), 'unit': 'count', 'source': f'J2J-{y}', 'vintage': vtxt,
                       'table': 'J2J-RH-state', 'indicator': M.label(ind), 'source_flags': fstr}
                if ok:
                    row.update(value=float(sum(vals)), suppressed=False, quality_flag='fuzzed' if any(f in FUZZ for f in fl) else ('derived' if any(f in DERIVED for f in fl) else 'ok'))
                else:
                    row.update(value=None, suppressed=True, suppression_reason='source_suppressed' if '5' in fl else 'source_not_available')
                rows.append(row)
            # derived separation rate
            sep = [None if r is None or r['J2JSep'] == '' else float(r['J2JSep']) for r in qs]
            mb = [None if r is None or r['MainB'] == '' else float(r['MainB']) for r in qs]
            fs = [None if r is None else (r['sJ2JSep'], r['sMainB']) for r in qs]
            ok = all(s is not None and m is not None and f[0] in OK and f[1] in OK for s, m, f in zip(sep, mb, [x or ('-', '-') for x in fs]))
            if any(qs):
                row = {'indicator_id': 'j2j_job_to_job_separation_rate', 'domain': 'workforce', 'geography_id': '31', 'geography_name': 'Nebraska', 'geo_type': 'state',
                       'geography_level': 'state', 'race_group': race, 'raceth_label': C.LABEL[race], 'year': y, 'period': str(y), 'unit': 'percent', 'source': f'J2J-{y}',
                       'vintage': vtxt, 'table': 'J2J-RH-state', 'indicator': M.label('j2j_job_to_job_separation_rate')}
                if ok:
                    num, den = sum(sep), sum(mb) / 4
                    row.update(value=round(100 * num / den, 2), numerator=num, denominator=whole(den), suppressed=False, quality_flag='derived')
                else:
                    row.update(value=None, suppressed=True, suppression_reason='source_not_available')
                rows.append(row)
    files = {}
    write_split('geo_indicators_workforce_lehd_j2j_state', rows, files, 'j2j_state_by_race')
    import json
    json.dump(files, open(os.path.join(C.SCRATCH, 'j2j_build_files.json'), 'w'), indent=1)
    return rows


if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('--years', default='2010-2025'); a = ap.parse_args()
    y0, _, y1 = a.years.partition('-')
    main(list(range(int(y0), int(y1) + 1)))
