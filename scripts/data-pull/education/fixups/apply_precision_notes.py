#!/usr/bin/env python
"""Precision wording for the EDFacts count series (reliability ask 2026-12-24). Idempotent; --apply writes.
    python -I scripts/data-pull/education/fixups/apply_precision_notes.py [--apply]
The source publishes no standard error or margin of error for these counts: say so in the definition and flag it machine-readably
(precision_published: false) so the site can show 'source publishes no precision' honestly. Layout: indent 1, CRLF, no trailing newline."""
import json, re, sys, os
F = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'manifests', 'education_assess_indicator_metadata.json')
text = open(F, encoding='utf-8', newline='').read()
m = json.loads(text)
dump = lambda o: json.dumps(o, indent=1, ensure_ascii=False).replace('\n', '\r\n')
assert dump(m) == text, 'layout not reproducible'
ids = [k for k in m if re.fullmatch(r'nea_edu_edfacts_(read_tested_count|math_tested_count|acgr_cohort_count|chronic_absent_count(_sg_.+)?)', k)]
EXACT = (' Precision: the source publishes no standard error or margin of error for this count. It is an administrative count of the students in the '
         'collection (not a sample), so no sampling error applies (precision basis: exact count).')
NOISE = (' Precision: the source publishes no standard error or margin of error for this count, and the Department adds disclosure-avoidance noise to '
         'small cells, so single small counts are approximate (precision basis: source publishes none).')
n = 0
for k in ids:
    e = m[k]
    if 'Precision: the source publishes no standard error' not in e['definition']:
        e['definition'] += NOISE if 'chronic' in k else EXACT; n += 1
    if e.get('precision_published') is not False:
        e['precision_published'] = False; n += 1
print({'ids': len(ids), 'edits': n})
if '--apply' in sys.argv and n:
    open(F, 'w', encoding='utf-8', newline='').write(dump(m))

# ---- precision_basis (registry field decided by main; topic-reliability 2026-12-24) ----
# moe | se | counts | exact_count | modeled | source_publishes_none. Only where the source supports it.
#   EDFacts tested and cohort counts: published direct counts (num_valid, cohort_num), complete administrative -> exact_count
#   EDFacts chronic absent counts (all + 5 subgroups): Department noise added, no SE or MOE published -> source_publishes_none
#   CRDC FTE counts (7): school-reported complete census, no SE -> exact_count
# Not set here (registry-only ids, see the hand-over note): ccd_enrollment_share, the 11 CRDC percent ids, Scorecard completion (counts: numerator
# and denominator are carried), Scorecard net price and median debt of completers (source_publishes_none; the audit's 'se' is unsupported).
# Left unset on purpose: nea_edu_crdc_teachers_certified_share_count and ..._inexperienced_share_count (shares typed index; counts not carried).
import re as _re
BASIS_FILES = {
    'education_assess_indicator_metadata.json': lambda k: 'exact_count' if _re.fullmatch(r'nea_edu_edfacts_(read_tested_count|math_tested_count|acgr_cohort_count)', k) else ('source_publishes_none' if _re.fullmatch(r'nea_edu_edfacts_chronic_absent_count(_sg_.+)?', k) else None),
    'education_crdc_indicator_metadata.json': lambda k: 'exact_count' if _re.fullmatch(r'nea_edu_crdc_(teachers|teachers_certified|teachers_first_year|teachers_second_year|teachers_absent_over_10_days|counselors|security_officers)_fte_count', k) else None,
}
MAN = os.path.dirname(os.path.abspath(F))
for fn, rule in BASIS_FILES.items():
    p = os.path.join(MAN, fn)
    t2 = open(p, encoding='utf-8', newline='').read()
    m2 = json.loads(t2)
    assert dump(m2) == t2, 'layout not reproducible ' + fn
    n2 = 0; seen = 0
    for k, e in m2.items():
        b = rule(k)
        if b:
            seen += 1
            if e.get('precision_basis') != b:
                e['precision_basis'] = b; n2 += 1
    print({'file': fn, 'ids': seen, 'precision_basis_edits': n2})
    if '--apply' in sys.argv and n2:
        open(p, 'w', encoding='utf-8', newline='').write(dump(m2))
