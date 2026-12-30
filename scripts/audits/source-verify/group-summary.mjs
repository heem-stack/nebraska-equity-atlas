#!/usr/bin/env node
/**
 * source-verify / group-summary.mjs  -  per-generator roll-up of a report folder (series.json from `run.mjs --report`): series, served cells, verified, mismatch, suppressed by policy,
 * null confirmed, unverifiable and the unverifiable reasons, for the series that a recipe adapter (lib/recipes) declares.
 *   node scripts/audits/source-verify/group-summary.mjs <report dir> [--series-file=<comma separated ids file>] [--json]
 * Markdown table on stdout (or JSON). Reads only the report folder and manifest/source-manifest.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { arg, flag } from './lib/args.mjs';
import { MANIFEST_DIR } from './lib/paths.mjs';

const dir = process.argv[2];
if (!dir || dir.startsWith('--')) { console.error('usage: group-summary.mjs <report dir> [--series-file=file] [--json]'); process.exit(2); }
const manifest = JSON.parse(fs.readFileSync(path.join(MANIFEST_DIR, 'source-manifest.json'), 'utf8')).entries;
const sf = arg('series-file', null);
const only = sf ? new Set(fs.readFileSync(sf, 'utf8').trim().split(',')) : null;
const series = JSON.parse(fs.readFileSync(path.join(dir, 'series.json'), 'utf8'));
const GROUPS = [['disability/acs_specs', 'disability B18 / C18 tables'], ['demographics/specs/acs_specs', 'demographics: alone-or-in-combination shares (denominator from B01003)'], ['workforce_jobs/acs', 'workforce wf_acs_*'],
  ['medicaid/pull_acs', 'health insurance nea_hi_acs_*'], ['vital_births', 'births nea_births_acs_*'], ['education/census/acs', 'education nea_edu_acs_*'], ['econ_dev/place', 'econ dev econdev_acs*'], ['justice/05_census_acs_civic', 'civic limited-English households']];
const groupOf = (id) => { const g = (manifest[id]?.origin?.generator || []).join(' '); const hit = GROUPS.find(([k]) => g.includes(k)); return hit ? hit[1] : null; };
const agg = new Map();
for (const s of series) {
  if (only && !only.has(s.id)) continue;
  const g = groupOf(s.id); if (!g) continue;
  const a = agg.get(g) ?? agg.set(g, { group: g, series: 0, cells: 0, verified: 0, mismatch: 0, suppressed: 0, null_confirmed: 0, unverifiable: 0, reasons: {} }).get(g);
  a.series++; a.cells += s.total; a.verified += s.verified; a.mismatch += s.tally.MISMATCH; a.suppressed += s.tally.SUPPRESSED_BY_POLICY; a.null_confirmed += s.tally.NULL_CONFIRMED; a.unverifiable += s.tally.UNVERIFIABLE;
  for (const [k, v] of Object.entries(s.unverifiableByReason || {})) a.reasons[k] = (a.reasons[k] || 0) + v;
}
const rows = [...agg.values()].sort((a, b) => b.cells - a.cells);
const tot = rows.reduce((t, r) => { for (const k of ['series', 'cells', 'verified', 'mismatch', 'suppressed', 'null_confirmed', 'unverifiable']) t[k] += r[k]; return t; }, { group: 'all groups', series: 0, cells: 0, verified: 0, mismatch: 0, suppressed: 0, null_confirmed: 0, unverifiable: 0 });
if (flag('json')) { console.log(JSON.stringify({ rows, total: tot }, null, 1)); process.exit(0); }
const n = (x) => x.toLocaleString('en-US');
console.log('| group | series | served cells | verified | mismatch | suppressed by rule | null confirmed | unverifiable |\n| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
for (const r of [...rows, tot]) console.log(`| ${r.group} | ${n(r.series)} | ${n(r.cells)} | ${n(r.verified)} (${(100 * r.verified / (r.cells || 1)).toFixed(1)}%) | ${n(r.mismatch)} | ${n(r.suppressed)} | ${n(r.null_confirmed)} | ${n(r.unverifiable)} |`);
console.log('\nUnverifiable by reason:');
for (const r of rows) console.log(`- ${r.group}: ` + Object.entries(r.reasons).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${n(v)}`).join(', '));
