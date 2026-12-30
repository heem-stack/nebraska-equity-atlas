#!/usr/bin/env node
/**
 * source-verify / summarize.mjs - markdown tables from a report folder (default scripts/audits/source-verify/reports).
 *   node scripts/audits/source-verify/summarize.mjs [reportDir] > summary.md
 * Pure formatting of summary.json + series.csv + mismatches.csv; no network, no key.
 */
import fs from 'node:fs';
import path from 'node:path';
import { REPORT_DIR } from './lib/paths.mjs';

const dir = process.argv[2] || REPORT_DIR;
const S = JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8'));
const parseCsv = (f) => {
  const [h, ...rows] = fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean);
  const cols = h.split(',');
  return rows.map((r) => { const out = []; let cur = '', q = false; for (const ch of r) { if (ch === '"') q = !q; else if (ch === ',' && !q) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return Object.fromEntries(cols.map((c, i) => [c, out[i]])); });
};
const n = (x) => Number(x).toLocaleString('en-US');
const o = S.overall;
const L = [];
L.push(`| bucket | cells | share of all served cells |`, `| --- | ---: | ---: |`);
const row = (k, v) => L.push(`| ${k} | ${n(v)} | ${(100 * v / o.total).toFixed(2)}% |`);
row('MATCH', o.MATCH); row('TRANSFORM_EXPLAINED', o.TRANSFORM_EXPLAINED); row('**verified (MATCH + TRANSFORM_EXPLAINED)**', o.verified); row('MISMATCH', o.MISMATCH); row('SUPPRESSED_BY_POLICY', o.SUPPRESSED_BY_POLICY); row('NULL_CONFIRMED', o.NULL_CONFIRMED); row('UNVERIFIABLE', o.UNVERIFIABLE); row('total served cells', o.total);
L.push('', `Verified of cells that carry a value: ${n(o.verified)} / ${n(o.valueRows)} = ${o.verified_of_value_rows_pct}%. Rounded (within served rounding): ${n(o.rounded)}, of which documented double rounding (verified, flagged): ${n(o.doubleRounded)}. Margin of error compared on ${n(o.moeChecked)} cells, ${n(o.moeOff)} differ.`, '');
L.push('### Unverifiable cells by reason', '', '| reason | cells | share |', '| --- | ---: | ---: |');
for (const [k, v] of Object.entries(o.unverifiable_by_reason).sort((a, b) => b[1] - a[1])) L.push(`| ${k} | ${n(v)} | ${(100 * v / o.total).toFixed(2)}% |`);
L.push('', '### Why cells got their status (cells reached by a backend)', '', '| status | sub-reason | cells |', '| --- | --- | ---: |');
for (const [k, v] of Object.entries(S.sub_counts || {}).sort((a, b) => b[1] - a[1])) { const [st, sub] = k.split('|'); L.push(`| ${st} | ${sub} | ${n(v)} |`); }
L.push('', '### By source system', '', '| system | series | cells | verified | coverage | mismatch | suppressed | null-confirmed | unverifiable |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
for (const [k, v] of Object.entries(S.by_system)) L.push(`| ${k} | ${v.series} | ${n(v.total)} | ${n(v.verified)} | ${v.coverage_pct}% | ${n(v.MISMATCH)} | ${n(v.SUPPRESSED_BY_POLICY)} | ${n(v.NULL_CONFIRMED)} | ${n(v.UNVERIFIABLE)} |`);
L.push('', '### By domain', '', '| domain | series | cells | verified | coverage | mismatch |', '| --- | ---: | ---: | ---: | ---: | ---: |');
for (const [k, v] of Object.entries(S.by_domain)) L.push(`| ${k} | ${v.series} | ${n(v.total)} | ${n(v.verified)} | ${v.coverage_pct}% | ${n(v.MISMATCH)} |`);
const series = parseCsv('series.csv');
const mm = series.filter((s) => +s.mismatch > 0).sort((a, b) => b.mismatch - a.mismatch);
L.push('', `### Series with mismatched cells (${mm.length})`, '', '| series | system | cells | verified | mismatch |', '| --- | --- | ---: | ---: | ---: |');
for (const s of mm.slice(0, 40)) L.push(`| ${s.series_id} | ${s.system} | ${n(s.total_cells)} | ${n(s.verified)} | ${n(s.mismatch)} |`);
const P = (x, d = 2) => (x === null || x === undefined ? 'n/a' : (100 * x).toFixed(d) + '%');
if (fs.existsSync(path.join(dir, 'quality-summary.json'))) {
  const Q = JSON.parse(fs.readFileSync(path.join(dir, 'quality-summary.json'), 'utf8'));
  const q = Q.overall;
  L.push('', '## Accuracy and reliability against the 97% thresholds', '', '**Definitions.** ' + Q.definitions.accuracy, '', Q.definitions.reliability, '', Q.definitions.threshold, '');
  L.push('| metric | value | threshold | series below |', '| --- | ---: | ---: | ---: |');
  L.push(`| accuracy, where checkable (${n(q.verified)} of ${n(q.verified + q.mismatch)} comparable cells) | ${P(q.accuracy, 4)} | 97% | ${q.below_accuracy} |`);
  L.push(`| accuracy, UNVERIFIABLE counted as not verified (${n(q.verified)} of ${n(q.verified + q.mismatch + q.unverifiable)}) | ${P(q.accuracy_strict)} | 97% | n/a |`);
  L.push(`| verified share of all served cells | ${P(q.verified_share)} | n/a | n/a |`);
  L.push(`| reliability (${n(q.published - q.unreliable)} of ${n(q.published)} published cells) | ${P(q.reliability)} | 97% | ${q.below_reliability} |`);
  L.push(`| reliability, displayed basis (guard-hidden cells left out) | ${P(q.reliability_displayed)} | 97% | n/a |`);
  L.push(`| reliability, strict (reliability not reported also counted as not reliable) | ${P(q.reliability_strict)} | 97% | n/a |`, '');
  L.push('### By source system', '', '| system | series | accuracy | accuracy strict | reliability | reliability strict | series below (acc / rel) |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const [k, v] of Object.entries(Q.by_system).sort((a, b) => b[1].total_cells - a[1].total_cells)) L.push(`| ${k} | ${v.series} | ${P(v.accuracy, 4)} | ${P(v.accuracy_strict)} | ${P(v.reliability)} | ${P(v.reliability_strict)} | ${v.below_accuracy} / ${v.below_reliability} |`);
  L.push('', '### By domain', '', '| domain | series | accuracy | reliability | reliability strict | series below (acc / rel) |', '| --- | ---: | ---: | ---: | ---: | ---: |');
  for (const [k, v] of Object.entries(Q.by_domain).sort((a, b) => b[1].total_cells - a[1].total_cells)) L.push(`| ${k} | ${v.series} | ${P(v.accuracy, 4)} | ${P(v.reliability)} | ${P(v.reliability_strict)} | ${v.below_accuracy} / ${v.below_reliability} |`);
  L.push('', `Gate: ${Q.gate.below} series below 97% on at least one metric, ${Q.gate.excepted} covered by a reviewed exception, ${Q.gate.failing} failing, ${Q.gate.expired} expired exceptions, ${Q.gate.errors.length} invalid exception entries.`);
  if (process.argv.includes('--needs-update')) {
    const N = JSON.parse(fs.readFileSync(path.join(dir, 'needs-update.json'), 'utf8')).series.slice().sort((a, b) => b.cells_affected - a.cells_affected);
    L.push('', '## NEEDS UPDATE: every series below 97% on accuracy or reliability, sorted by cells affected', '', '| # | series | system | metric | accuracy | reliability | cells affected | mismatch | unreliable (guard / source flag / CV / precision missing / small-count token) | remedy a (pull precision) | remedy b (small population) | main cause | proposed owner |', '| ---: | --- | --- | --- | ---: | ---: | ---: | ---: | --- | ---: | ---: | --- | --- |');
    N.forEach((r, i) => L.push(`| ${i + 1} | ${r.series} | ${r.system} | ${r.metric} | ${P(r.accuracy)} | ${P(r.reliability)} | ${n(r.cells_affected)} | ${n(r.mismatch)} | ${n(r.unreliable)} (${r.guard_hidden} / ${r.source_flag} / ${r.cv_unreliable} / ${r.precision_missing} / ${r.small_count_token}) | ${n(r.remedy_a_cells)} | ${n(r.remedy_b_cells)} | ${String(r.cause || '').split('; ')[0]} | ${r.owner_proposed} |`));
  }
}
console.log(L.join('\n'));
