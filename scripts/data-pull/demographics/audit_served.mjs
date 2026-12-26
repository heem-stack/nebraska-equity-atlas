// Audit of what the site's staged/served files already carry for population-demographic series.
// Reads public/data/geo_indicators_*.json files (selected by registry domain 'demographics' or an extra id regex) and writes a tally
// indicator_id x level x race x year -> n_value, n_null  to a CSV (default: stdout summary + CSV path argument).
// Usage: node scripts/data-pull/demographics/audit_served.mjs <out.csv> [extraIdRegex]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DATA = path.join(ROOT, 'public', 'data');
const reg = JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8').replace(/^\uFEFF/, '')).indicators;
const extra = process.argv[3] ? new RegExp(process.argv[3]) : null;
const wanted = new Set(Object.entries(reg).filter(([id, v]) => v.domain === 'demographics' || (extra && extra.test(id))).map(([id]) => id));
const files = new Set();
for (const id of wanted) for (const f of reg[id].files || []) files.add(f);
const tally = new Map();
let nfiles = 0;
for (const f of [...files].sort()) {
  const p = path.join(DATA, f);
  if (!fs.existsSync(p)) { console.error('missing file', f); continue; }
  let rows;
  try { rows = JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { console.error('parse fail', f, e.message); continue; }
  if (!Array.isArray(rows)) { console.error('not array', f); continue; }
  nfiles++;
  for (const r of rows) {
    if (!wanted.has(r.indicator_id)) continue;
    const level = r.geography_level || r.geo_type || r.geography_type || '?';
    const k = [r.indicator_id, level, r.race_group ?? '', r.year ?? ''].join('|');
    let t = tally.get(k); if (!t) tally.set(k, (t = { n: 0, nul: 0, ids: new Set() }));
    t.n++; if (r.value === null || r.value === undefined) t.nul++;
    t.ids.add(r.geography_id);
  }
}
const out = ['indicator_id,level,race,year,rows,null_rows,geographies'];
for (const [k, t] of [...tally].sort()) out.push(`${k.split('|').join(',')},${t.n},${t.nul},${t.ids.size}`);
fs.writeFileSync(process.argv[2], out.join('\n') + '\n');
console.log('files', nfiles, 'cells', tally.size);
