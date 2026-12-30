// source-verify / lib / baseline.mjs
// The committed baseline (scripts/audits/source-verify/baseline.json) records, per series, the verified-cell count and the mismatch count of the last
// accepted run, plus the overall numbers. --check fails when
//   (1) any series has MORE mismatched cells than its baseline (a new or growing mismatch is never acceptable),
//   (2) any series' verified cells dropped below its baseline (coverage regression), or the overall verified count dropped,
//   (3) the unclassified row count or the documented-double-rounding cell count grew,
//   (4) a series below 97% on accuracy or reliability without a reviewed exception (exceptions.json), an invalid or expired exception,
//   (5) with --strict: ANY mismatch remains that is not listed (with an owner and a reason) in known-mismatches.json.
// Pure: no I/O, so it is unit-tested with small fixtures.
import { THRESHOLDS, DEFINITIONS } from './quality.mjs';

/** quality = { rows (buildQuality), overall (rollup 'all') } or null */
export function summarizeForBaseline(report, quality = null) {
  const per = {};
  for (const s of Object.values(report.series)) per[s.id] = { total: s.total, verified: s.verified, mismatch: s.tally.MISMATCH, double_rounded: s.tally.doubleRounded ?? 0 };
  const o = report.overall;
  const q = quality ? { thresholds: THRESHOLDS, definitions: DEFINITIONS, overall: quality.overall, below_threshold_series: quality.rows.filter((r) => r.metric).length, series: Object.fromEntries(quality.rows.map((r) => [r.series, { accuracy: r.accuracy === null ? null : Math.round(1e6 * r.accuracy) / 1e6, reliability: r.reliability === null ? null : Math.round(1e6 * r.reliability) / 1e6 }])) } : undefined;
  return { version: 2, quality: q, generated_at: report.generated_at, scope: report.scope, overall: { total: o.total, verified: o.verified, mismatch: o.MISMATCH, double_rounded: o.doubleRounded ?? 0, suppressed_by_policy: o.SUPPRESSED_BY_POLICY, unverifiable: o.UNVERIFIABLE, unclassified_rows: report.by_system?.unclassified?.total ?? 0 }, series: per };
}

export function checkAgainstBaseline({ report, baseline, known = {}, strict = false, scopeLevelsRun = null, gate = null }) {
  const failures = [], warnings = [];
  const cur = summarizeForBaseline(report);
  if (!baseline) { failures.push('no baseline file: run with --write-baseline after reviewing the first report'); return { ok: false, failures, warnings, cur }; }
  const baseLevels = (baseline.scope && baseline.scope.levels) ? baseline.scope.levels : null;
  if (baseLevels && scopeLevelsRun && baseLevels.join(',') !== scopeLevelsRun.join(',')) warnings.push(`this run covered levels ${scopeLevelsRun.join(',')} but the baseline covers ${baseLevels.join(',')}: coverage comparison is limited to a partial scope`);
  for (const [id, c] of Object.entries(cur.series)) {
    const b = baseline.series[id];
    if (!b) { if (c.mismatch > 0) failures.push(`${id}: new series with ${c.mismatch} mismatched cells`); continue; }
    if (c.mismatch > b.mismatch) failures.push(`${id}: mismatched cells grew ${b.mismatch} -> ${c.mismatch}`);
    if (c.verified < b.verified) failures.push(`${id}: verified cells regressed ${b.verified} -> ${c.verified}`);
  }
  for (const id of Object.keys(baseline.series)) if (!cur.series[id] && baseline.series[id].verified > 0) failures.push(`${id}: verified in the baseline (${baseline.series[id].verified} cells) but no longer served`);
  if (cur.overall.verified < baseline.overall.verified) failures.push(`overall verified cells regressed ${baseline.overall.verified} -> ${cur.overall.verified}`);
  if ((cur.overall.double_rounded ?? 0) > (baseline.overall.double_rounded ?? 0)) failures.push(`documented double-rounding cells grew ${baseline.overall.double_rounded ?? 0} -> ${cur.overall.double_rounded}`);
  if (cur.overall.unclassified_rows > (baseline.overall.unclassified_rows ?? 0)) failures.push(`unclassified rows grew ${baseline.overall.unclassified_rows ?? 0} -> ${cur.overall.unclassified_rows}`);
  if (report.overall.accounting_gap > 0) failures.push(`accounting gap: ${report.overall.accounting_gap} served rows were tallied more than once (inventory stale or double counting)`);
  if (gate) {   // accuracy / reliability thresholds (lib/quality.mjs evaluateGate): every series >= 97% on both metrics unless a reviewed exception applies
    for (const e of gate.errors) failures.push(`exceptions.json: ${e}`);
    for (const e of gate.expired) failures.push(`exceptions.json: the exception for ${e.series || e.series_prefix + '*'} expired on ${e.expires}`);
    for (const r of gate.failing.slice(0, 200)) failures.push(`NEEDS UPDATE ${r.series}: ${r.metric} below ${100 * (r.metric === 'reliability' ? THRESHOLDS.reliability : THRESHOLDS.accuracy)}% (accuracy ${r.accuracy === null ? 'n/a' : (100 * r.accuracy).toFixed(2) + '%'}, reliability ${r.reliability === null ? 'n/a' : (100 * r.reliability).toFixed(2) + '%'}; ${r.cells_affected} cells) - ${r.gate_reason}`);
    if (gate.failing.length > 200) failures.push(`... ${gate.failing.length - 200} more series below threshold`);
    for (const e of gate.stale) warnings.push(`exception for ${e.series || e.series_prefix + '*'} (${e.metric}) is no longer needed: the series meets the threshold`);
  }
  if (strict) {
    for (const [id, c] of Object.entries(cur.series)) {
      if (c.mismatch === 0) continue;
      const k = known[id];
      if (!k || !k.owner || !k.reason) failures.push(`${id}: ${c.mismatch} mismatched cells and no triage entry (owner + reason) in known-mismatches.json`);
      else if (typeof k.max_cells === 'number' && c.mismatch > k.max_cells) failures.push(`${id}: ${c.mismatch} mismatched cells exceeds the triaged ${k.max_cells}`);
    }
  }
  return { ok: failures.length === 0, failures, warnings, cur };
}
