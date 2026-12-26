#!/usr/bin/env node
/**
 * split-suppressed.mjs -- shard-budget option 3 (main session decision 2026-12-24): rows that carry NO value (value null + suppressed / suppression_reason)
 * stay out of the geography shards but are NEVER lost:
 *   - they move, byte for byte, into a companion file  <name>_suppressed.json  (same folder, not registered with `shard: true`, available to downloads and ledgers);
 *   - a compact per indicator x level x race summary is merged into  public/data/suppression_summary.json  so the pages can say
 *     'Suppressed by the source (small numbers)' instead of showing a silent blank.
 *
 *   node scripts/data-pull/wiring/split-suppressed.mjs '<regex on file names>' [--dry-run] [--min-suppressed 1]
 *
 * Idempotent: a file with no suppressed rows is left byte-identical; a file already split only has its (empty) summary refreshed.
 * The companion is rebuilt from scratch on every run from the CURRENT main file plus the old companion rows that are not in the main file, so a
 * topic generator that re-emits the full file is handled by re-running this script. Counts are conserved: main + companion rows = original rows.
 *
 * suppression_summary.json shape:
 *   { generatedBy, note, files: { <file>: { rowsMoved, companion } },
 *     ids: { <indicator_id>: { <level>: { <race>: { suppressed: n, reasons: { <reason>: n } } } } } }
 * Published counts per id x level (and per race) are in downloads_meta.json (indicators[].published / publishedByRace), built from the shards.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DATA = path.join(ROOT, 'public', 'data');
const SUMMARY = path.join(DATA, 'suppression_summary.json');
const argv = process.argv.slice(2);
const rx = argv.find((a) => !a.startsWith('--'));
const dry = argv.includes('--dry-run');
if (!rx) { console.error('usage: split-suppressed.mjs <file regex> [--dry-run]'); process.exit(2); }

export const isSuppressedOnly = (r) => (r.value === null || r.value === undefined) && (r.suppressed === true || r.suppressed === 1 || !!r.suppression_reason);
const levelOf = (r) => String(r.geography_level ?? r.geo_type ?? 'unknown').toLowerCase();
const raceOf = (r) => String(r.race_group ?? r.race ?? 'unknown');
const rowsOf = (j) => (Array.isArray(j) ? j : Object.values(j).find(Array.isArray));
const stripBom = (t) => t.replace(/^\uFEFF/, '');

export function summarize(rows) {
  const ids = {};
  for (const r of rows) {
    const id = r.indicator_id; if (!id) continue;
    const L = ((ids[id] ??= {})[levelOf(r)] ??= {});
    const e = (L[raceOf(r)] ??= { suppressed: 0, reasons: {} });
    e.suppressed++;
    const why = String(r.suppression_reason ?? 'suppressed'); e.reasons[why] = (e.reasons[why] ?? 0) + 1;
  }
  return ids;
}

const summary = fs.existsSync(SUMMARY) ? JSON.parse(fs.readFileSync(SUMMARY, 'utf8')) : { generatedBy: 'scripts/data-pull/wiring/split-suppressed.mjs', note: 'suppressed-only rows kept out of the geography shards (shard budget option 3); counts per indicator x level x race; the rows themselves are in the *_suppressed.json companion files', files: {}, ids: {} };
const files = fs.readdirSync(DATA).filter((f) => new RegExp(rx).test(f) && f.endsWith('.json') && !f.endsWith('_suppressed.json') && /^geo_indicators_/.test(f)).sort();
let moved = 0, touched = 0;
for (const f of files) {
  const p = path.join(DATA, f);
  const text = fs.readFileSync(p, 'utf8');
  const json = JSON.parse(stripBom(text));
  const rows = rowsOf(json);
  if (!Array.isArray(rows)) continue;
  const supp = rows.filter(isSuppressedOnly);
  const compPath = p.replace(/\.json$/, '_suppressed.json');
  let prevComp = [];
  if (fs.existsSync(compPath)) { try { prevComp = rowsOf(JSON.parse(stripBom(fs.readFileSync(compPath, 'utf8')))) ?? []; } catch { prevComp = []; } }
  if (!supp.length && !prevComp.length) continue;
  const keep = rows.filter((r) => !isSuppressedOnly(r));
  const key = (r) => [r.indicator_id, r.measure ?? '', levelOf(r), r.geography_id, raceOf(r), r.year].join('|');
  const mainKeys = new Set(keep.map(key));
  const comp = [...supp, ...prevComp.filter((r) => !mainKeys.has(key(r)))]; // an old companion row whose cell now has a value in the main file is dropped
  const seen = new Set(); const compU = comp.filter((r) => { const k = key(r); if (seen.has(k)) return false; seen.add(k); return true; });
  // conserve: every moved row is in the companion
  if (supp.length > compU.length) throw new Error(`${f}: conservation failed (${supp.length} moved, ${compU.length} kept)`);
  summary.files[f] = { rowsMoved: supp.length, rowsInCompanion: compU.length, companion: path.basename(compPath) };
  for (const [id, lv] of Object.entries(summarize(compU))) summary.ids[id] = { ...(summary.ids[id] ?? {}), ...lv };
  moved += supp.length; touched++;
  if (dry) { console.log(`${f}: ${rows.length} rows -> ${keep.length} published + ${compU.length} suppressed companion`); continue; }
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const out = Array.isArray(json) ? keep : { ...json, [Object.keys(json).find((k) => Array.isArray(json[k]))]: keep };
  const body = (o) => JSON.stringify(o) + (text.endsWith('\n') ? eol : '');
  fs.writeFileSync(compPath + '.tmp', JSON.stringify(compU)); fs.renameSync(compPath + '.tmp', compPath);
  fs.writeFileSync(p + '.tmp', body(out)); fs.renameSync(p + '.tmp', p);
  console.log(`${f}: ${rows.length} -> ${keep.length} published, ${compU.length} suppressed in ${path.basename(compPath)}`);
}
if (!dry && (touched || argv.includes('--rebuild-summary'))) {
  // the per-id summary is rebuilt from EVERY companion the file list names (not just the files of this run): an id served by many per-year files
  // otherwise keeps only the last file's counts. A file entry whose main file or companion no longer exists is dropped (a reshard replaced it).
  const ids = {};
  for (const [fn, ent] of Object.entries(summary.files)) {
    const cp = path.join(DATA, ent.companion ?? '');
    if (!ent.companion || !fs.existsSync(cp) || !fs.existsSync(path.join(DATA, fn))) { delete summary.files[fn]; continue; }
    let rows; try { rows = rowsOf(JSON.parse(stripBom(fs.readFileSync(cp, 'utf8')))) ?? []; } catch { continue; }
    for (const [id, lv] of Object.entries(summarize(rows))) for (const [level, byRace] of Object.entries(lv)) for (const [race, v] of Object.entries(byRace)) {
      const cell = ((ids[id] ??= {})[level] ??= {})[race] ??= { suppressed: 0, reasons: {} };
      cell.suppressed += v.suppressed; for (const [why, n] of Object.entries(v.reasons ?? {})) cell.reasons[why] = (cell.reasons[why] ?? 0) + n;
    }
  }
  summary.ids = ids;
  summary.generatedAt = new Date().toISOString();
  fs.writeFileSync(SUMMARY + '.tmp', JSON.stringify(summary)); fs.renameSync(SUMMARY + '.tmp', SUMMARY);
}
console.log(`${dry ? 'would move' : 'moved'} ${moved} suppressed-only rows from ${touched} files`);
