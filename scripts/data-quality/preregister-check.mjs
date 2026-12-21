#!/usr/bin/env node
/**
 * preregister-check.mjs -- PRE-REGISTRATION gate (error register E-007): a data file may not be handed to the wiring wave unless EVERY
 * indicator_id in it already has an entry in public/data/indicator_registry.json (label, unit, direction, measureType, race_basis).
 *   node scripts/data-quality/preregister-check.mjs public/data/geo_indicators_x.json [more files...]
 * Exit 1 lists the missing ids and which provider manifest should carry them (scripts/data-pull/manifests/*_indicator_metadata.json).
 * Run by data-gap-wiring's lint-new-file/run-wave BEFORE queueing; the strict validator (META_MISSING) is the second line of defence.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, readJson, rowsOf } from './lib.mjs';
const files = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!files.length) { console.error('usage: preregister-check.mjs <file.json> ...'); process.exit(2); }
const reg = readJson(path.join(DATA_DIR, 'indicator_registry.json')).json.indicators;
let bad = 0;
for (const f of files) {
  const p = fs.existsSync(f) ? f : path.join(DATA_DIR, path.basename(f));
  let rows; try { rows = rowsOf(readJson(p).json); } catch (e) { console.error(`FAIL ${f}: not valid JSON (${e.message.slice(0, 60)})`); bad++; continue; }
  if (!rows) { console.error(`FAIL ${f}: not a row array`); bad++; continue; }
  const ids = new Map();
  for (const r of rows) { const id = r.indicator_id ?? r.indicator; if (id != null) ids.set(id, (ids.get(id) ?? 0) + 1); }
  const missing = [...ids.keys()].filter((i) => !reg[i]);
  const incomplete = [...ids.keys()].filter((i) => reg[i] && (!reg[i].label || !reg[i].unit || !reg[i].direction || !reg[i].race_basis));
  if (missing.length || incomplete.length) {
    bad++;
    console.error(`FAIL ${path.basename(p)}: ${missing.length} id(s) without registry metadata${missing.length ? ': ' + missing.slice(0, 8).join(', ') + (missing.length > 8 ? ' ...' : '') : ''}${incomplete.length ? `; ${incomplete.length} incomplete` : ''}`);
  } else console.log(`ok   ${path.basename(p)}: ${ids.size} ids all registered`);
}
process.exit(bad ? 1 : 0);
