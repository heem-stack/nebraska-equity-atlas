"""Compare the staged NSCH rows with the independent R recomputation (verify_nsch.R). Usage: python verify_nsch.py <R output csv> <summary json>
Agreement: suppression status equal; |value - R| <= 0.01; |ci_low - R| and |ci_high - R| <= 0.1 point; sample_n and sample_num equal; numerator and denominator within 1.
Also reports how close the Taylor SE is to the delete-one-PSU jackknife SE (information, not part of the agreement rule)."""
import csv, json, os, sys, collections
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', '..', '..', '..', 'public', 'data')
rows = []
for f in ('geo_indicators_disability_nsch_state_single_year_2016_2025.json', 'geo_indicators_disability_nsch_state_pooled_2016_2025.json'):
    rows += json.load(open(os.path.join(OUT, f), encoding='utf-8'))
R = {}
for r in csv.DictReader(open(sys.argv[1], encoding='utf-8')):
    R[(r['period'], r['measure'], r['race'])] = r
fl = lambda s: None if s in ('NA', '', None) else float(s)
tot = ok = 0
dis = []
sec = collections.Counter()
se_diff = []
for r in rows:
    mid = r['indicator_id'].replace('dd.nsch.', '')
    if '.pooled_' in mid:
        m, p = mid.split('.pooled_'); per = p.replace('_', '-')
    else:
        m, per = mid, f"{r['year']}-{r['year']}"
    x = R.get((per, m, r['race_group']))
    tot += 1
    if x is None:
        dis.append((r['indicator_id'], r['race_group'], r['year'], 'missing in R')); continue
    problems = []
    n, k = int(float(x['n'])), int(float(x['k']))
    if n != r['sample_n'] or (r.get('sample_num') is not None and k != r['sample_num']):
        problems.append(f"counts n {r['sample_n']} vs {n}, k {r.get('sample_num')} vs {k}")
    rp = fl(x['p'])
    if r.get('suppressed'):
        exp = 'low_n' if n < 30 else 'zero_cases_in_sample'
        if rp is not None or r['suppression_reason'] != exp:
            problems.append(f"suppression {r['suppression_reason']} vs R n={n} k={k}")
    else:
        if rp is None:
            problems.append('R suppressed, staged published')
        else:
            if abs(r['value'] - 100 * rp) > 0.01: problems.append(f"value {r['value']} vs {100*rp:.4f}")
            if abs(r['ci_low'] - 100 * fl(x['lo'])) > 0.1: problems.append(f"ci_low {r['ci_low']} vs {100*fl(x['lo']):.3f}")
            if abs(r['ci_high'] - 100 * fl(x['hi'])) > 0.1: problems.append(f"ci_high {r['ci_high']} vs {100*fl(x['hi']):.3f}")
            if abs(r['numerator'] - fl(x['wnum'])) > 1 or abs(r['denominator'] - fl(x['wden'])) > 1: problems.append('weighted num/den')
            se_diff.append((abs(r['se'] - 100 * fl(x['se_jk'])), r['se'], 100 * fl(x['se_jk']), r['indicator_id'], r['race_group'], r['year'], r['sample_n']))
    if problems:
        dis.append((r['indicator_id'], r['race_group'], r['year'], '; '.join(problems)))
    else:
        ok += 1
pub = sum(1 for r in rows if not r.get('suppressed'))
se_diff.sort(reverse=True)
summary = dict(cells_compared=tot, agree=ok, agreement_rate=round(ok / tot, 5), published_cells=pub, disagreements=dis,
               taylor_vs_jackknife_se=dict(n=len(se_diff), max_abs_diff_pts=round(se_diff[0][0], 3), median_abs_diff_pts=round(sorted(s[0] for s in se_diff)[len(se_diff) // 2], 4),
                                           share_within_0_1pt=round(sum(1 for s in se_diff if s[0] <= 0.1) / len(se_diff), 4), worst5=[list(map(str, s)) for s in se_diff[:5]]))
json.dump(summary, open(sys.argv[2], 'w', encoding='utf-8'), indent=1)
print(json.dumps({k: v for k, v in summary.items() if k != 'disagreements'}, indent=1), '\ndisagreements', len(dis))
for t in dis[:30]: print(t)
