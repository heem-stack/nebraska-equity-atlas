'use strict';
/**
 * Ledger accumulation. Every comparison (match or not) goes through record(); only non-matches become ledger rows.
 * Per-source tallies feed the verification-status table. The CSV never contains keys (values are redacted defensively).
 */
const fs = require('fs');
const path = require('path');
const { redact } = require('./http.cjs');
const { classify } = require('./classify.cjs');

const COLS = ['series_id', 'indicator_id', 'source', 'geo_level', 'geo_id', 'race', 'year', 'served_value', 'source_value', 'abs_diff', 'rel_diff', 'root_cause', 'severity', 'pipeline_step', 'proposed_fix'];
const rows = [];
const tallies = new Map(); // family -> {compared, match, mismatch}
const unverified = [];

function tally(family, ok) {
  const t = tallies.get(family) || { compared: 0, match: 0, mismatch: 0 };
  t.compared++; ok ? t.match++ : t.mismatch++;
  tallies.set(family, t);
}

/**
 * rec: { family, series_id, indicator_id, source, geo_level, geo_id, race, year, served, source_value, unit,
 *        candidates, servedNum, servedDen, pipeline_step, proposed_fix }
 */
function record(rec) {
  const c = classify({ served: rec.served, source: rec.source_value, unit: rec.unit, candidates: rec.candidates, servedNum: rec.servedNum, servedDen: rec.servedDen, rateScale: rec.rateScale });
  if (!c.match && rec.rootCause) c.rootCause = rec.rootCause;
  tally(rec.family, c.match);
  if (!c.match) {
    rows.push({
      series_id: rec.series_id || rec.indicator_id, indicator_id: rec.indicator_id, source: rec.source, geo_level: rec.geo_level, geo_id: rec.geo_id,
      race: rec.race, year: rec.year, served_value: rec.served, source_value: rec.source_value,
      abs_diff: c.absDiff, rel_diff: c.relDiff, root_cause: c.rootCause, severity: c.severity,
      pipeline_step: rec.pipeline_step || '', proposed_fix: rec.proposed_fix || '',
    });
  }
  return c;
}
function recordUnverified(family, entry) { unverified.push({ family, ...entry }); }

function csvCell(v) {
  if (v === null || v === undefined) return '';
  let s = typeof v === 'number' ? (Number.isFinite(v) ? String(Math.round(v * 1e6) / 1e6) : 'Inf') : redact(String(v));
  if (/[",\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}
function toCsv(list = rows) { return [COLS.join(','), ...list.map((r) => COLS.map((c) => csvCell(r[c])).join(','))].join('\n') + '\n'; }
function summarize(list = rows) {
  const by = {};
  for (const r of list) {
    const k = r.root_cause;
    const e = by[k] || (by[k] = { n: 0, critical: 0, high: 0, medium: 0, low: 0, series: new Set(), geos: new Set() });
    e.n++; e[r.severity] = (e[r.severity] || 0) + 1; e.series.add(r.indicator_id); e.geos.add(`${r.geo_level}:${r.geo_id}`);
  }
  return Object.fromEntries(Object.entries(by).map(([k, e]) => [k, { ...e, series: [...e.series].slice(0, 40), seriesCount: e.series.size, geoCount: e.geos.size, geos: undefined }]));
}
function write(outCsv, outJson) {
  fs.mkdirSync(path.dirname(outCsv), { recursive: true });
  fs.writeFileSync(outCsv, toCsv());
  fs.writeFileSync(outJson, JSON.stringify({ tallies: Object.fromEntries(tallies), summary: summarize(), unverified }, null, 1));
}
module.exports = { record, recordUnverified, rows, tallies, unverified, toCsv, summarize, write, COLS };
