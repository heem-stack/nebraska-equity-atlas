// Read-only inventory of the cells that lack a declared precision field (work package S1, step 0).
// For each series id it finds the registered public/data files that hold its rows (registry `files`, scripts/data-quality/.row-sources.json,
// or an explicit --files list), reads them READ-ONLY, and records every cell with a value but without the missing field.
// Output: <stage>/inventory/<series>.cells.json (key tuples only, no row payload) and a summary csv. Nothing under public/data is written.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, PUBLIC_DATA, STAGE_ROOT, parseArgs } from './_lib.mjs';

export function readRows(file) {
  const j = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  if (Array.isArray(j)) return j;
  if (j && Array.isArray(j.rows) && Array.isArray(j.fields)) return j.rows.map((r) => Object.fromEntries(j.fields.map((f, i) => [f, r[i]])));
  if (j && Array.isArray(j.rows)) return j.rows;
  if (j && Array.isArray(j.data)) return j.data;
  return [];
}
export function cellKey(r) { return [r.geography_level, r.geography_id, r.year, r.race_group ?? 'all'].join('|'); }
export const hasNum = (x) => x !== null && x !== undefined && x !== '' && Number.isFinite(Number(x));

let _reg, _rs;
export function registry() { return (_reg ??= JSON.parse(fs.readFileSync(path.join(PUBLIC_DATA, 'indicator_registry.json'), 'utf8')).indicators); }
export function rowSources() { return (_rs ??= JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'data-quality', '.row-sources.json'), 'utf8'))); }
export function filesFor(id) {
  const e = registry()[id];
  const f = new Set([...(e?.files ?? []), ...(rowSources()[id]?.files ?? [])]);
  return [...f];
}

/** field: 'moe' | 'se' | 'numerator' | 'denominator' ; returns { files, total, withValue, missing:[{k,row subset}] , perLevel } */
export function inventorySeries(id, fields, files = filesFor(id)) {
  const need = Array.isArray(fields) ? fields : String(fields).split('+');
  const out = { id, files: [], total: 0, withValue: 0, missing: [], levels: {} };
  const seen = new Set();
  for (const f of files) {
    const fp = path.join(PUBLIC_DATA, f);
    if (!fs.existsSync(fp)) continue;
    out.files.push(f);
    for (const r of readRows(fp)) {
      if ((r.indicator_id ?? r.series_id) !== id) continue;
      const key = cellKey(r);
      out.total++;
      if (!hasNum(r.value)) continue;
      out.withValue++;
      if (seen.has(key)) continue; // a cell present in two files is one cell
      seen.add(key);
      const lacking = need.filter((n) => !hasNum(r[n]));
      out.levels[r.geography_level] = (out.levels[r.geography_level] ?? 0) + 1;
      if (lacking.length) out.missing.push({ level: r.geography_level, gid: String(r.geography_id), year: Number(r.year), race: r.race_group ?? 'all', value: Number(r.value), numerator: hasNum(r.numerator) ? Number(r.numerator) : null, denominator: hasNum(r.denominator) ? Number(r.denominator) : null, file: f, lacking });
    }
  }
  return out;
}

/** One pass over every needed file; map: { id: fields } ; filesOverride: { id: [files] } */
export function inventoryBatch(map, filesOverride = {}) {
  const ids = Object.keys(map);
  const byFile = new Map();
  const out = {};
  for (const id of ids) {
    out[id] = { id, files: [], total: 0, withValue: 0, missing: [], levels: {}, _seen: new Set() };
    for (const f of (filesOverride[id] ?? filesFor(id))) { if (!byFile.has(f)) byFile.set(f, new Set()); byFile.get(f).add(id); }
  }
  for (const [f, set] of byFile) {
    const fp = path.join(PUBLIC_DATA, f);
    if (!fs.existsSync(fp)) continue;
    for (const id of set) out[id].files.push(f);
    for (const r of readRows(fp)) {
      const id = r.indicator_id ?? r.series_id;
      if (!set.has(id)) continue;
      const o = out[id];
      const key = cellKey(r);
      o.total++;
      if (!hasNum(r.value)) continue;
      if (o._seen.has(key)) continue;
      o._seen.add(key);
      o.withValue++;
      o.levels[r.geography_level] = (o.levels[r.geography_level] ?? 0) + 1;
      const need = Array.isArray(map[id]) ? map[id] : String(map[id]).split('+');
      const lacking = need.filter((n) => !hasNum(r[n]));
      if (lacking.length) o.missing.push({ level: r.geography_level, gid: String(r.geography_id), year: Number(r.year), race: r.race_group ?? 'all', value: Number(r.value), numerator: hasNum(r.numerator) ? Number(r.numerator) : null, denominator: hasNum(r.denominator) ? Number(r.denominator) : null, file: f, lacking });
    }
  }
  for (const id of ids) delete out[id]._seen;
  return out;
}

if (path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1] ?? '')) {
  const a = parseArgs();
  const ids = String(a.ids ?? '').split(',').filter(Boolean);
  const fields = String(a.fields ?? 'moe');
  fs.mkdirSync(path.join(STAGE_ROOT, 'inventory'), { recursive: true });
  const res = inventoryBatch(Object.fromEntries(ids.map((i) => [i, fields])), a.files ? Object.fromEntries(ids.map((i) => [i, String(a.files).split(',')])) : {});
  for (const id of ids) {
    const inv = res[id];
    fs.writeFileSync(path.join(STAGE_ROOT, 'inventory', id.replace(/[^A-Za-z0-9_.-]/g, '_') + '.cells.json'), JSON.stringify(inv));
    console.log(id, 'files', inv.files.length, 'cells', inv.withValue, 'missing', inv.missing.length);
  }
}
