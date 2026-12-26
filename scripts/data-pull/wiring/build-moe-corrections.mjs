#!/usr/bin/env node
/**
 * build-moe-corrections.mjs -- stat-datawriter. Turns stat-census's staged Census-API margin-of-error files
 * (<notes>/fix-reports/moe-repull/moe-repull-v1/<series>.v1.json: rows [level, geo id, year, race, value, moe, numerator, denominator, moe_basis, white_definition])
 * into ONE keyed corrections file for the fix engine (apply_corrections: fold onto the registered rows, never a second source file) plus the (series, file) rule list.
 * The engine key includes the row's own `measure`, which the staged files do not carry, so the keys are completed from the served files themselves
 * (every measure variant of a matched cell gets the correction). Coverage (staged cells that matched no served row) is printed per series.
 *   node scripts/data-pull/wiring/build-moe-corrections.mjs --where <series -> [files].json> [--dir <moe-repull-v1>] [--out-rules <file>]
 *   -> scripts/data-quality/fix-keys/moe-repull-v1.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normRow } from '../../data-quality/lib.mjs';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const arg = (n) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : null; };
// staged directories in order; a later directory REPLACES the same cell of an earlier one (v2 replaces the v1 quadrature cells with the published base)
const BASE = 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports/moe-repull'.replace('ff4e574/fix-reports', 'ff4e574/fix-reports');
const DIRS = (arg('dirs') ?? `${BASE}/moe-repull-v1,${BASE}/moe-repull-v2,${BASE}/moe-repull-v3`).split(',');
const where = JSON.parse(fs.readFileSync(arg('where'), 'utf8'));
// served precision: integer percents (acs5_2022.* place cells) differ from the API value by up to half a unit (stat-census, 2026-12-25)
const decimalsOf = (v) => { const s = String(v); const i = s.indexOf('.'); return i < 0 ? 0 : s.length - i - 1; };
const staged = new Map(); // series -> Map(key -> set)
for (const DIR of DIRS.filter((d) => fs.existsSync(d))) for (const f of fs.readdirSync(DIR).filter((x) => /\.v\d\.json$/.test(x)).sort()) {
  const j = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); const id = j.series ?? f.replace(/\.v\d\.json$/, '');
  const ix = Object.fromEntries(j.fields.map((n, i) => [n, i])); const m = staged.get(id) ?? new Map();
  for (const r of j.rows) {
    const g = (k) => r[ix[k]]; const set = {}; if (typeof g('value') === 'number') set.__value = g('value');
    for (const k of ['moe', 'numerator', 'denominator']) if (typeof g(k) === 'number') set[k] = g(k);
    if (g('moe_basis')) set.moe_basis = g('moe_basis');
    if (g('white_definition')) set.white_definition = g('white_definition');
    if (!Object.keys(set).length) continue;
    m.set(`${g('geography_level')}:${g('geography_id')}|${g('year')}|${g('race_group')}|${ix.measure !== undefined && g('measure') ? g('measure') : ''}`, set);
  }
  staged.set(id, m);
}
const out = new Map(); const hit = new Map(); const rules = []; const mism = [];
for (const [id, files] of Object.entries(where)) {
  const m = staged.get(id); if (!m) continue;
  for (const fn of files) {
    const rows = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', fn), 'utf8')); let any = 0;
    for (const raw of rows) {
      const n = normRow(raw); if (n.ind !== id) continue;
      const cands = [`${n.geo.level}:${n.geo.id}`]; if (n.geo.level === 'place' && raw.place_fips) cands.push(`place:${raw.place_fips}`);
      for (const c of cands) {
        const k = `${c}|${n.yearRaw}|${n.race.race}`; const set = m.get(`${k}|${n.measure}`) ?? m.get(`${k}|`); if (!set) continue;
        const sv = set.__value; // a served value that disagrees with the API value must NOT get that cell's numerator/denominator (they would contradict the shown value: DERIVED_MISMATCH); listed for the owner instead
        if (typeof sv === 'number' && typeof n.value === 'number' && Math.abs(n.value - sv) > Math.max(0.06, 0.5 * 10 ** -decimalsOf(n.value))) { mism.push({ id, file: fn, key: k, served: n.value, api: sv }); break; }
        const { __value, ...setClean } = set;
        const ck = [id, n.geo.level, n.geo.id, n.race.race, String(n.yearRaw), n.measure].join('|');
        if (!out.has(ck)) out.set(ck, [id, n.geo.level, n.geo.id, n.race.race, String(n.yearRaw), n.measure, setClean]);
        const hs = hit.get(id) ?? hit.set(id, new Set()).get(id); hs.add(m.has(`${k}|${n.measure}`) ? `${k}|${n.measure}` : `${k}|`); any++; break;
      }
    }
    if (any) rules.push({ id, file: fn, cells: any });
  }
}
const cov = [...staged].map(([id, m]) => [id, m.size, hit.get(id)?.size ?? 0]);
fs.writeFileSync(path.join(ROOT, 'scripts', 'data-quality', 'fix-keys', 'moe-repull-v1.json'), JSON.stringify({ _doc: 'stat-datawriter: Census API margin of error (90 percent), numerator and denominator for legacy series, staged by stat-census (moe-repull-v1); folded onto the served rows by apply_corrections. Row = [indicator_id, level, geo id, race, year, measure, {fields to set}].', rows: [...out.values()] }) + '\n');
fs.writeFileSync(arg('out-rules') ?? 'moe-rules.json', JSON.stringify({ rules, coverage: cov }));
console.log('series', staged.size, 'correction rows', out.size, 'rules', rules.length, 'staged cells', cov.reduce((a, c) => a + c[1], 0), 'matched staged cells', cov.reduce((a, c) => a + c[2], 0));
fs.writeFileSync((arg('out-rules') ?? 'moe-rules.json').replace(/\.json$/, '-mismatch.json'), JSON.stringify(mism, null, 1));
console.log('served value differs from the API value (no margin folded):', mism.length);
for (const [id, t, h] of cov) if (h < t) console.log('  unmatched', id, `${h}/${t}`);
