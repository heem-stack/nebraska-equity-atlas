// Population Estimates Program (vintage 2025) county + state population by race / Hispanic origin, July 1 of 2020-2025.
// Source: https://api.census.gov/data/2025/pep/charv (POPGROUP / HISP / SEX=0 / AGE=0000 / UNIVERSE=R / MONTH=7).
// Race basis: canonical 'white' = White alone, NOT Hispanic (POPGROUP 002 with HISP=1); 'hispanic' = HISP=2 (any race);
// black/aian/asian/nhpi = race alone, any ethnicity (HISP=0); 'multiracial' = POPGROUP 102 (two or more races, any ethnicity).
// Usage: node scripts/data-pull/demographics/pep_charv.mjs
import fs from 'node:fs';
import path from 'node:path';
import { censusGet, table } from '../_shared-hde/census.mjs';
import { ROWS_DIR } from '../_shared-hde/engine.mjs';

const API = 'https://api.census.gov/data/2025/pep/charv';
const SPEC = [
  // [race_group, label, POPGROUP, HISP]
  ['all', 'All', '001', '0'],
  ['white', 'White', '002', '1'],
  ['black', 'Black', '004', '0'],
  ['aian', 'Native American', '006', '0'],
  ['asian', 'Asian American', '012', '0'],
  ['nhpi', 'Pacific Islander', '050', '0'],
  ['multiracial', 'Mixed/other', '102', '0'],
  ['hispanic', 'Latino', '001', '2'],
];
const r2 = (x) => Math.round(x * 100) / 100;
for (const geo of ['state', 'county']) {
  const geoq = geo === 'state' ? 'for=state:31' : 'for=county:*&in=state:31';
  const raw = table(await censusGet(`${API}?get=NAME,POP,YEAR,MONTH,POPGROUP,HISP,SEX,AGE&${geoq}&MONTH=7&SEX=0&AGE=0000&UNIVERSE=R`));
  const idx = new Map(); // id|year|pg|hisp -> pop
  const names = new Map();
  for (const r of raw) {
    const id = geo === 'state' ? '31' : '31' + r.county;
    names.set(id, r.NAME);
    idx.set(`${id}|${r.YEAR}|${r.POPGROUP}|${r.HISP}`, Number(r.POP));
  }
  const rows = [];
  for (const [id, name] of names) {
    for (const year of [2020, 2021, 2022, 2023, 2024, 2025]) {
      const total = idx.get(`${id}|${year}|001|0`);
      for (const [grp, label, pg, hisp] of SPEC) {
        const n = idx.get(`${id}|${year}|${pg}|${hisp}`);
        if (n === undefined) continue;
        const base = { domain: 'demographics', geography_id: id, geography_level: geo, geography_name: geo === 'state' ? 'Nebraska' : name, race_group: grp, raceth_label: label, year, moe: null, suppressed: false, source: 'PEP-V2025' };
        rows.push({ indicator_id: 'pep_v2025_population', ...base, value: n, unit: 'count' });
        if (grp !== 'all' && total > 0) rows.push({ indicator_id: 'pep_v2025_population_share', ...base, value: r2((100 * n) / total), unit: 'percent', numerator: n, denominator: total });
      }
    }
  }
  fs.writeFileSync(path.join(ROWS_DIR, `PEP_${geo}_all.json`), JSON.stringify(rows));
  console.log(`PEP ${geo}: ${rows.length} rows, ${names.size} geographies`);
}
