// Carry the exact numerator on the two legacy decennial / PEP share series of this domain (reliability ask 2026-12-24).
//
//   dec_pl94171_population_share   (geo_indicators_demographics_dec_pl94171_2010_2020.json)  numerator = dec_pl94171_population of the group
//   pep_v2025_population_share     (geo_indicators_demographics_pep_v2025_2020_2025.json)    numerator = pep_v2025_population of the group
//
// Both files already carry `denominator` (the all-race total). The numerator is NOT recomputed from the rounded share: it is the exact count row
// of the same file for the same geography, race group and year (an exact decennial tabulation, or the PEP estimate). Every join is checked:
//   (1) the count exists, (2) the denominator equals the all-race count of the same geography and year, (3) round(100 * numerator / denominator, 2)
//   equals the published value. A row failing a check gets NO numerator and is listed; the script exits 1 when any row fails.
// Values and every other field are untouched. Files are rewritten atomically in the layout of the original (one compact JSON line); the numerator
// is inserted before `denominator`. Idempotent: rows that already carry a numerator are verified, not rewritten.
//
// Usage: node scripts/data-pull/demographics/carry_counts.mjs [--dry] [--out-dir <dir>]   (--dry verifies and reports, writes nothing)
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib/client.mjs';

const DRY = process.argv.includes('--dry');
const i = process.argv.indexOf('--out-dir');
const OUT = i >= 0 ? path.resolve(process.argv[i + 1]) : path.join(ROOT, 'public', 'data');
const SRC = path.join(ROOT, 'public', 'data');
const JOBS = [
  { file: 'geo_indicators_demographics_dec_pl94171_2010_2020.json', shareId: 'dec_pl94171_population_share', countId: 'dec_pl94171_population' },
  { file: 'geo_indicators_demographics_pep_v2025_2020_2025.json', shareId: 'pep_v2025_population_share', countId: 'pep_v2025_population' },
];
const r2 = (x) => Math.round(x * 100) / 100;
const key = (r) => [r.geography_level, r.geography_id, r.year].join('|');

let failed = 0;
const report = [];
for (const job of JOBS) {
  const src = path.join(SRC, job.file);
  const text = fs.readFileSync(src, 'utf8');
  const rows = JSON.parse(text);
  if (JSON.stringify(rows) + '\n' !== text) throw new Error(`${job.file}: layout is not the compact one-line form this script reproduces`);
  const count = new Map(); // geo|year|race -> exact count
  const total = new Map(); // geo|year -> all-race count
  for (const r of rows) {
    if (r.indicator_id !== job.countId || typeof r.value !== 'number') continue;
    count.set(key(r) + '|' + r.race_group, r.value);
    if (r.race_group === 'all') total.set(key(r), r.value);
  }
  let shares = 0, set = 0, already = 0; const bad = {};
  const note = (why, r) => { (bad[why] ??= []).push(`${r.geography_level} ${r.geography_id} ${r.race_group} ${r.year}`); };
  const out = rows.map((r) => {
    if (r.indicator_id !== job.shareId) return r;
    shares++;
    const num = count.get(key(r) + '|' + r.race_group);
    if (num === undefined) { note('no_count_row', r); return r; }
    if (typeof r.denominator !== 'number') { note('no_denominator', r); return r; }
    if (total.get(key(r)) !== r.denominator) { note('denominator_not_all_race_count', r); return r; }
    if (r2((100 * num) / r.denominator) !== r.value) { note('rounded_share_differs', r); return r; }
    if (r.numerator !== undefined) { if (r.numerator !== num) { note('existing_numerator_differs', r); return r; } already++; return r; }
    set++;
    const o = {};
    for (const k of Object.keys(r)) { if (k === 'denominator') o.numerator = num; o[k] = r[k]; }
    return o;
  });
  const nbad = Object.values(bad).reduce((a, v) => a + v.length, 0);
  failed += nbad;
  report.push({ file: job.file, share_id: job.shareId, share_rows: shares, numerator_added: set, already_had_numerator: already, failed_checks: nbad, failures: Object.fromEntries(Object.entries(bad).map(([k, v]) => [k, { n: v.length, first: v.slice(0, 3) }])) });
  if (!DRY && set > 0) {
    const body = JSON.stringify(out) + '\n';
    const target = path.join(OUT, job.file);
    const tmp = target + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, body); fs.renameSync(tmp, target);
  }
}
console.log(JSON.stringify({ dry: DRY, out: OUT, report }, null, 1));
process.exit(failed ? 1 : 0);
