// Inventory of EVERY series in reliability-declared-precision-missing.csv (work package S1): which registered public/data files hold its rows, how many
// cells have a value, how many of those lack the declared field in the STAGED rows. A series whose staged rows already carry the field is a carry-through
// case (the shard builder drops it), not a pull. Read-only; writes <stage>/inventory/*.cells.json and <stage>/inventory/inventory-all.csv.
import fs from 'node:fs';
import path from 'node:path';
import { STAGE_ROOT, parseArgs } from './_lib.mjs';
import { inventoryBatch, filesFor } from './inventory.mjs';

const a = parseArgs();
const FR = a.reports ?? 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports';
const parseCsv = (f) => {
  const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/).filter(Boolean);
  const hdr = lines[0].split(',');
  return lines.slice(1).map((l) => { const out = []; let cur = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === ',' && !q) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return Object.fromEntries(hdr.map((h, i) => [h, out[i]])); });
};
const miss = parseCsv(path.join(FR, 'reliability-declared-precision-missing.csv'));
const cand = Object.fromEntries(parseCsv(path.join(FR, 'precision-repull-candidates.csv')).map((r) => [r.series, r]));
const extra = a.filemap ? JSON.parse(fs.readFileSync(String(a.filemap), 'utf8')) : {};
const skip = new Set(String(a.skip ?? '').split(',').filter(Boolean));
const fieldFor = (r) => {
  const c = cand[r.series];
  if (c?.field_missing) return c.field_missing;
  return r.basis_registry === 'moe' ? 'moe' : r.basis_registry === 'se' ? 'se' : 'numerator+denominator';
};
const map = {}, files = {};
for (const r of miss) {
  if (skip.has(r.series)) continue;
  map[r.series] = fieldFor(r);
  const f = new Set([...filesFor(r.series), ...(extra[r.series] ?? [])]);
  files[r.series] = [...f];
}
const res = inventoryBatch(map, files);
fs.mkdirSync(path.join(STAGE_ROOT, 'inventory'), { recursive: true });
const rows = [['series', 'declared_missing', 'field', 'files', 'cells_with_value', 'staged_cells_lacking_field', 'levels', 'years_min', 'years_max']];
for (const r of miss) {
  const o = res[r.series]; if (!o) continue;
  fs.writeFileSync(path.join(STAGE_ROOT, 'inventory', r.series.replace(/[^A-Za-z0-9_.-]/g, '_') + '.cells.json'), JSON.stringify(o));
  const ys = o.missing.map((m) => m.year);
  rows.push([r.series, r.declared_precision_missing, map[r.series], o.files.length, o.withValue, o.missing.length, Object.keys(o.levels).join('|'), ys.length ? Math.min(...ys) : '', ys.length ? Math.max(...ys) : '']);
}
fs.writeFileSync(path.join(STAGE_ROOT, 'inventory', 'inventory-all.csv'), rows.map((r) => r.join(',')).join('\n') + '\n');
console.log('inventoried', rows.length - 1);
