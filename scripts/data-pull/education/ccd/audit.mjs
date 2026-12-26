// Structural audit of every staged CCD file: duplicate keys, null-without-suppressed, ranges, per-id counts / years / races. Writes evidence/audit.json
import fs from 'node:fs'; import path from 'node:path';
import { DATA, ENT, EVID } from './engine.mjs'; import { IDS } from './ids.mjs';
const files = [...fs.readdirSync(DATA).filter((f) => /^geo_indicators_education_ccd_.*_(state|county|place|zcta)_\d{4}(_\d{4})?(_p\d+)?\.json$/.test(f)).map((f) => path.join(DATA, f)), ...fs.readdirSync(ENT).filter((f) => /^ccd_/.test(f) && !/^ccd_directory_/.test(f)).map((f) => path.join(ENT, f))];
const out = { files: {}, ids: {}, problems: [] }; const seen = new Map();
for (const f of files) {
  const a = JSON.parse(fs.readFileSync(f, 'utf8')); const nm = path.basename(f); out.files[nm] = { rows: a.length, mb: +(fs.statSync(f).size / 1e6).toFixed(2) };
  for (const r of a) {
    const k = `${r.indicator_id}|${r.geography_level}|${r.geography_id}|${r.race_group}|${r.year}`; const kk = seen.get(k); if (kk && kk !== nm) out.problems.push({ dup_across_files: k, a: kk, b: nm }); else if (kk) out.problems.push({ dup_in_file: k, f: nm }); seen.set(k, nm);
    const d = IDS[r.indicator_id]; if (!d) { out.problems.push({ unknown_id: r.indicator_id, f: nm }); continue; }
    if (r.value === null && !r.suppressed) out.problems.push({ null_not_suppressed: k });
    if (r.value !== null) { if (typeof r.value !== 'number' || !Number.isFinite(r.value)) out.problems.push({ bad_value: k, v: r.value }); else { if (r.value < 0) out.problems.push({ negative: k, v: r.value }); if (d.unit === 'percent_0_100' && r.value > 100) out.problems.push({ pct_gt_100: k, v: r.value, f: nm }); if (d.unit === 'count' && d.decimals === 0 && !Number.isInteger(r.value)) out.problems.push({ non_integer_count: k, v: r.value }); } }
    if (r.unit !== d.unit) out.problems.push({ unit_mismatch: k, row: r.unit, def: d.unit });
    if (r.suppressed && r.value !== null) out.problems.push({ suppressed_with_value: k });
    const o = (out.ids[r.indicator_id] ??= { rows: 0, suppressed: 0, geos: {}, years: new Set(), races: new Set() }); o.rows++; if (r.suppressed) o.suppressed++; o.geos[r.geography_level] = (o.geos[r.geography_level] || 0) + 1; o.years.add(r.year); o.races.add(r.race_group);
  }
}
for (const o of Object.values(out.ids)) { o.years = [...o.years].sort(); o.races = [...o.races]; }
out.problem_count = out.problems.length; out.problems = out.problems.slice(0, 60);
fs.writeFileSync(path.join(EVID, 'audit.json'), JSON.stringify(out, null, 1));
console.log('files', files.length, 'ids', Object.keys(out.ids).length, 'problems', out.problem_count); console.log(JSON.stringify(out.problems.slice(0, 15)));
for (const [id, o] of Object.entries(out.ids)) console.log(id.padEnd(48), String(o.rows).padStart(7), 'sup', String(o.suppressed).padStart(6), `${o.years[0]}-${o.years.at(-1)}(${o.years.length})`, o.races.length + 'r', JSON.stringify(o.geos));
