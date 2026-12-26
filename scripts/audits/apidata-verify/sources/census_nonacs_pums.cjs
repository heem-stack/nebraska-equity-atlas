'use strict';
/**
 * State-by-race rows computed from ACS 5-year PUMS microdata (health_pums_state_race): recomputed independently from
 * api.census.gov/data/<yr>/acs/acs5/pums for 3 indicators x years 2019/2022/2024 (post-2018 variable names).
 */
const L = require('./census_nonacs_lib.cjs');
const VARS = 'PWGTP,WGTP,RAC1P,HISP,HINS3,HINS4,HINS6,TYPEHUGQ,MIL,RELSHIPP,VEH';

function raceOf(rac, hisp) {
  const out = [];
  const nh = Number(hisp) === 1; if (!nh) out.push('hispanic');
  if (rac === '1' && nh) out.push('white');
  if (rac === '2') out.push('black'); if (['3', '4', '5'].includes(rac)) out.push('aian'); if (rac === '6') out.push('asian'); if (rac === '7') out.push('nhpi'); if (rac === '8') out.push('other'); if (rac === '9') out.push('multiracial');
  return out;
}

async function run({ ledger, served, http, log }) {
  const YEARS = [2020, 2022, 2024]; const res = {}; const unv = [];
  for (const y of YEARS) {
    let j;
    try { j = await L.cget(http, `${L.BASE}/${y}/acs/acs5/pums`, { get: VARS, for: 'state:31' }); } catch (e) { unv.push(`${y}: ${e.message.slice(0, 80)}`); continue; }
    const h = j[0]; const ix = Object.fromEntries(h.map((c, i) => [c, i]));
    const acc = { medicaid: {}, public: {}, novehicle: {} };
    const add = (m, race, w, flag) => { const a = (m[race] ||= { n: 0, w: 0, wf: 0 }); a.n++; a.w += w; a.wf += flag ? w : 0; };
    for (const r of j.slice(1)) {
      const w = Number(r[ix.PWGTP]), wh = Number(r[ix.WGTP]); const races = raceOf(r[ix.RAC1P], r[ix.HISP]);
      const civ = r[ix.TYPEHUGQ] !== '2' && r[ix.MIL] !== '1';
      if (civ) { for (const rc of races) { add(acc.medicaid, rc, w, r[ix.HINS4] === '1'); add(acc.public, rc, w, r[ix.HINS3] === '1' || r[ix.HINS4] === '1' || r[ix.HINS6] === '1'); } }
      if (r[ix.RELSHIPP] === '20' && r[ix.TYPEHUGQ] === '1') for (const rc of races) add(acc.novehicle, rc, wh, r[ix.VEH] === '0');
    }
    res[y] = acc; log('pums', y, j.length - 1);
  }
  const IND = { acs5_c27007_medicaid_pct: 'medicaid', acs5_b27003_public_coverage_pct: 'public', acs5_b25044_no_vehicle_pct: 'novehicle' };
  let cells = 0; const rowsAll = served.loadServed('state', '31').rows;
  for (const [ind, k] of Object.entries(IND)) {
    const srcMap = new Map();
    for (const y of Object.keys(res)) for (const [race, a] of Object.entries(res[y][k])) srcMap.set(`${race}|${y}`, a.n < 100 ? null : 100 * a.wf / a.w);
    const rows = rowsAll.filter((r) => r.indicator_id === ind && r.race !== 'all' && YEARS.includes(r.year));
    cells += L.compareCells({ ledger, family: 'PUMS state race', indicatorId: ind, level: 'state', geoId: '31', source: 'ACS 5-year PUMS recomputed weights PWGTP-WGTP', rows, srcMap, unit: 'percent', years: new Set(YEARS),
      pipeline_step: 'scripts/data-pull/health_social_infra/pums_state_race.py', proposed_fix: 'n/a' }).compared;
  }
  if (unv.length) ledger.recordUnverified('PUMS state race', { series: 'years not retrievable', reason: unv.join('; '), best_source: 'api.census.gov/data/<yr>/acs/acs5/pums', credential: 'none' });
  ledger.recordUnverified('PUMS state race', { series: '12 of 15 acs5_* PUMS ids and years outside 2020/2022/2024', reason: 'sampled 3 indicators x 3 years (2019 5-year lacks TYPEHUGQ so older variable names would be needed) (full set needs replicate-weight pulls for each of 10 years)', best_source: 'api.census.gov/data/<yr>/acs/acs5/pums', credential: 'none' });
  L.flushNotes(ledger, log);
  log('pums cells', cells);
}
module.exports = { run };
