"""Generate the handoff table (file x indicator_id: geo types, years, races, unit, rows, suppressed) as markdown + json."""
import sys, collections
sys.path.insert(0, __import__('os').path.dirname(__file__))
from _jcommon import *

FILES = sorted(p for p in OUT.glob('geo_indicators_*.json') if any(t in p.name for t in
        ('_fbi_cde_', '_census_gq_', '_civic_acs5_race_', '_civic_cps_voting_', '_college_scorecard_')))
reg = json.loads((MANIFEST_DIR / 'justice.json').read_text(encoding='utf8'))['sources'].get('indicator_registry', {})
by = collections.defaultdict(lambda: {'files': set(), 'geo': collections.Counter(), 'years': set(), 'races': set(), 'rows': 0, 'sup': 0, 'unit': None})
for p in FILES:
    for r in json.loads(p.read_text(encoding='utf8')):
        b = by[r['indicator_id']]
        b['files'].add(p.name); b['geo'][r['geo_type']] += 1; b['years'].add(r['year']); b['races'].add(r['race_group']); b['rows'] += 1
        b['sup'] += r['suppressed']; b['unit'] = r['unit']
lines = ['| indicator_id | unit | geo types (rows) | years | race groups | rows | suppressed | file(s) |', '|---|---|---|---|---|---|---|---|']
tab = {}
for i, b in sorted(by.items()):
    ys = sorted(b['years']); yr = f'{ys[0]}-{ys[-1]}' if len(ys) > 1 else str(ys[0])
    fl = sorted(b['files']); fshow = fl[0] if len(fl) == 1 else f'{fl[0]} … ({len(fl)} files)'
    lines.append(f"| `{i}` | {b['unit']} | {', '.join(f'{k} {v}' for k, v in b['geo'].items())} | {yr} ({len(ys)} pts) | {', '.join(sorted(b['races']))} | {b['rows']} | {b['sup']} | {fshow} |")
    tab[i] = {'unit': b['unit'], 'geo': dict(b['geo']), 'years': ys, 'races': sorted(b['races']), 'rows': b['rows'], 'suppressed': b['sup'], 'files': fl}
md = '\n'.join(lines)
(MANIFEST_DIR / 'justice_handoff_table.md').write_text(md, encoding='utf8')
(MANIFEST_DIR / 'justice_handoff_table.json').write_text(json.dumps(tab, indent=1), encoding='utf8')
print(md)
print(len(by), 'indicator_ids;', sum(v['rows'] for v in by.values()), 'rows;', len(FILES), 'files')
