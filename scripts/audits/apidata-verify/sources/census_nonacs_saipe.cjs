'use strict';
/** SAIPE (timeseries/poverty/saipe): state + ALL 93 counties, every served year 2015-2024, 4 indicators. */
const L = require('./census_nonacs_lib.cjs');

const URL = `${L.BASE}/timeseries/poverty/saipe`;
const VARS = 'NAME,SAEPOVALL_PT,SAEPOVRTALL_PT,SAEPOVRT0_17_PT,SAEMHI_PT,SAEPOVALL_LB90,SAEPOVALL_UB90';
const MAP = {
  saipe_poverty_rate: ['SAEPOVRTALL_PT', 'percent', (v) => L.r2(v)],
  saipe_child_poverty_rate: ['SAEPOVRT0_17_PT', 'percent', (v) => L.r2(v)],
  saipe_median_household_income: ['SAEMHI_PT', 'usd', (v) => Math.round(v)],
  saipe_poverty_count: ['SAEPOVALL_PT', 'count', (v) => v],
};

async function run({ ledger, served, http, log }) {
  const geos = { state: { '31': {} }, county: {} };
  for (let y = 2015; y <= 2024; y++) {
    for (const [lvl, forq, inq] of [['state', 'state:31'], ['county', 'county:*', 'state:31']]) {
      const p = { get: VARS, for: forq, time: String(y) }; if (inq) p.in = inq;
      const rows = L.objs(await L.cget(http, URL, p));
      for (const r of rows) {
        const id = lvl === 'state' ? '31' : '31' + r.county;
        const g = (geos[lvl][id] ||= {});
        for (const [ind, [v, , f]] of Object.entries(MAP)) {
          const n = L.num(r[v]);
          (g[ind] ||= new Map()).set(`all|${y}`, n === null ? null : f(n));
        }
      }
    }
    log('saipe year', y);
  }
  let cells = 0, geosN = 0;
  for (const lvl of ['state', 'county']) {
    for (const [id, inds] of Object.entries(geos[lvl])) {
      if (!served.hasShard(lvl, id)) { log('no shard', lvl, id); continue; }
      geosN++;
      for (const [ind, [, unit]] of Object.entries(MAP)) {
        const rows = L.rowsOf(served, lvl, id, ind) || [];
        const srcMap = inds[ind] || new Map();
        const r = L.compareCells({ ledger, family: 'SAIPE', indicatorId: ind, level: lvl, geoId: id, source: 'SAIPE timeseries/poverty/saipe', rows, srcMap, unit,
          pipeline_step: 'scripts/data-pull/economics/saipe_poverty_income.py', proposed_fix: 'compare against SAIPE PT value for the same time= year' });
        cells += r.compared;
      }
    }
  }
  L.flushNotes(ledger, log);
  log(`saipe: ${geosN} geographies, ${cells} cells compared`);
}
module.exports = { run };
