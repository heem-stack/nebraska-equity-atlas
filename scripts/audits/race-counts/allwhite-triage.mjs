#!/usr/bin/env node
/**
 * topic-race-counts / allwhite-triage.mjs - the 8 served files where race 'all' == race 'white' in many cells.
 * For EVERY cell with both rows: recompute 'all' (all-race table) and 'white' (White alone NOT Hispanic iteration H) from the Census API with the pipeline's declared recipe,
 * and say whether served all/white equal the API, whether the API itself has all == white, and stratify by the place's White-NH share (small White-only places vs diverse places).
 */
import './lib/boot.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { pullGroup } from '../census-verify/lib/api.mjs';
import { OUT, BRIDGE_FIPS, placeResolver } from './lib/engine.mjs';
const J = (f) => JSON.parse(fs.readFileSync('public/data/' + f, 'utf8').replace(/^\uFEFF/, ''));
const E = (res, gid, n) => res?.rows?.get(gid)?.vars?.[n]?.E ?? null;
const R = {
  nea_births_acs_women_with_birth_count: (T, g) => E(T, g, 2),
  nea_births_acs_gfr_per1000: (T, g) => (E(T, g, 1) > 0 ? (1000 * E(T, g, 2)) / E(T, g, 1) : null),
  nea_births_acs_pct_births_unmarried: (T, g, tab) => (E(T, g, 2) > 0 ? (100 * E(T, g, tab === 'all' ? 7 : 4)) / E(T, g, 2) : null), // the all-race B13002 has age lines under each marital line (unmarried = line 7); the race iterations do not (line 4)
  acs_median_earnings_all_workers: (T, g) => E(T, g, 1), acs_median_earnings_ftyr_male: (T, g) => E(T, g, 3), acs_median_earnings_ftyr_female: (T, g) => E(T, g, 6),
  acs_earnings_ratio_female_to_male_ftyr: (T, g) => (E(T, g, 3) > 0 && E(T, g, 6) !== null ? E(T, g, 6) / E(T, g, 3) : null),
  acs_median_household_income_v2: (T, g) => E(T, g, 1), acs_median_family_income_v2: (T, g) => E(T, g, 1), acs_per_capita_income_v2: (T, g) => E(T, g, 1),
};
const TAB = { nea_births_acs_women_with_birth_count: 'B13002', nea_births_acs_gfr_per1000: 'B13002', nea_births_acs_pct_births_unmarried: 'B13002', acs_median_earnings_all_workers: 'B20017', acs_median_earnings_ftyr_male: 'B20017', acs_median_earnings_ftyr_female: 'B20017', acs_earnings_ratio_female_to_male_ftyr: 'B20017', acs_median_household_income_v2: 'B19013', acs_median_family_income_v2: 'B19113', acs_per_capita_income_v2: 'B19301' };
const tol = (id) => (/count|earnings_(all|ftyr)|income/.test(id) ? 0.5 : 0.011);
const FILES = [...[2010, 2011, 2012, 2013, 2014, 2015].map((y) => [`geo_indicators_vital_births_acs5_place_${y}.json`, 'place']), ['geo_indicators_economics_acs5_earnings_place_2009.json', 'place'], ['geo_indicators_economics_acs5_zcta_retired_2015_2020.json', 'zcta']];
const bin = (s) => (s < 0.5 ? '<50% White NH' : s < 0.8 ? '50-80%' : s < 0.95 ? '80-95%' : '>=95%');
const res = [];
for (const [file, level] of FILES) {
  const rows = J(file); const cells = new Map();
  for (const r of rows) { if (typeof r.value !== 'number' || r.suppressed === true) continue; const k = [r.indicator_id, r.geography_id, r.year].join('|'); const o = cells.get(k) ?? cells.set(k, {}).get(k); o[r.race_group] = r.value; }
  const pulls = new Map(); const get = async (year, tab) => { const k = year + tab; if (!pulls.has(k)) pulls.set(k, await pullGroup(year, 'acs5', tab, level)); return pulls.get(k); };
  const S = { file, cells_with_both: 0, served_all_eq_white: 0, api_all_eq_white: 0, served_all_matches_api: 0, served_white_matches_api: 0, mismatch_all: 0, mismatch_white: 0, copied_suspect: 0, by_stratum: {}, examples: [] };
  for (const [k, o] of cells) {
    if (o.all === undefined || o.white === undefined) continue; const [id, gid, yr] = k.split('|'); if (!R[id]) { S.other_ids = (S.other_ids || 0) + 1; continue; }
    const Y = Number(yr); const TA = await get(Y, TAB[id]), TH = await get(Y, TAB[id] + 'H'); const TB = await get(Y, 'B03002');
    const ag = level === 'place' ? placeResolver(TA)(gid) ?? gid : gid;
    const aAll = R[id](TA, ag, 'all'), aWh = R[id](TH, ag, 'iter'); if (aAll === null || aWh === null) { S.api_missing = (S.api_missing || 0) + 1; continue; }
    S.cells_with_both++; const t = tol(id); const eqS = Math.abs(o.all - o.white) <= t, eqA = Math.abs(aAll - aWh) <= t;
    if (eqS) S.served_all_eq_white++; if (eqA) S.api_all_eq_white++;
    const mA = Math.abs(o.all - aAll) <= t, mW = Math.abs(o.white - aWh) <= t; if (mA) S.served_all_matches_api++; else S.mismatch_all++; if (mW) S.served_white_matches_api++; else S.mismatch_white++;
    if (!mA || !mW) { S.copied_suspect++; if (S.examples.length < 4) S.examples.push({ k, served: o, api: { all: aAll, white: aWh } }); }
    const tot = E(TB, ag, 1), wh = E(TB, ag, 3); const st = tot > 0 ? bin(wh / tot) : 'n/a'; const b = (S.by_stratum[st] ??= { cells: 0, served_all_eq_white: 0, api_all_eq_white: 0, mismatches: 0 }); b.cells++; if (eqS) b.served_all_eq_white++; if (eqA) b.api_all_eq_white++; if (!mA || !mW) b.mismatches++;
  }
  res.push(S); console.error('done', file, S.cells_with_both);
}
fs.writeFileSync(path.join(OUT, 'allwhite-triage.json'), JSON.stringify(res, null, 1));
for (const s of res) console.log(JSON.stringify({ file: s.file.replace('geo_indicators_', ''), both: s.cells_with_both, served_eq: s.served_all_eq_white, api_eq: s.api_all_eq_white, all_ok: s.served_all_matches_api, white_ok: s.served_white_matches_api, mism_all: s.mismatch_all, mism_white: s.mismatch_white, strata: s.by_stratum, ex: s.examples.slice(0, 2), skipped: [s.api_missing, s.other_ids] }));
