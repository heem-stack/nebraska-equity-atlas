#!/usr/bin/env node
/**
 * topic-race-counts / acs-counts.mjs
 * Verifies every served ACS 5-year population-by-race COUNT (acs5_b01001_population, all levels, all vintages) against the Census API through TWO code paths:
 *   (1) the series' own declared table: B01001<letter>_001 (race iteration totals; White = non-Hispanic H, Hispanic = I)
 *   (2) independent tables: B02001 (race alone), B03002 (Hispanic origin by race), B03003 (Hispanic total)
 * It also checks the MOE and flags where the two source tables disagree (they must not).
 *   node scripts/audits/race-counts/acs-counts.mjs [--levels=state,county,place,zcta,tract] [--years=2009,...]
 */
import './lib/boot.mjs';
import { pullGroup, clearMem } from '../census-verify/lib/api.mjs';
import { stats } from '../census-verify/lib/census-client.mjs';
import { Ledger, servedRows, servedYears, near, placeResolver } from './lib/engine.mjs';

const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const LEVELS = arg('levels', 'state,county,place,zcta,tract').split(',');
const ONLY_YEARS = arg('years', '') ? arg('years', '').split(',') : null;
const SURVEY = arg('survey', 'acs5');
const ID = SURVEY === 'acs1' ? 'acs1_b01001_population' : 'acs5_b01001_population';
const LETTER = { black: 'B', aian: 'C', asian: 'D', nhpi: 'E', other: 'F', multiracial: 'G', white: 'H', hispanic: 'I' };
// independent path: table + line (E and M)
const IND = {
  all: ['B02001', 1], black: ['B02001', 3], aian: ['B02001', 4], asian: ['B02001', 5], nhpi: ['B02001', 6], other: ['B02001', 7], multiracial: ['B02001', 8],
  white: ['B03002', 3], hispanic: ['B03002', 12],
};
const led = new Ledger(SURVEY === 'acs1' ? 'acs1-counts' : 'acs-counts');
const get = (res, gid, line) => (res && res.status === 'ok' && res.rows.get(gid) ? res.rows.get(gid).vars[line] ?? null : null);

for (const level of LEVELS) {
  for (const year of servedYears(level)) {
    if (ONLY_YEARS && !ONLY_YEARS.includes(year)) continue;
    // does this level/year carry the series at all?
    const rows = [];
    for await (const r of servedRows(level, year, new Set([ID]))) rows.push(r);
    if (!rows.length) continue;
    const Y = Number(year);
    const pulls = {};
    for (const t of ['B02001', 'B03002', 'B01001', 'B01001B', 'B01001C', 'B01001D', 'B01001E', 'B01001F', 'B01001G', 'B01001H', 'B01001I']) pulls[t] = await pullGroup(Y, SURVEY, t, level);
    const resolve = level === 'place' ? placeResolver(pulls.B01001) : null;
    for (const r of rows) {
      const ogid = r.gid; if (resolve) r.gid = resolve(ogid) ?? ogid;
      const key = `${ID}|${level}|${year}`;
      const letter = LETTER[r.race];
      const decl = r.race === 'all' ? get(pulls.B01001, r.gid, 1) : letter ? get(pulls['B01001' + letter], r.gid, 1) : null;
      const ind = IND[r.race] ? get(pulls[IND[r.race][0]], r.gid, IND[r.race][1]) : null;
      const base = { screen: 'results/analyze demographics (acs5_b01001_population)', geography_level: level, geography_id: ogid, race: r.race, year: Y, displayed: r.value, displayed_moe: r.moe };
      if (r.s > 0 || r.value === null) {
        // suppressed: acceptable only when the API has no usable number
        const apiHas = (decl && decl.E !== null && decl.E !== undefined) || (ind && ind.E !== null && ind.E !== undefined);
        if (apiHas) { led.count(key, 'dropped_valid'); led.row({ ...base, authoritative: decl?.E ?? ind?.E, cause: `suppressed in site (${r.why}) but the API publishes a value`, severity: 'medium', status: 'open' }); }
        else led.count(key, 'suppressed_ok');
        continue;
      }
      if (!decl && !ind) { led.count(key, 'api_unpublished'); led.row({ ...base, authoritative: null, cause: 'API returns no cell for this geography/vintage (served value has no source)', severity: 'high', status: 'open' }); continue; }
      const a = decl?.E ?? ind?.E;
      const diffDecl = decl && decl.E !== null && decl.E !== undefined ? r.value - decl.E : null;
      const diffInd = ind && ind.E !== null && ind.E !== undefined ? r.value - ind.E : null;
      let status = 'match';
      if ((diffDecl !== null && Math.abs(diffDecl) > 0.5) || (diffInd !== null && Math.abs(diffInd) > 0.5)) status = 'mismatch';
      // MOE agreement
      const apiM = decl?.M ?? ind?.M;
      if (status === 'match' && r.moe !== null && apiM !== null && apiM !== undefined && !near(r.moe, apiM, 0.5)) status = 'moe_mismatch';
      // the two source tables must agree with each other
      const tablesAgree = diffDecl === null || diffInd === null || (decl.E === ind.E);
      led.count(key, status); if (!tablesAgree) led.count(key, 'source_tables_disagree');
      if (status !== 'match' || !tablesAgree) {
        led.row({ ...base, authoritative: a, authoritative_declared_table: decl?.E ?? null, authoritative_independent_table: ind?.E ?? null, authoritative_moe: apiM ?? null, difference: diffDecl ?? diffInd,
          cause: status === 'mismatch' ? 'served count differs from the API' : status === 'moe_mismatch' ? 'count matches, MOE differs' : 'B01001 iteration total differs from B02001/B03002 for the same group', severity: status === 'mismatch' ? 'high' : 'low', status: 'open' });
      }
    }
    console.log('done', level, year, rows.length, JSON.stringify(stats));
    clearMem();
  }
}
led.close();
console.log('ACS COUNTS COMPLETE', JSON.stringify(stats));
