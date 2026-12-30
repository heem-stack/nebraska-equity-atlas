"""source-verify recipe bridge worker: loads a pull generator's own spec code and resolves its label predicates against the label map of one vintage.

Protocol (JSON lines on stdin / stdout, one answer per request):
  first line  {"dir": "<generator folder>", "bridge": "<python source defining build_instances()>"}
  {"op": "list"}                                    -> {"instances": [ {meta without callables} ]}
  {"op": "resolve", "i": n, "table": "C27004", "labels": {"C27004_005E": "Estimate!!Total:!!Male:!!..."}}
                                                    -> {"num": [var, ...], "den": [var, ...] | null} or {"error": "..."}
No network and no key: it only reads declarations. Stdout carries JSON only.
"""
import json
import sys

init = json.loads(sys.stdin.readline())
sys.path.insert(0, init['dir'])
G = {}
exec(init['bridge'], G)
INST = G['build_instances']()


def meta(i):
    return {k: v for k, v in i.items() if not callable(v)}


for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    req = json.loads(line)
    try:
        if req['op'] == 'list':
            out = {'instances': [meta(i) for i in INST]}
        else:
            num, den = INST[req['i']]['resolve'](req['table'], req['labels'])
            out = {'num': list(num), 'den': None if den is None else list(den)}
    except Exception as e:  # a layout the generator itself would skip: reported, not fatal
        out = {'error': (type(e).__name__ + ': ' + str(e))[:200]}
    sys.stdout.write(json.dumps(out) + '\n')
    sys.stdout.flush()
