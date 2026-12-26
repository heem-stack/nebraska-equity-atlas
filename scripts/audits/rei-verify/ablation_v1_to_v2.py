"""
Quantifies, on the 94 geographies that carried per-indicator detail in the v1 REI (state + 93 counties), what each root cause did to the published
scores and ranks. Inputs: the pristine v1 snapshot (race_rrs per indicator), the live (stale-registry-filtered) v1 file, the v2 files.
  python -I scripts/audits/rei-verify/ablation_v1_to_v2.py --v1 <rei_scores.v1.json> --v1-live <published rei_scores.json before regeneration> --out <dir>
Steps (each adds ONE change to the previous one, same indicators, same groups):
  A  v1 as published                : 100 - mean domain( mean ind( 100*mean_g |RR_g - 1| ) ), reference = mean of the group values
  B  A with the White reference     : RR_g / RR_white, still |.|, White not a scored group
  C  B with direction applied       : parity = 100*min(1, perf), perf = v/R (higher_better) or R/v (lower_better)
Then v2 (current sources, reliability rules, held indicators, vintage gate) is read from the published v2 file.
"""
import json, argparse, math, collections, csv
from pathlib import Path
import numpy as np
from scipy.stats import spearmanr
ap = argparse.ArgumentParser()
ap.add_argument('--v1'); ap.add_argument('--v1-live'); ap.add_argument('--out'); ap.add_argument('--data', default='public/data')
a = ap.parse_args()
D = Path(a.data); out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
reg = json.load(open(D / 'indicator_registry.json', encoding='utf8'))['indicators']
v1 = {g['geo_id']: g for g in json.load(open(a.v1, encoding='utf8'))}
live = {g['geo_id']: g for g in json.load(open(a.v1_live, encoding='utf8'))}
v2 = {g['geo_id']: g for g in json.load(open(D / 'rei_scores.json', encoding='utf8'))}
def elig(i):
    m = reg.get(i); return bool(m) and m.get('comparableAcrossRaces') is True and not m.get('composition') and not m.get('hidden') and m.get('unit') not in ('count','ratio','index','zscore','quantile','quintile','percentile','percent_change')
def direction(i): return reg.get(i, {}).get('direction')
def r1_tier(rei, dom):
    worst = max(dom.values()) if dom else 0
    if rei >= 70 and worst > 50: return 'Mixed equity'
    return 'Strong equity' if rei >= 70 else 'Moderate equity' if rei >= 50 else 'Significant disparity' if rei >= 30 else 'Severe disparity'
def v2_tier(rei, dom):
    s = math.floor(rei + .5); w = math.floor(min(dom.values()) + .5)
    if s >= 91: return 'Mixed equity' if w < 67 else 'Strong equity'
    return 'Moderate equity' if s >= 67 else 'Significant disparity' if s >= 50 else 'Severe disparity'
steps = {k: {} for k in 'ABC'}; domsteps = {k: {} for k in 'ABC'}
for gid, g in v1.items():
    if not any(d.get('indicators') for d in (g.get('domains') or {}).values()): continue
    dom = {k: [] for k in 'ABC'}
    for dn, d in g['domains'].items():
        ia, ib, ic = [], [], []
        for i in d['indicators']:
            if not elig(i['indicator_id']): continue
            rr = i['race_rrs']; dirn = direction(i['indicator_id'])
            ia.append(100 * np.mean([abs(v - 1) for v in rr.values()]))
            if 'white' not in rr or len(rr) < 3 or not rr['white']: continue
            rel = {r: v / rr['white'] for r, v in rr.items() if r != 'white'}  # = value_g / value_white
            ib.append(100 * np.mean([abs(v - 1) for v in rel.values()]))
            if dirn not in ('higher_better', 'lower_better'): continue
            ic.append(np.mean([100 * min(1, (v if dirn == 'higher_better' else (1 / v if v else math.inf))) for v in rel.values()]))
        if ia: dom['A'].append(('d', dn, np.mean(ia)))
        if ib: dom['B'].append(('d', dn, np.mean(ib)))
        if ic: dom['C'].append(('d', dn, np.mean(ic)))
    if dom['A']: steps['A'][gid] = float(np.clip(100 - np.mean([x[2] for x in dom['A']]), 0, 100))
    if dom['B']: steps['B'][gid] = float(np.clip(100 - np.mean([x[2] for x in dom['B']]), 0, 100))
    if dom['C']: steps['C'][gid] = np.mean([x[2] for x in dom['C']])
common = sorted(set(steps['A']) & set(steps['B']) & set(steps['C']))
cty = [g for g in common if g != '31']
def rank(d, ids):  # 1 = highest REI
    srt = sorted(ids, key=lambda i: -d[i]); return {i: 1 + sum(1 for j in ids if d[j] > d[i]) for i in ids}
