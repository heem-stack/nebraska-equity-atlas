// Re-runs the sanity.mjs checks that matter for the staged IDEA files directly (sanity-scan only reads registered/shard rows):
// DERIVED_MISMATCH (derivedMismatch), NUM_EXCEEDS_DEN, SUBGROUP_EXCEEDS_ALL (count/race > count/all), VALUE_RANGE, COUNT_NOT_INTEGER,
// SENTINEL, suppressed rows with a value, non-suppressed rows without a value, duplicate keys.
// node scripts/data-pull/disability/idea/intake_checks.mjs
import fs from 'node:fs';
import { derivedMismatch } from '../../../data-quality/sanity.mjs';
const files = ['partb_count', 'partb_env', 'partc', 'partb_exit', 'partb_discipline', 'partc_exit'];
const bad = {}; const add = (k, s) => { (bad[k] ??= []).length < 5 && bad[k].push(s); bad[k + '_n'] = (bad[k + '_n'] ?? 0) + 1; };
let n = 0; const keys = new Set(); const cellAll = new Map();
const rows = files.flatMap((f) => JSON.parse(fs.readFileSync(`public/data/geo_indicators_disability_idea_${f}.json`, 'utf8')));
for (const r of rows) {
  n++;
  const k = [r.indicator_id, r.geography_id, r.year, r.race_group].join('|');
  if (keys.has(k)) add('DUP_KEY', k); keys.add(k);
  if (r.suppressed && r.value !== null) add('SUPPRESSED_WITH_VALUE', k);
  if (!r.suppressed && (typeof r.value !== 'number' || !Number.isFinite(r.value))) add('NONSUPPRESSED_NO_VALUE', k);
  if (r.suppressed && !r.suppression_reason) add('NO_REASON', k);
  if (typeof r.value === 'number') {
    if (r.value <= -1e8) add('SENTINEL', k);
    if (r.unit === 'percent_0_100' && (r.value < 0 || r.value > 100)) add('VALUE_RANGE', `${k} ${r.value}`);
    if (r.unit === 'count' && (!Number.isInteger(r.value) || r.value < 0)) add('COUNT_NOT_INTEGER', `${k} ${r.value}`);
    const dm = derivedMismatch(r.value, r.numerator, r.denominator, r.unit, r.per);
    if (dm) add('DERIVED_MISMATCH', `${k}: ${dm}`);
  }
  if (typeof r.numerator === 'number' && typeof r.denominator === 'number' && r.numerator > r.denominator) add('NUM_EXCEEDS_DEN', k);
  if (r.unit === 'count' && r.race_group === 'all' && typeof r.value === 'number') cellAll.set([r.indicator_id, r.year].join('|'), r.value);
}
for (const r of rows) {
  if (r.unit === 'count' && r.race_group !== 'all' && typeof r.value === 'number') {
    const a = cellAll.get([r.indicator_id, r.year].join('|'));
    if (a !== undefined && r.value > a) add('SUBGROUP_EXCEEDS_ALL', `${r.indicator_id} ${r.race_group} ${r.year} ${r.value}>${a}`);
  }
}
console.log(JSON.stringify({ rows: n, violations: bad }, null, 1));
