#!/usr/bin/env node
// Writes __tests__/fixtures/race-counts-exact.json: key-free exact/authoritative Census values for a fixed set of geographies, used by __tests__/race-counts.test.ts.
// Decennial PL 94-171 (exact counts) + ACS 5-year 2024 B02001/B03002/B01001x totals (estimate + MOE) + PEP charv 2025. Re-run: node scripts/audits/race-counts/build-fixture.mjs
import './lib/boot.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { pullGroup } from '../census-verify/lib/api.mjs';
import { OUT, BRIDGE_FIPS } from './lib/engine.mjs';
const dec = JSON.parse(fs.readFileSync(path.join(OUT, 'dec-store.json'), 'utf8'));
const GEOS = {
  state: ['31'], county: ['31055', '31109', '31153', '31091', '31173'],
  place: ['City:Omaha', 'City:Lincoln', 'City:Wilber', 'City:Central City', 'City:Abie'],
  tract: ['31047968400', '31047968500'], zcta: ['68102', '68104', '68001', '68376'],
};
const LET = { black: 'B', aian: 'C', asian: 'D', nhpi: 'E', other: 'F', multiracial: 'G', white: 'H', hispanic: 'I' };
const fx = { generated: new Date().toISOString().slice(0, 10), note: 'Authoritative Census values (no key). decennial = exact counts; acs2024 = ACS 2020-2024 5-year B01001 iteration totals {e,m}; B02001/B03002 independent tables.', decennial: {}, acs2024: {} };
for (const [level, ids] of Object.entries(GEOS)) {
  for (const gid of ids) {
    const apiGid = level === 'place' ? BRIDGE_FIPS.get(gid) : gid;
    for (const y of [2010, 2020]) { const r = dec[`${level}_${y}`]?.[apiGid]; if (r) (fx.decennial[`${level}|${gid}`] ??= {})[y] = { P1: r.P1, P2: r.P2 }; }
  }
  const P = {}; for (const t of ['B02001', 'B03002', 'B01001', ...Object.values(LET).map((l) => 'B01001' + l)]) P[t] = await pullGroup(2024, 'acs5', t, level);
  const cell = (t, g, n) => { const v = P[t]?.rows?.get(g)?.vars?.[n]; return v ? { e: v.E, m: v.M } : null; };
  for (const gid of ids) {
    const g = level === 'place' ? BRIDGE_FIPS.get(gid) : gid; const o = { all: cell('B01001', g, 1), B02001: {}, B03002_nh: {} };
    for (const [r, l] of Object.entries(LET)) o[r] = cell('B01001' + l, g, 1);
    for (const [r, n] of Object.entries({ white: 2, black: 3, aian: 4, asian: 5, nhpi: 6, other: 7, multiracial: 8 })) o.B02001[r] = cell('B02001', g, n)?.e ?? null;
    for (const [r, n] of Object.entries({ white: 3, black: 4, hispanic: 12 })) o.B03002_nh[r] = cell('B03002', g, n)?.e ?? null;
    (fx.acs2024[`${level}|${gid}`] = o);
  }
}
fs.writeFileSync('__tests__/fixtures/race-counts-exact.json', JSON.stringify(fx, null, 1) + '\n');
console.log('fixture written', Object.keys(fx.decennial).length, Object.keys(fx.acs2024).length);
