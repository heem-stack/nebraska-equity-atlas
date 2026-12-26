"""Independent verification of ALL staged J2J cells (state x race x year x measure): re-derived from j2j_ne_all.csv.gz (the full all-aggregations file, a
different public file than the j2j_ne_rh_f_gs_n_oslp_u.csv.gz the stage used) with a separate parser. Exact comparison."""
import csv, glob, gzip, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C
RACE = {('A0', 'A0'): 'all', ('A1', 'A1'): 'white', ('A2', 'A1'): 'black', ('A3', 'A1'): 'aian', ('A4', 'A1'): 'asian', ('A5', 'A1'): 'nhpi', ('A7', 'A1'): 'multiracial', ('A0', 'A2'): 'hispanic'}
VAR = {'j2j_job_to_job_hires': 'J2JHire', 'j2j_job_to_job_separations': 'J2JSep', 'j2j_hires_from_nonemployment': 'NEHire', 'j2j_separations_to_nonemployment': 'ENSep'}


def main():
    C.MIN_INTERVAL = 2.0
    p = C.public_file('https://lehd.ces.census.gov/data/j2j/latest_release/ne/j2j/j2j_ne_all.csv.gz', 'j2j_ne_all.csv.gz', shared=('lehd-j2j-ne', 'R2026Q4'))
    q = {}
    with gzip.open(p, 'rt', encoding='utf-8') as fh:
        for r in csv.DictReader(fh):
            if r['geography'] != '31' or r['geo_level'] != 'S' or r['seasonadj'] != 'U' or r['industry'] != '00' or r['ownercode'] != 'A00': continue
            if r['sex'] != '0' or r['agegrp'] != 'A00' or r['education'] != 'E0' or r['firmage'] != '0' or r['firmsize'] != '0': continue
            rg = RACE.get((r['race'], r['ethnicity']))
            if rg: q[(rg, int(r['year']), int(r['quarter']))] = r
    rows = []
    for f in glob.glob(os.path.join(C.OUT, 'geo_indicators_workforce_lehd_j2j_state_*.json')):
        rows += json.load(open(f, encoding='utf-8'))
    ok = bad = sup_ok = sup = 0; bads = []
    for r in rows:
        cells = [q.get((r['race_group'], r['year'], k)) for k in (1, 2, 3, 4)]
        if r['indicator_id'] in VAR:
            v = VAR[r['indicator_id']]
            fl = [c and c['s' + v] for c in cells]; vals = [c and c[v] for c in cells]
            good = all(c and x != '' and f in ('1', '6', '7', '9', '10', '12') for c, x, f in zip(cells, vals, fl))
            exp = float(sum(float(x) for x in vals)) if good else None
        else:
            s = [c and c['J2JSep'] for c in cells]; m = [c and c['MainB'] for c in cells]
            good = all(c and a != '' and b != '' and c['sJ2JSep'] in ('1', '6', '7', '9', '10', '12') and c['sMainB'] in ('1', '6', '7', '9', '10', '12') for c, a, b in zip(cells, s, m))
            exp = round(100 * sum(float(a) for a in s) / (sum(float(b) for b in m) / 4), 2) if good else None
        if r['value'] is None:
            sup += 1; sup_ok += exp is None
            if exp is not None: bads.append((r['indicator_id'], r['race_group'], r['year'], None, exp))
        else:
            if exp is not None and abs(exp - r['value']) < 0.006: ok += 1
            else: bad += 1; bads.append((r['indicator_id'], r['race_group'], r['year'], r['value'], exp))
    res = {'staged_rows': len(rows), 'valued_agree': ok, 'valued_disagree': bad, 'suppressed_rows': sup, 'suppressed_agree': sup_ok, 'disagreements': bads[:20]}
    json.dump(res, open(os.path.join(C.SCRATCH, 'verify_j2j.json'), 'w'), indent=1); print(json.dumps(res, indent=1))


if __name__ == '__main__':
    main()
