"""Set `precision_basis` on every id of the education metadata manifests (stat-datawriter request 2026-12-24: 30 of 694 visible nea_edu ids had one).

  python -I scripts/data-pull/education/fixups/apply_precision_basis.py <precision-columns.json>           dry run, prints the table
  python -I scripts/data-pull/education/fixups/apply_precision_basis.py <precision-columns.json> --apply   write (layout of each manifest asserted, atomic, idempotent)

<precision-columns.json> comes from scan_precision_columns.py (per id: valued rows and how many carry moe, se, numerator + denominator, a denominator only).
Vocabulary and meaning (lib/reliability.ts): moe | se | counts | exact_count | modeled | source_publishes_none. The basis only decides what an ABSENT precision means; row moe, se and counts always win.
Rule, evidence first and never a basis the source does not support:
  1. an id that already has a basis keeps it;
  2. OVERRIDE: judged by source (below);
  3. modeled small-area estimates (SAIPE, Model Estimates of Poverty in Schools) -> modeled;
  4. at least 90 percent of the valued rows carry an se -> se (NAEP); carry a moe -> moe (ACS);
  5. a percent whose valued rows all carry numerator and denominator -> counts; any other percent -> source_publishes_none (EDFacts publishes ranges and a denominator, Scorecard shares and NAEP design rates publish nothing);
  6. a count, amount, ratio or FTE index -> exact_count when it is a complete administrative record (CRDC, CCD, IPEDS, NIEER, DHHS roster, EDFacts counts); College Scorecard medians and averages -> source_publishes_none.
"""
import json, os, sys, collections

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..', '..'))
MAN = os.path.join(REPO, 'scripts', 'data-pull', 'manifests')
FILES = ['assess', 'ccd', 'census_ec', 'census', 'crdc', 'highered', 'naep']
APPLY = '--apply' in sys.argv
S = json.load(open([a for a in sys.argv[1:] if not a.startswith('--')][0], encoding='utf-8'))
VOCAB = {'moe', 'se', 'counts', 'exact_count', 'modeled', 'source_publishes_none'}
PCT = {'percent_0_100', 'percent'}
OVERRIDE = {
    # the student-weighted exposure of teacher qualifications is computed from exact school records (student-equivalent numerator), a deterministic quantity
    'nea_edu_crdc_teachers_certified_exposure_pct': 'exact_count', 'nea_edu_crdc_teachers_inexperienced_exposure_pct': 'exact_count',
    # EDFacts adjusted cohort graduation rate by group: ranges and a denominator, no standard error
    'nea_edu_edfacts_acgr_pct_sg_foster_care': 'source_publishes_none',
}


def layout(raw):
    for nl in ('\n', '\r\n'):
        for tail in ('', '\n', '\r\n'):
            for ea in (False, True):
                s = json.dumps(json.loads(raw.decode('utf-8')), indent=1, ensure_ascii=ea).replace('\n', nl) + tail
                if s.encode('utf-8') == raw:
                    return nl, tail, ea
    return None


def basis_of(i, m):
    if m.get('precision_basis'):
        return m['precision_basis'], 'already set'
    if i in OVERRIDE:
        return OVERRIDE[i], 'override'
    src = (m.get('source') or '')
    c = S.get(i, {}); v = c.get('valued', 0); unit = m.get('unit')
    if 'Small Area Income and Poverty' in src or 'Model Estimates of Poverty' in src:
        return 'modeled', 'model-based small-area estimate'
    if v and c.get('se', 0) / v >= 0.9:
        return 'se', f"se on {c['se']} of {v} valued rows (the source publishes standard errors)"
    if v and c.get('moe', 0) / v >= 0.9:
        return 'moe', f"moe on {c['moe']} of {v} valued rows"
    if unit in PCT:
        if v and c.get('num_den', 0) == v:
            return 'counts', f'numerator and denominator on all {v} valued rows'
        return 'source_publishes_none', (f"no numerator/denominator on {v - c.get('num_den', 0)} of {v} valued rows" if v else 'no valued rows')
    if 'College Scorecard' in src:
        return 'source_publishes_none', 'College Scorecard publishes no standard error for medians and averages'
    return 'exact_count', 'complete administrative record (no sampling error)'


report = {}; tally = collections.Counter(); plans = {}
for n in FILES:
    f = os.path.join(MAN, f'education_{n}_indicator_metadata.json')
    raw = open(f, 'rb').read(); lay = layout(raw); assert lay, f'layout not reproducible: {f}'
    d = json.loads(raw.decode('utf-8')); ch = 0
    for i, m in d.items():
        b, why = basis_of(i, m)
        assert b in VOCAB, (i, b)
        report[i] = dict(basis=b, why=why, manifest=n, unit=m.get('unit'))
        tally[(n, b)] += 1
        if m.get('precision_basis') != b:
            m['precision_basis'] = b; ch += 1
    plans[f] = (d, lay, ch)
for (n, b), k in sorted(tally.items()):
    print(f'{n:10s} {b:22s} {k}')
print('ids', len(report), 'to write', sum(p[2] for p in plans.values()))
json.dump(report, open(os.path.join(os.path.dirname(sys.argv[1]), 'precision-basis-education.json'), 'w'), indent=1)
if APPLY:
    for f, (d, (nl, tail, ea), ch) in plans.items():
        if not ch:
            continue
        out = (json.dumps(d, indent=1, ensure_ascii=ea).replace('\n', nl) + tail).encode('utf-8')
        assert json.loads(out.decode('utf-8')) == d
        open(f + '.tmp', 'wb').write(out); os.replace(f + '.tmp', f)
        print('written', os.path.basename(f), ch)
else:
    print('dry run (pass --apply to write)')
