#!/usr/bin/env node
/**
 * topic-race-counts / misc-series.mjs
 * The smaller race-count / race-share series that are NOT the main ACS iteration series. For each served cell we compute every plausible API candidate
 * (race alone B02001, non-Hispanic B03002, iteration B01001x; count or percent of total) and record WHICH basis the served value matches.
 * A cell that matches no candidate is a mismatch; a cell that matches a basis other than the one declared in the registry is a basis finding.
 */
import './lib/boot.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { pullGroup } from '../census-verify/lib/api.mjs';
import { stats } from '../census-verify/lib/census-client.mjs';
import { Ledger, servedRows, near, OUT } from './lib/engine.mjs';

const LET = { black: 'B', aian: 'C', asian: 'D', nhpi: 'E', other: 'F', multiracial: 'G', white: 'H', hispanic: 'I' };
const alone = { all: 1, white: 2, black: 3, aian: 4, asian: 5, nhpi: 6, other: 7, multiracial: 8 };           // B02001 lines
const nh = { all: 1, white: 3, black: 4, aian: 5, asian: 6, nhpi: 7, other: 8, multiracial: 9, hispanic: 12 }; // B03002 lines
const led = new Ledger('misc-series');

const cache = new Map();
async function load(year, level) {
  const k = year + level;
  if (cache.has(k)) return cache.get(k);
  const P = {};
  for (const t of ['B02001', 'B03002', 'B01001', ...Object.values(LET).map((l) => 'B01001' + l)]) P[t] = await pullGroup(year, 'acs5', t, level);
  cache.set(k, P); return P;
}
const E = (res, gid, line) => { const v = res?.status === 'ok' ? res.rows.get(gid)?.vars?.[line]?.E : undefined; return v === undefined ? null : v; };
function candidates(P, gid, race) {
  const c = {};
  const tot = E(P.B02001, gid, 1);
  const set = (name, n) => { if (n !== null && n !== undefined) { c[name + '|count'] = n; if (tot > 0) c[name + '|pct'] = (100 * n) / tot; } };
  if (alone[race] !== undefined) set('B02001 race alone', E(P.B02001, gid, alone[race]));
  if (nh[race] !== undefined) set('B03002 non-Hispanic', E(P.B03002, gid, nh[race]));
  if (race === 'hispanic') set('B03002 Hispanic any race', E(P.B03002, gid, 12));
  if (LET[race]) set(`B01001${LET[race]} iteration`, E(P['B01001' + LET[race]], gid, 1));
  if (race === 'white') set('B01001A white alone', null);
  return c;
}
const GROUPS = ['white', 'black', 'aian', 'asian', 'nhpi', 'other', 'multiracial', 'hispanic'];
const SPECS = [
  { id: 'DEM001', years: ['2023'], levels: ['state', 'county'], acsYear: 2023, declared: 'B03002 non-Hispanic|pct', scale: 0.01, pctTol: 0.006 },
  { id: 'population.race_share_2023', years: ['2023'], levels: ['state'], acsYear: 2023, declared: 'B02001 race alone|pct', scale: 1, pctTol: 0.0001 },
  { id: 'black_population', years: ['2022'], levels: ['place'], acsYear: 2022, declared: null, scale: 1 },
  { id: 'population_white', years: ['2022'], levels: ['tract'], acsYear: 2022, declared: null, scale: 1 },
  { id: 'racial_composition', years: ['2022'], levels: ['zcta'], acsYear: 2022, declared: null, scale: 1 },
  { id: 'acs_racial_composition_zcta', years: ['2024'], levels: ['zcta'], acsYear: 2024, declared: null, scale: 1 },
  { id: 'population.nebraska_total_2023', years: ['2023'], levels: ['state'], acsYear: 2023, declared: 'B02001 race alone|count', scale: 1 },
];
const basisTally = {};
for (const sp of SPECS) {
  for (const level of sp.levels) {
    const P = await load(sp.acsYear, level);
    const placeBridge = level === 'place' ? new Map(JSON.parse(fs.readFileSync('public/data/geo_place_bridge.json', 'utf8').replace(/^\uFEFF/, '')).map((p) => [p.city_id, p.place_fips])) : null;
    for (const year of sp.years) for await (const r of servedRows(level, year, new Set([sp.id]))) {
      const key = `${sp.id}|${level}|${year}`;
      const gid = level === 'place' ? (placeBridge.get(r.gid) ?? placeBridge.get(r.gid.replace(/ CDP$/, ''))) : r.gid;
      const base = { screen: sp.id, geography_level: level, geography_id: r.gid, race: r.race, year: Number(year), displayed: r.value };
      if (r.value === null || r.s > 0) { led.count(key, 'suppressed'); continue; }
      const cands = candidates(P, gid, r.race);
      const keys = Object.keys(cands);
      if (!keys.length) { led.count(key, 'no_api_candidate'); led.row({ ...base, authoritative: null, cause: 'no API counterpart resolved for this geography/group', severity: 'medium', status: 'open' }); continue; }
      const v = r.value / sp.scale; // express in the candidate's unit
      const hits = keys.filter((k) => near(v, cands[k], k.endsWith('|pct') ? (sp.pctTol ?? 0.0101) : 0.5));
      if (!hits.length) {
        led.count(key, 'mismatch');
        led.row({ ...base, authoritative: cands[keys[0]], difference: v - cands[keys[0]], candidates: cands, cause: 'served value matches no API candidate (alone, non-Hispanic, iteration; count or percent)', severity: 'high', status: 'open' });
      } else {
        led.count(key, 'match');
        const b = hits.map((h) => h.split(' ').slice(0, 2).join(' ')).join('/');
        basisTally[`${key}|${r.race}`] = basisTally[`${key}|${r.race}`] || {}; basisTally[`${key}|${r.race}`][hits[0]] = (basisTally[`${key}|${r.race}`][hits[0]] || 0) + 1;
        if (sp.declared && !hits.includes(sp.declared)) { led.count(key, 'basis_differs_from_declared'); led.row({ ...base, authoritative: cands[sp.declared], difference: v - cands[sp.declared], cause: `matches ${hits.join(', ')} but is declared as ${sp.declared}`, severity: 'medium', status: 'open' }); }
      }
    }
    console.log('done', sp.id, level, JSON.stringify(stats));
  }
}
fs.writeFileSync(path.join(OUT, 'misc-basis-tally.json'), JSON.stringify(basisTally, null, 1));
led.close();
console.log('MISC COMPLETE');
