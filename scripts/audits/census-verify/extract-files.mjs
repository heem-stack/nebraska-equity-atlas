#!/usr/bin/env node
/**
 * census-verify / extract-files.mjs - extract the SOURCE rows (public/data/geo_indicators_*.json, the staged/folded row files the generators write) of a list of
 * indicator ids into an extract tag, in the same per-(level, year) JSONL format as lib/served.mjs, so run.mjs can reconcile them against the Census API.
 * Used by the moe re-pull (moe-repull.mjs): the rows that lack moe/numerator/denominator are exactly the staged rows, and the shard tree is built from them.
 *
 *   node scripts/audits/census-verify/extract-files.mjs --tag=moe5 --ids=a,b,c [--files=f1.json,f2.json] [--ids-file=<json array>]
 * Files per id = the registry's `files` list for the id, plus `--files`, plus config/moe-repull-files.json (id -> [file prefixes / names]).
 * JSONL row: [indicator_id, gid, race, value, s, why, moe, src, extra] (extra = {year_raw, numerator, denominator, measure, level_raw}).
 * Read-only on public/data. Writes only under the scratch extract tag.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib/census-client.mjs';
import { dirFor } from './lib/served.mjs';
import { levelOf, raceOf, yearOf } from './lib/source-rows.mjs';

const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const TAG = arg('tag', 'moe5');
let IDS = arg('ids') ? arg('ids').split(',') : [];
if (arg('ids-file')) IDS = JSON.parse(fs.readFileSync(arg('ids-file'), 'utf8'));
const KEEP_MOE = new Set(fs.existsSync(path.join(process.env.CENSUS_VERIFY_SCRATCH || 'C:/Users/meeha/gate-scratch/stat-verify/stat-census', 'moe-keep-source-moe.json')) ? JSON.parse(fs.readFileSync(path.join(process.env.CENSUS_VERIFY_SCRATCH || 'C:/Users/meeha/gate-scratch/stat-verify/stat-census', 'moe-keep-source-moe.json'), 'utf8')) : []);
const EXTRA_FILES = arg('files') ? arg('files').split(',') : [];
const DATA = path.join(ROOT, 'public', 'data');
const reg = JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8')).indicators;
const cfgPath = path.join(ROOT, 'scripts', 'audits', 'census-verify', 'config', 'moe-repull-files.json');
const cfg = fs.existsSync(cfgPath) ? JSON.parse(fs.readFileSync(cfgPath, 'utf8')) : {};
const allFiles = fs.readdirSync(DATA).filter((f) => f.startsWith('geo_indicators_') && f.endsWith('.json'));

const filesFor = (id) => {
  const s = new Set([...(reg[id]?.files || []), ...EXTRA_FILES]);
  for (const p of cfg[id] || []) for (const f of allFiles) if (f === p || f.startsWith(p)) s.add(f);
  return [...s];
};

const DIR = dirFor(TAG); fs.mkdirSync(DIR, { recursive: true });
const want = new Set(IDS);
const byFile = new Map();   // file -> ids that list it
for (const id of IDS) for (const f of filesFor(id)) (byFile.get(f) ?? byFile.set(f, new Set()).get(f)).add(id);
for (const f of fs.readdirSync(DIR)) if (f.endsWith('.jsonl')) fs.unlinkSync(path.join(DIR, f));

const out = new Map(); let kept = 0, missingFiles = [], unknownLevel = 0; const unmappedRace = {}; const perId = {};
for (const [f, ids] of byFile) {
  const full = path.join(DATA, f);
  if (!fs.existsSync(full)) { missingFiles.push(f); continue; }
  let raw;
  try { raw = JSON.parse(fs.readFileSync(full, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { missingFiles.push(f + ' (unreadable)'); continue; }
  const rows = Array.isArray(raw) ? raw : raw.rows || raw.data || [];
  for (const r of rows) {
    const id = r.indicator_id ?? r.indicator;
    if (!want.has(id)) continue;
    const level = levelOf(r);
    if (!level) { unknownLevel++; continue; }
    const yr = yearOf(r.year ?? r.vintage_year); if (!yr) continue;
    const sup = r.suppressed === true || r.value === null || r.value === undefined || r.value === '';
    const why = sup ? (r.suppression_reason || null) : null;
    const race = raceOf(r);
    if (race === null) { unmappedRace[String(r.raceth_label ?? r.race_label ?? r.race_name ?? r.race_group ?? r.raceth)] = (unmappedRace[String(r.raceth_label ?? r.race_label ?? r.race_name ?? r.race_group ?? r.raceth)] || 0) + 1; continue; }
    const moe = (r.moe_basis || !KEEP_MOE.has(id)) ? null : (r.moe ?? r.margin_of_error ?? null);   // a margin that carries moe_basis is one of OUR staged margins already folded into the file: treated as absent so a re-run reproduces the staged files from the API instead of skipping the folded cells
    const extra = { y: r.year, num: r.numerator ?? null, den: r.denominator ?? null, m: r.measure ?? null, lv: r.geography_level ?? r.geo_type ?? null };
    const k = `${level}__${yr}`;
    (out.get(k) ?? out.set(k, []).get(k)).push(JSON.stringify([id, (String(r.geography_id ?? r.geo_id ?? r.geo_code_long) === 'NE' ? '31' : String(r.geography_id ?? r.geo_id ?? r.geo_code_long)), race, sup ? null : Number(r.value), sup ? (why ? 2 : 1) : 0, why, moe === null ? null : Number(moe), f, extra]));
    kept++; (perId[id] ??= { rows: 0, withMoe: 0, shown: 0, shownNoMoe: 0, files: new Set() }); perId[id].rows++; if (moe !== null) perId[id].withMoe++; if (!sup) { perId[id].shown++; if (moe === null) perId[id].shownNoMoe++; } perId[id].files.add(f);
  }
}
for (const [k, lines] of out) fs.writeFileSync(path.join(DIR, `${k}.jsonl`), lines.join('\n') + '\n');
const summary = Object.fromEntries(Object.entries(perId).map(([id, v]) => [id, { rows: v.rows, withMoe: v.withMoe, shown: v.shown, shownNoMoe: v.shownNoMoe, files: v.files.size }]));
fs.writeFileSync(path.join(DIR, '_summary.json'), JSON.stringify({ tag: TAG, kept, unknownLevel, unmappedRace, missingFiles, idsWithRows: Object.keys(perId).length, idsAsked: IDS.length, summary }, null, 1));
console.log(JSON.stringify({ tag: TAG, kept, unknownLevel, unmappedRace, missingFiles: missingFiles.length, idsWithRows: Object.keys(perId).length, idsAsked: IDS.length, files: byFile.size, levelYears: out.size }));
