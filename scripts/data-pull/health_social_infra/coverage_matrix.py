"""Step-1 coverage matrix for the health domain (registry domains health, health_insurance, environmental_health, child_family_welfare).
For every registered id: rows per (geography level, race group, year) split published / suppressed, from every public/data file that carries the id.
Usage: python -I coverage_matrix.py [out_prefix]  -> <prefix>.json and <prefix>.md"""
import json, os, sys, glob, collections, re
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
D = os.path.join(ROOT, 'public', 'data')
reg = json.load(open(os.path.join(D, 'indicator_registry.json'), encoding='utf-8'))['indicators']
DOM = {'health', 'health_insurance', 'environmental_health', 'child_family_welfare'}
ids = {k for k, v in reg.items() if v.get('domain') in DOM}
MAN = os.path.join(ROOT, 'scripts', 'data-pull', 'manifests')
for mf in ('health_places_indicator_metadata.json', 'health_cdc_brfss_indicator_metadata.json', 'health_nchs_cvd_indicator_metadata.json'):
    if os.path.exists(os.path.join(MAN, mf)):
        for k, v in json.load(open(os.path.join(MAN, mf), encoding='utf-8')).items():
            if k not in reg: reg[k] = {'label': v.get('label'), 'domain': v.get('domain')}
            ids.add(k)  # new ids not yet in the registry are still measured
LV = {'1': 'state', '2': 'county', '3': 'county', '4': 'county', '7': 'place', 'city': 'place', 'zip': 'zcta', 'ZCTA': 'zcta', 'City': 'place', 'County': 'county', 'State': 'state'}
def level(r):
    g = str(r.get('geography_level') or r.get('geo_type') or '').strip()
    if not g:
        gid = str(r.get('geography_id') or r.get('geo_code_long') or r.get('geo_id') or '')
        g = 'state' if gid in ('31', 'NE') else 'county' if re.fullmatch(r'31\d{3}', gid) else 'zcta' if re.fullmatch(r'6[89]\d{3}', gid) else 'tract' if re.fullmatch(r'\d{11}', gid) else 'place' if gid.startswith(('City:', 'city_')) or re.fullmatch(r'31\d{5}', gid) else '?'
    return LV.get(g, g.lower())
def race(r):
    return str(r.get('race_group') or r.get('raceth_label') or r.get('race_label') or r.get('raceth') or r.get('race_code') or '?')
def year(r):
    y = r.get('year', r.get('vintage_year'))
    return str(y)
mat = {}
files = sorted(f for f in os.listdir(D) if f.endswith('.json') and (f.startswith('geo_') or f.startswith('health_zcta')) and not re.search(r'_(civic|criminal|demographics|economics|education_acs|housing|workforce|social_services|infrastructure)_', f) or f in ('geo_indicators_education_kidscount.json',))
for f in files:
    p = os.path.join(D, f)
    if os.path.getsize(p) > 40e6: continue
    try: rows = json.load(open(p, encoding='utf-8-sig'))
    except Exception: continue
    if isinstance(rows, dict): rows = rows.get('records') or rows.get('rows') or rows.get('data') or []
    if not isinstance(rows, list): continue
    for r in rows:
        if not isinstance(r, dict): continue
        i = r.get('indicator_id')
        if i not in ids: continue
        m = mat.setdefault(i, {'label': reg[i].get('label'), 'domain': reg[i].get('domain'), 'files': set(), 'cells': collections.defaultdict(lambda: [0, 0])})
        m['files'].add(f)
        sup = bool(r.get('suppressed')) or r.get('value') is None
        m['cells'][(level(r), race(r), year(r))][1 if sup else 0] += 1
out = {}
for i, m in sorted(mat.items()):
    lv = collections.defaultdict(lambda: {'races': set(), 'years': set(), 'pub': 0, 'sup': 0})
    for (l, rc, y), (a, b) in m['cells'].items():
        lv[l]['races'].add(rc); lv[l]['years'].add(y); lv[l]['pub'] += a; lv[l]['sup'] += b
    out[i] = {'label': m['label'], 'domain': m['domain'], 'files': sorted(m['files']),
              'levels': {l: {'races': sorted(v['races']), 'years': sorted(v['years']), 'published_rows': v['pub'], 'suppressed_rows': v['sup']} for l, v in sorted(lv.items())},
              'cells': {f'{l}|{rc}|{y}': v for (l, rc, y), v in m['cells'].items()}}
missing = sorted(ids - set(out))
prefix = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'scripts', 'data-pull', 'reports', 'health_coverage_matrix')
json.dump({'ids_in_registry': len(ids), 'ids_with_rows': len(out), 'ids_without_rows': missing, 'matrix': out}, open(prefix + '.json', 'w', encoding='utf-8'))
with open(prefix + '.md', 'w', encoding='utf-8') as f:
    f.write(f'# Health domain coverage matrix\n\nRegistry ids in scope: {len(ids)}; with rows in a data file: {len(out)}; without rows: {len(missing)}\n\n| id | label | levels (races x years; published/suppressed rows) |\n|---|---|---|\n')
    for i, v in out.items():
        lvs = '; '.join(f"{l}: {len(x['races'])}r x {len(x['years'])}y ({x['published_rows']}/{x['suppressed_rows']})" for l, x in v['levels'].items())
        f.write(f"| {i} | {v['label']} | {lvs} |\n")
    if missing: f.write('\n## Registered ids with no rows\n' + '\n'.join('- ' + m for m in missing) + '\n')
print(len(ids), len(out), len(missing))
