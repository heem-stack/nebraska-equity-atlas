#!/usr/bin/env node
/** For every served-cell DROP versus reports/coverage-matrix.json: is the cell still present as an explicit suppressed row whose own
 *  denominator is below the standard's 100 (policy suppression, docs section 6)? Prints per (id|level) dropped vs explained.
 *  node scripts/data-quality/explain-drops.mjs [--ids=idA,idB]   (default: every id with a drop) */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, __dirname, readJson, rowsOf, normRow } from './lib.mjs';
import { filesByIndicator } from './coverage-lib.mjs';
import { STATS } from './standard.mjs';
const snap = readJson(path.join(__dirname, 'reports', 'coverage-matrix.json')).json;
const only = (process.argv.find((a) => a.startsWith('--ids=')) ?? '').slice(6).split(',').filter(Boolean);
const { filesOf } = filesByIndicator();
const ids = new Set(snap.families.flatMap((f) => f.ids).filter((i) => !only.length || only.includes(i)));
const served = {}, small = {}, other = {};
const files = new Set(); for (const i of ids) for (const f of filesOf.get(i) ?? []) files.add(f);
for (const f of files) {
  const p = path.join(DATA_DIR, f); if (!fs.existsSync(p)) continue;
  for (const raw of rowsOf(readJson(p).json) ?? []) {
    const id = raw.indicator_id; if (!ids.has(id)) continue;
    const n = normRow(raw); if (!n.geo?.level || !n.race?.race || n.year == null) continue;
    const k = `${id}|${n.geo.level}|${n.race.race}|${n.year}`;
    if (n.value != null && !n.suppressedFlag) served[k] = (served[k] ?? 0) + 1;
    else if (n.suppressedFlag) { const den = typeof raw.denominator === 'number' ? raw.denominator : null; if (den != null && den < STATS.MIN_DENOMINATOR) small[k] = (small[k] ?? 0) + 1; else other[k] = (other[k] ?? 0) + 1; }
  }
}
const agg = {}; let dropTotal = 0, explained = 0;
for (const f of snap.families) for (const c of f.cells ?? []) {
  if (c.published == null || !ids.has(c.id)) continue;
  const k = `${c.id}|${c.level}|${c.race}|${c.year}`;
  const drop = c.served - (served[k] ?? 0);
  if (drop <= 0) continue;
  const ex = Math.min(drop, small[k] ?? 0);
  const a = (agg[`${c.id}|${c.level}`] ??= { cells: 0, dropped: 0, explainedByDenominatorUnder100: 0, unexplained: 0, examples: [] });
  a.cells++; a.dropped += drop; a.explainedByDenominatorUnder100 += ex; a.unexplained += drop - ex; dropTotal += drop; explained += ex;
  if (drop - ex > 0 && a.examples.length < 3) a.examples.push(`${c.race} ${c.year}: dropped ${drop}, suppressed-with-den<100 ${small[k] ?? 0}, suppressed-other ${other[k] ?? 0}`);
}
const accept = (process.argv.find((a) => a.startsWith('--accept=')) ?? '').slice(9);
const evidence = (process.argv.find((a) => a.startsWith('--evidence=')) ?? '').slice(11);
if (accept) {
  // record the REMAINING (not explicit-suppressed) drops of one (id|level) as explained, with independently gathered evidence (required)
  if (!evidence) { console.error('--evidence=<text> is required with --accept'); process.exit(2); }
  const ap = path.join(__dirname, 'coverage-allow.json'); const allow = JSON.parse(fs.readFileSync(ap, 'utf8')); let n = 0;
  for (const f of snap.families) for (const c of f.cells ?? []) {
    if (c.published == null || `${c.id}|${c.level}` !== accept) continue;
    const k = `${c.id}|${c.level}|${c.race}|${c.year}`; const drop = c.served - (served[k] ?? 0); if (drop <= 0) continue;
    const e = (allow.allow[accept] ??= { maxOpen: 0, owner: 'data-gap-econ', status: 'explained drops only', reason: null });
    (e.explained ??= {})[`${c.race}|${c.year}`] = drop; n++;
    e.explainedEvidence = `${e.explainedEvidence ? e.explainedEvidence + ' | ' : ''}${evidence}`;
  }
  if (allow.pending?.[accept]) delete allow.pending[accept];
  if (allow.pending && !Object.keys(allow.pending).length) delete allow.pending;
  fs.writeFileSync(ap, JSON.stringify(allow, null, 1) + '\n'); console.log(`accepted ${n} cell(s) for ${accept}; pending entry removed`);
}
if (process.argv.includes('--write')) {
  // record ONLY the cells proven policy-suppressed (explicit suppressed row whose own denominator < 100) in coverage-allow.json `explained`
  const ap = path.join(__dirname, 'coverage-allow.json');
  const allow = JSON.parse(fs.readFileSync(ap, 'utf8'));
  allow.allow ??= {};
  let n = 0;
  for (const f of snap.families) for (const c of f.cells ?? []) {
    if (c.published == null || !ids.has(c.id)) continue;
    const k = `${c.id}|${c.level}|${c.race}|${c.year}`;
    const drop = c.served - (served[k] ?? 0); if (drop <= 0) continue;
    const ex = Math.min(drop, small[k] ?? 0); if (!ex) continue;
    const e = (allow.allow[`${c.id}|${c.level}`] ??= { maxOpen: 0, owner: 'data-gap-econ', status: 'explained drops only', reason: null });
    (e.explained ??= {})[`${c.race}|${c.year}`] = ex; n++;
    e.explainedEvidence = `explain-drops.mjs ${new Date().toISOString().slice(0, 10)}: the cell is still served as an explicit suppressed row (value null, suppression_reason) whose own denominator field is below ${STATS.MIN_DENOMINATOR} (standard section 6)`;
  }
  fs.writeFileSync(ap, JSON.stringify(allow, null, 1) + '\n');
  console.log(`coverage-allow.json: recorded ${n} explained (cell) entries`);
}
console.log(JSON.stringify({ droppedCells: dropTotal, explainedByDenominatorUnder100: explained, unexplained: dropTotal - explained, byKey: agg }, null, 1));
