#!/usr/bin/env node
/**
 * apply-owner-answers.mjs <owner-answers-*.json> [--dry]
 * Merges an owner's metadata answers into the two hand-decision files (never touches data):
 *   { "source": {id: "publisher, series"}, "race_basis": {id: {code, verified, why, table?}}, "twins": {oldId: {supersededBy, why}} }
 *   source        -> registry-overrides.json   indicators[id].source (+ sourceOwnerSupplied: true)
 *   race_basis    -> race-basis-overrides.json ids[id] (code must be a known race-basis code)
 *   twins         -> registry-overrides.json   indicators[id].supersededBy (the keeper must be a registered id)
 * Prints what was applied/rejected; run build-registry.mjs once afterwards. Rejects unknown ids, empty/'Other' sources, file-name-like sources.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, __dirname } from './lib.mjs';

const file = process.argv[2]; const DRY = process.argv.includes('--dry');
if (!file) { console.error('usage: apply-owner-answers.mjs <answers.json> [--dry]'); process.exit(2); }
const ans = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const reg = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'indicator_registry.json'), 'utf8')).indicators;
const OV = path.join(__dirname, 'registry-overrides.json'), RB = path.join(__dirname, 'race-basis-overrides.json');
const ov = JSON.parse(fs.readFileSync(OV, 'utf8')), rb = JSON.parse(fs.readFileSync(RB, 'utf8'));
const CODES = new Set(['acs_iteration', 'nonhispanic_all', 'alone_any_origin', 'mixed', 'not_applicable']);
const applied = { source: 0, race_basis: 0, twins: 0 }; const rejected = [];
for (const [id, s] of Object.entries(ans.source ?? {})) {
  const t = String(s ?? '').trim();
  if (!reg[id]) { rejected.push(`source ${id}: not a registered id`); continue; }
  if (t.length < 8 || /^other$/i.test(t) || /\.json\b|^geo_indicators_|^dl_|^cx__|_20\d{6}/.test(t)) { rejected.push(`source ${id}: not a publisher + series ("${t.slice(0, 40)}")`); continue; }
  ov.indicators[id] = { ...(ov.indicators[id] ?? {}), source: t, why: ((ov.indicators[id]?.why ?? '') + ' source supplied by owner').trim() }; applied.source++;
}
for (const [id, v] of Object.entries(ans.race_basis ?? {})) {
  if (!reg[id]) { rejected.push(`race_basis ${id}: not a registered id`); continue; }
  if (!CODES.has(v?.code)) { rejected.push(`race_basis ${id}: unknown code ${v?.code}`); continue; }
  if (!v.why || String(v.why).length < 15) { rejected.push(`race_basis ${id}: no evidence text`); continue; }
  rb.ids[id] = { code: v.code, verified: v.verified === true, why: v.why, ...(v.table ? { table: v.table } : {}) }; applied.race_basis++;
}
for (const [id, v] of Object.entries(ans.twins ?? {})) {
  if (!reg[id] || !reg[v?.supersededBy]) { rejected.push(`twin ${id} -> ${v?.supersededBy}: both ids must be registered`); continue; }
  if (id === v.supersededBy) { rejected.push(`twin ${id}: cannot supersede itself`); continue; }
  ov.indicators[id] = { ...(ov.indicators[id] ?? {}), supersededBy: v.supersededBy, why: ((ov.indicators[id]?.why ?? '') + ' ' + (v.why ?? '')).trim() }; applied.twins++;
}
if (!DRY) { fs.writeFileSync(OV, JSON.stringify(ov, null, 1)); fs.writeFileSync(RB, JSON.stringify(rb, null, 1)); }
console.log(JSON.stringify({ applied, rejected, dry: DRY }, null, 1));
