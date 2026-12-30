// source-verify / lib / report.mjs
// Turns tallies + the served inventory + the manifest into the coverage report:
//   per series (and level): total served rows, MATCH, TRANSFORM_EXPLAINED, MISMATCH, SUPPRESSED_BY_POLICY, NULL_CONFIRMED, UNVERIFIABLE (by reason)
//   rolled up per source system, per domain and overall. "verified" = MATCH + TRANSFORM_EXPLAINED; coverage = verified / total served rows.
// Every served row is accounted for: rows no backend touched are UNVERIFIABLE with the manifest reason (or not_run_in_scope when the series has a
// backend but the level was outside this run), so the buckets always sum to the inventory total (checked: `accounting_gap` must be 0).
import { newTally, mergeTally, verifiedOf, UNVERIFIABLE_REASONS } from './compare.mjs';

const pct = (a, b) => (b ? Math.round((10000 * a) / b) / 100 : null);

export function buildReport({ manifest, inventory, rec, levelsRun, scope }) {
  const R = rec.toJSON();
  const series = {};
  const bySystem = {}, byDomain = {}, overall = { ...newTally(), total: 0, reasons: {} };
  const unverReasons = {};
  let accountingGap = 0;
  for (const [id, inv] of Object.entries(inventory.series)) {
    const m = manifest[id];
    const s = { id, domain: m?.domain ?? inv.domain, system: m?.origin?.system ?? 'unclassified', backend: m?.origin?.backend ?? null, rule: m?.rule ?? null, reason: m?.reason ?? null, levels: {}, total: 0, tally: newTally(), unverifiableByReason: {} };
    for (const [level, l] of Object.entries(inv.levels)) {
      const lv = { total: l.rows, values: l.values, suppressed_served: l.suppressed, tally: newTally(), unverifiableByReason: {}, years: {} };
      for (const y of Object.keys(l.years)) {
        const t = R.tallies[`${id}|${level}|${y}`];
        if (t) { mergeTally(lv.tally, t); lv.years[y] = { total: l.years[y], verified: verifiedOf(t), mismatch: t.MISMATCH }; }
        for (const reason of Object.keys(UNVERIFIABLE_REASONS)) { const n = R.unverifiable[`${id}|${level}|${y}|${reason}`]; if (n) lv.unverifiableByReason[reason] = (lv.unverifiableByReason[reason] || 0) + n; }
      }
      const reached = lv.tally.rows;
      const rest = l.rows - reached;
      if (rest < 0) accountingGap += -rest;
      if (rest > 0) {
        const reason = !s.backend ? (m?.reason || 'legacy_no_lineage') : 'not_run_in_scope';
        lv.unverifiableByReason[reason] = (lv.unverifiableByReason[reason] || 0) + rest;
        lv.tally.UNVERIFIABLE += rest; lv.tally.rows += rest; lv.tally.valueRows += Math.max(0, l.values - lv.tally.valueRows);
      }
      mergeTally(s.tally, lv.tally);
      for (const [r, n] of Object.entries(lv.unverifiableByReason)) s.unverifiableByReason[r] = (s.unverifiableByReason[r] || 0) + n;
      s.levels[level] = lv; s.total += l.rows;
    }
    s.verified = verifiedOf(s.tally);
    series[id] = s;
    const sys = (bySystem[s.system] ??= { ...newTally(), series: 0, total: 0 }); mergeTally(sys, s.tally); sys.series++; sys.total += s.total;
    const dom = (byDomain[s.domain || 'unknown'] ??= { ...newTally(), series: 0, total: 0 }); mergeTally(dom, s.tally); dom.series++; dom.total += s.total;
    mergeTally(overall, s.tally); overall.total += s.total;
    for (const [r, n] of Object.entries(s.unverifiableByReason)) unverReasons[r] = (unverReasons[r] || 0) + n;
  }
  const withPct = (o) => ({ ...o, verified: verifiedOf(o), coverage_pct: pct(verifiedOf(o), o.total), verified_of_value_rows_pct: pct(verifiedOf(o), o.valueRows) });
  return {
    generated_at: new Date().toISOString(), scope, levels_run: levelsRun,
    overall: { ...withPct(overall), unverifiable_by_reason: unverReasons, accounting_gap: accountingGap },
    by_system: Object.fromEntries(Object.entries(bySystem).sort((a, b) => b[1].total - a[1].total).map(([k, v]) => [k, withPct(v)])),
    by_domain: Object.fromEntries(Object.entries(byDomain).sort((a, b) => b[1].total - a[1].total).map(([k, v]) => [k, withPct(v)])),
    series: Object.fromEntries(Object.entries(series).map(([k, v]) => [k, { ...v, verified: verifiedOf(v.tally), coverage_pct: pct(verifiedOf(v.tally), v.total) }])),
    sub_counts: R.subCounts, mismatch_patterns: R.mismatchPatterns, origins: R.origins, mismatch_samples: R.mismatchSamples, suppressed_rule_not_reproduced_samples: R.suppressedSamples, moe_off_samples: R.moeOffSamples, mismatch_rows_written: R.mismatchRowsWritten,
  };
}

const q = (v) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
export const csv = (rows, cols) => [cols.join(','), ...rows.map((r) => cols.map((c) => q(r[c])).join(','))].join('\n') + '\n';

/** one row per series (the headline table) */
export function seriesRows(report) {
  return Object.values(report.series).map((s) => ({
    series_id: s.id, domain: s.domain, system: s.system, backend: s.backend || '', total_cells: s.total, verified: s.verified, coverage_pct: s.coverage_pct,
    match: s.tally.MATCH, transform_explained: s.tally.TRANSFORM_EXPLAINED, mismatch: s.tally.MISMATCH, suppressed_by_policy: s.tally.SUPPRESSED_BY_POLICY, null_confirmed: s.tally.NULL_CONFIRMED,
    unverifiable: s.tally.UNVERIFIABLE, double_rounded: s.tally.doubleRounded, unverifiable_reasons: Object.entries(s.unverifiableByReason).map(([k, v]) => `${k}:${v}`).join(' '), rounded: s.tally.rounded, moe_checked: s.tally.moeChecked, moe_off: s.tally.moeOff,
  })).sort((a, b) => b.total_cells - a.total_cells);
}
export const SERIES_COLS = ['series_id', 'domain', 'system', 'backend', 'total_cells', 'verified', 'coverage_pct', 'match', 'transform_explained', 'mismatch', 'suppressed_by_policy', 'null_confirmed', 'unverifiable', 'unverifiable_reasons', 'rounded', 'double_rounded', 'moe_checked', 'moe_off'];

/** one row per (series, level) */
export function levelRows(report) {
  const out = [];
  for (const s of Object.values(report.series)) for (const [level, l] of Object.entries(s.levels)) {
    const t = l.tally;
    out.push({ series_id: s.id, level, total_cells: l.total, verified: verifiedOf(t), coverage_pct: pct(verifiedOf(t), l.total), match: t.MATCH, transform_explained: t.TRANSFORM_EXPLAINED, mismatch: t.MISMATCH, suppressed_by_policy: t.SUPPRESSED_BY_POLICY, null_confirmed: t.NULL_CONFIRMED, unverifiable: t.UNVERIFIABLE, unverifiable_reasons: Object.entries(l.unverifiableByReason).map(([k, v]) => `${k}:${v}`).join(' ') });
  }
  return out;
}
export const LEVEL_COLS = ['series_id', 'level', 'total_cells', 'verified', 'coverage_pct', 'match', 'transform_explained', 'mismatch', 'suppressed_by_policy', 'null_confirmed', 'unverifiable', 'unverifiable_reasons'];