res = {'geosWithDetail': len(common), 'counties': len(cty)}
rk = {k: rank(steps[k], cty) for k in 'ABC'}
for k in 'ABC': res[f'step{k}_state'] = round(float(steps[k]['31']), 2)
res['published_v1_state'] = live['31']['rei']; res['v1_recomputed_with_todays_registry_state'] = round(float(steps['A']['31']), 2)
def cmp(x, y, label):
    d = np.array([steps[x][g] - steps[y][g] for g in cty]); rho = spearmanr([steps[x][g] for g in cty], [steps[y][g] for g in cty]).correlation
    shift = [abs(rk[x][g] - rk[y][g]) for g in cty]
    res[label] = {'meanAbsScoreChange': round(float(np.mean(np.abs(d))), 2), 'maxAbsScoreChange': round(float(np.max(np.abs(d))), 2), 'spearman': round(float(rho), 3), 'countiesRankMoved>10': int(sum(s > 10 for s in shift)), 'countiesRankMoved>20': int(sum(s > 20 for s in shift)), 'meanAbsRankMove': round(float(np.mean(shift)), 1)}
cmp('A', 'B', 'ref_mean_of_groups_to_White'); cmp('B', 'C', 'direction_and_cap_applied'); cmp('A', 'C', 'both')
# stale file vs the same generator re-run today
stale = [g for g in cty if abs(live[g]['rei'] - steps['A'][g]) > 0.05]
res['published_v1_file_stale_vs_todays_registry'] = {'countiesWhoseScoreChanges': len(stale), 'maxChange': round(max(abs(live[g]['rei'] - steps['A'][g]) for g in cty), 2)}
# tiers: v1 published vs what step C would say vs v2
t_changed = 0; rows = []
v1c = [g for g in v1 if v1[g]['geo_type'] == 'county']
for gid in sorted(v2, key=lambda x: (v2[x]['geo_type'], x)):
    n = v2[gid]; o = live.get(gid)
    old_tier = r1_tier(o['rei'], o['domain_scores']) if o and o.get('rei') is not None else None
    rows.append({'geo_id': gid, 'geo_type': n['geo_type'], 'name': n.get('name'), 'v1_rei': o['rei'] if o else None, 'v1_tier': old_tier, 'v1_n_domains': o['n_domains'] if o else None, 'v1_detail_available': o.get('detail_available') if o else None,
                 'stepC_parity_same_inputs': round(float(steps['C'][gid]), 2) if gid in steps['C'] else None, 'v2_status': n['status'], 'v2_rei': n['rei'], 'v2_tier': n['tier'], 'v2_rank': n['rank'], 'v2_rank_of': n['rank_of'], 'v2_range_lo': n['rei_range'][0] if n['rei_range'] else None, 'v2_range_hi': n['rei_range'][1] if n['rei_range'] else None, 'v2_reason': n['reason']})
old_rank = {}
cs = [r for r in rows if r['geo_type'] == 'county' and r['v1_rei'] is not None]
srt = sorted(cs, key=lambda r: -r['v1_rei']); 
for r in cs: r['v1_rank_among_93_counties'] = 1 + sum(1 for q in cs if q['v1_rei'] > r['v1_rei'])
with open(out / 'rei_v1_vs_v2_ledger.csv', 'w', newline='', encoding='utf8') as f:
    keys = list(rows[0].keys()) + ['v1_rank_among_93_counties']
    w = csv.DictWriter(f, fieldnames=keys, extrasaction='ignore'); w.writeheader(); w.writerows(rows)
cnt = collections.Counter((r['geo_type'], r['v2_status']) for r in rows)
res['v2_status_counts'] = {f'{k[0]}:{k[1]}': v for k, v in cnt.items()}
res['v1_published_rows'] = {'total': len(live), 'with_a_score_shown': len(live), 'cities_without_any_indicator_detail': sum(1 for g in live.values() if g.get('detail_available') is False)}
res['v1_tier_counts_counties'] = dict(collections.Counter(r['v1_tier'] for r in rows if r['geo_type'] == 'county'))
res['v2_tier_counts_rated'] = dict(collections.Counter(r['v2_tier'] for r in rows if r['v2_status'] == 'rated'))
rt = [r for r in rows if r['geo_type'] in ('state', 'county') and r['v2_status'] == 'rated']
res['rated_v2_geos_tier_vs_v1'] = [{'geo': r['name'], 'v1': (r['v1_rei'], r['v1_tier']), 'v2': (r['v2_rei'], r['v2_tier']), 'v1_rank_of_93': r.get('v1_rank_among_93_counties'), 'v2_rank': r['v2_rank']} for r in rt]
json.dump(res, open(out / 'rei_ablation.json', 'w'), indent=1)
print(json.dumps(res, indent=1))
