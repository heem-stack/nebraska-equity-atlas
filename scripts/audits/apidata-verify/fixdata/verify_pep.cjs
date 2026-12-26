'use strict';
// Independent re-check of the pep_race_alone_legacy package: fresh (noCache) requests with a different query shape (one AGE code per request).
const fs = require('fs'); const path = require('path');
const { http, OUT_ROOT, servedValue, served } = require('./_common.cjs');
const L = require('../sources/census_nonacs_lib.cjs');
const U = 'https://api.census.gov/data/2025/pep/charv';
const dir = path.join(OUT_ROOT, 'pep_race_alone_legacy');
const rd = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
const rows = [...rd('rows.json'), ...rd('rows_additions_state.json'), ...rd('rows_additions_county.json')];
const key = (r) => [r.indicator_id, r.geography_id, r.race_group, r.year].join('|');
const idx = new Map(rows.map((r) => [key(r), r]));
const G = { all: ['001', '0'], white: ['002', '0'], black: ['004', '0'], aian: ['006', '0'], asian: ['012', '0'], nhpi: ['050', '0'], multiracial: ['102', '0'], hispanic: ['001', '2'] };
const U18 = ['0001', ...Array.from({ length: 17 }, (_, i) => String(i + 1).padStart(2, '0') + '00')];
const P65S = [...Array.from({ length: 20 }, (_, i) => String(i + 65).padStart(2, '0') + '00'), '8599'];
const P65R = ['6569', '7074', '7579', '8084', '8599'];
async function pop(level, id, race, year, age) {
  const [pg, h] = G[race];
  const p = { get: 'POP', for: level === 'state' ? 'state:31' : 'county:' + id.slice(2), MONTH: '7', SEX: '0', POPGROUP: pg, HISP: h, YEAR: String(year), AGE: age };
  if (level === 'county') p.in = 'state:31';
  const j = await http.get(U, { params: p, secretParam: ['key', 'CENSUS_API_KEY'], noCache: true });
  return Number(j[1][0]);
}
(async () => {
  const checks = [
    ['state', '31', 'black', 2025, 'single'], ['state', '31', 'hispanic', 2025, 'single'], ['state', '31', 'white', 2025, 'single'], ['state', '31', 'aian', 2025, 'single'],
    ['state', '31', 'multiracial', 2023, 'single'], ['state', '31', 'black', 2021, 'single'], ['state', '31', 'nhpi', 2022, 'single'], ['state', '31', 'all', 2025, 'single'],
    ['county', '31055', 'black', 2025, 'range'], ['county', '31109', 'hispanic', 2024, 'range'], ['county', '31153', 'asian', 2023, 'range'], ['county', '31055', 'white', 2020, 'range'], ['county', '31019', 'aian', 2022, 'range'], ['county', '31055', 'all', 2025, 'single'],
  ];
  const out = []; let bad = 0;
  for (const [lv, id, race, yr, mode] of checks) {
    const tot = await pop(lv, id, race, yr, '0000');
    let u = null, p = 0;
    if (mode === 'single') { u = 0; for (const a of U18) u += await pop(lv, id, race, yr, a); for (const a of P65S) p += await pop(lv, id, race, yr, a); } else for (const a of P65R) p += await pop(lv, id, race, yr, a);
    const eU = idx.get(['demographics.pep_pct_under18_by_race', id, race, yr].join('|')), eP = idx.get(['demographics.pep_pct_65plus_by_race', id, race, yr].join('|')), eT = idx.get(['demographics.pep_population_total', id, race, yr].join('|')), eS = idx.get(['demographics.pep_population_share', id, race, yr].join('|'));
    const rec = { geo: id, race, year: yr, fresh_total: tot, pkg_total: eT ? eT.value : '(all: no count row)', fresh_u18_pct: u === null ? 'n/a(range-only)' : Math.round(1e4 * 100 * u / tot) / 1e4, pkg_u18_pct: eU ? eU.value : 'absent', fresh_65p_pct: Math.round(1e4 * 100 * p / tot) / 1e4, pkg_65p_pct: eP ? eP.value : 'absent' };
    rec.ok = (!eT || eT.value === tot) && (u === null ? !eU : Math.abs(eU.value - rec.fresh_u18_pct) < 1e-9) && Math.abs(eP.value - rec.fresh_65p_pct) < 1e-9;
    if (!rec.ok) bad++;
    // served comparison (state only; total on the active series pep_v2025_population)
    if (lv === 'state') { const sv = servedValue('state', '31', 'pep_v2025_population', race, yr); rec.served_pep_v2025_population = sv ? sv.value : null; const lv0 = servedValue('state', '31', 'demographics.pep_population_total', race, yr); rec.served_legacy_total = lv0 ? lv0.value : null; }
    out.push(rec);
  }
  console.table(out); console.log('mismatches', bad);
  fs.writeFileSync(path.join(dir, 'validation_fresh_recheck.json'), JSON.stringify(out, null, 1));
})().catch((e) => { console.error(e.message); process.exit(1); });
