'use strict';
/** QWI by NAICS sector x race, Nebraska state: sampled years 2015, 2020, 2024, 5 race groups, 20 sectors, all four quarters per year. */
const L = require('./census_nonacs_lib.cjs');
const Q = require('./census_nonacs_qwi.cjs');

async function run({ ledger, served, http, log }) {
  const YEARS = [2015, 2020, 2024]; const RACES = ['all', 'black', 'white', 'hispanic', 'asian'];
  for (const y of YEARS) {
    for (const q of [1, 2, 3, 4]) for (const race of RACES) for (const sec of Object.keys(Q.SECTORS)) await Q.pull(http, 'state', Q.NH[race][0], Q.NH[race][1], y, q, 'Emp,EarnS', sec);
    log('qwi industry year', y);
  }
  const rowsAll = served.loadServed('state', '31').rows;
  let cells = 0;
  for (const [ind, v] of [['qwi_avg_employment_by_industry', 'Emp'], ['qwi_avg_monthly_earnings_by_industry', 'EarnS']]) {
    for (const [sec, name] of Object.entries(Q.SECTORS)) {
      const srcMap = new Map();
      for (const y of YEARS) for (const race of RACES) {
        const e = Q.store.get(`state|31|${Q.NH[race][0]}|${Q.NH[race][1]}|${sec}|${y}`); const f = Q.full(e, v);
        srcMap.set(`${race}|${y}`, f ? Q.mean(f) : null);
      }
      const rows = rowsAll.filter((r) => r.indicator_id === ind && r.meas === name && YEARS.includes(r.year) && RACES.includes(r.race));
      cells += L.compareCells({ ledger, family: 'QWI industry', indicatorId: ind, level: 'state', geoId: '31', source: `QWI rh industry ${sec}`, rows, srcMap, unit: v === 'Emp' ? 'count' : 'usd',
        pipeline_step: 'scripts/data-pull/economics/qwi_industry_race.py', proposed_fix: 'n/a' }).compared;
    }
  }
  L.flushNotes(ledger, log);
  log('qwi industry cells', cells);
}
module.exports = { run };
