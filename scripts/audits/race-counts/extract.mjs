#!/usr/bin/env node
// topic-race-counts: INCREMENTAL extraction of the served race-count series from geo_shards. A shard is re-parsed only when its (size, mtime) changed since the last run;
// per-shard results live in <scratch>/inc/<level>/<file>.jsonl and are assembled into <scratch>/extract/race_counts/<level>__<year>.jsonl (same line format as census-verify lib/served.mjs).
import './lib/boot.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { SCRATCH } from './lib/boot.mjs';
import { RACE_COUNT_IDS } from './lib/ids.mjs';
import { SHARDS_ROOT as SHARDS, readRows, filesOf } from './lib/shard-rows.mjs';
const LEVELS = ['state', 'county', 'place', 'zcta', 'tract'];
const IDS = new Set(RACE_COUNT_IDS);
const INC = path.join(SCRATCH, 'inc'), OUTD = path.join(SCRATCH, 'extract', 'race_counts');
const manFile = path.join(INC, 'manifest.json');
fs.mkdirSync(INC, { recursive: true }); fs.mkdirSync(OUTD, { recursive: true });
const man = fs.existsSync(manFile) ? JSON.parse(fs.readFileSync(manFile, 'utf8')) : {};
const idsSig = RACE_COUNT_IDS.join(',');
if (man._ids !== idsSig) for (const k of Object.keys(man)) delete man[k];
man._ids = idsSig;
const force = process.argv.includes('--force');
let parsed = 0, reused = 0, rows = 0, kept = 0, changed = false;
for (const level of LEVELS) {
  const dir = path.join(SHARDS, level); const incDir = path.join(INC, level); fs.mkdirSync(incDir, { recursive: true });
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json') && !/\.[a-z][a-z0-9_]*\.json$/.test(f)); // core files only: parts (<id>.<key>.json) are read through the split-aware reader
  const GID = (f) => f.replace(/\.json$/, '');
  const live = new Set(files);
  for (const f of fs.readdirSync(incDir)) if (!live.has(f.replace(/\.jsonl$/, '.json'))) { fs.unlinkSync(path.join(incDir, f)); delete man[`${level}/${f.replace(/\.jsonl$/, '.json')}`]; changed = true; }
  for (const f of files) {
    const sig = filesOf(SHARDS, level, GID(f)).map((rf) => { const st = fs.statSync(path.join(SHARDS, rf)); return `${st.size}:${Math.round(st.mtimeMs)}`; }).join('|'); const key = `${level}/${f}`;
    const target = path.join(incDir, f.replace(/\.json$/, '.jsonl'));
    if (!force && man[key] === sig && fs.existsSync(target)) { reused++; continue; }
    const drows = readRows(SHARDS, level, GID(f)); parsed++; changed = true; const lines = [];
    for (const r of drows) {
      rows++; if (!IDS.has(r.indicator_id)) continue;
      const s = r.suppressed ? (r.suppression_reason ? 2 : 1) : 0;
      lines.push(JSON.stringify([r.year, r.indicator_id, r.geography_id, r.race_group, r.value, s, r.suppression_reason ?? null, typeof r.moe === 'number' ? r.moe : null, path.basename(r.source_file || '')])); kept++;
    }
    const tmp = target + '.tmp'; fs.writeFileSync(tmp, lines.join('\n') + (lines.length ? '\n' : '')); fs.renameSync(tmp, target);
    man[key] = sig;
  }
  // assemble per level/year only when something changed (or outputs are missing)
  const have = fs.readdirSync(OUTD).some((x) => x.startsWith(level + '__'));
  if (changed || !have || force) {
    const by = new Map();
    for (const f of fs.readdirSync(incDir)) for (const line of fs.readFileSync(path.join(incDir, f), 'utf8').split('\n')) { if (!line) continue; const a = JSON.parse(line); const y = a[0]; (by.get(y) ?? by.set(y, []).get(y)).push(JSON.stringify(a.slice(1))); }
    for (const x of fs.readdirSync(OUTD)) if (x.startsWith(level + '__')) fs.unlinkSync(path.join(OUTD, x));
    for (const [y, arr] of by) fs.writeFileSync(path.join(OUTD, `${level}__${y}.jsonl`), arr.join('\n') + '\n');
  }
}
fs.writeFileSync(manFile + '.tmp', JSON.stringify(man)); fs.renameSync(manFile + '.tmp', manFile);
// signature of the extracted data, used by stage.mjs to skip downstream stages
import('node:crypto').then(({ createHash }) => {
  const h = createHash('sha1'); for (const f of fs.readdirSync(OUTD).sort()) { const s = fs.statSync(path.join(OUTD, f)); h.update(f + s.size); }
  fs.writeFileSync(path.join(SCRATCH, 'extract-signature.txt'), h.digest('hex'));
  console.log(JSON.stringify({ shards_parsed: parsed, shards_reused: reused, rows_scanned: rows, rows_kept: kept }));
});
