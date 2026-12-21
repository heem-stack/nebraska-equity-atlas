#!/usr/bin/env node
/** Turns a domain session's race-basis evidence file (per id: source table, verdict, Census concept strings) into race-basis-overrides.json
 *  entries ({code, why, verified:true, evidence}).  node scripts/data-quality/apply-race-evidence.mjs <evidence.json> */
import fs from 'node:fs';
import path from 'node:path';
import { __dirname } from './lib.mjs';
const src = process.argv[2];
if (!src) { console.error('usage: apply-race-evidence.mjs <evidence.json>'); process.exit(2); }
const ev = JSON.parse(fs.readFileSync(src, 'utf8'));
const OV = path.join(__dirname, 'race-basis-overrides.json');
const ov = fs.existsSync(OV) ? JSON.parse(fs.readFileSync(OV, 'utf8')) : { _doc: 'Hand/evidence-based race_basis decisions; win over the rule classifier. verified:true = backed by Census API concept strings or the source parameter list.', ids: {} };
let n = 0; const skipped = [];
for (const [id, e] of Object.entries(ev.ids ?? {})) {
  const v = String(e.verdict ?? '');
  let code = null;
  if (/^NO RACE SPLIT/.test(v)) code = 'not_applicable';
  else if (/^VERIFIED: white = iteration H/.test(v)) code = 'acs_iteration';
  else if (/^VERIFIED: every group is NON-Hispanic/.test(v)) code = 'nonhispanic_all';
  else if (/^VERIFIED via POPGROUP/.test(v)) code = 'acs_iteration';
  else if (/^VERIFIED against the API parameter values/.test(v)) code = 'alone_any_origin';
  else if (/^see claimed_race_basis/.test(v)) code = /pep/i.test(id) ? 'acs_iteration' : 'nonhispanic_all';
  if (!code) { skipped.push(id); continue; }
  ov.ids[id] = { code, verified: true, why: `${path.basename(src)}: ${v.slice(0, 140)}`, table: e.source_table ?? null };
  n++;
}
fs.writeFileSync(OV, JSON.stringify(ov, null, 1) + '\n');
console.log(`race-basis-overrides.json: ${n} id(s) written, ${skipped.length} skipped${skipped.length ? ': ' + skipped.slice(0, 8).join(', ') : ''}`);
