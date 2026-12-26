'use strict';
/** County Business Patterns (/<yr>/cbp) and Nonemployer Statistics (/<yr>/nonemp): state + all 93 counties, all served years. Total all NAICS. */
const L = require('./census_nonacs_lib.cjs');

async function pull(http, ds, y, lvl) {
  const naics = ds === 'cbp' ? (y >= 2017 ? 'NAICS2017' : 'NAICS2012') : (y <= 2016 ? 'NAICS2012' : y <= 2021 ? 'NAICS2017' : 'NAICS2022');
  const get = ds === 'cbp' ? 'NAME,ESTAB,EMP,PAYANN' : 'NAME,NESTAB,NRCPTOT';
  const p = { get, for: lvl === 'state' ? 'state:31' : 'county:*', [naics]: '00' }; if (lvl === 'county') p.in = 'state:31';
  try { return L.objs(await L.cget(http, `${L.BASE}/${y}/${ds}`, p)); } catch (e) { if (/HTTP 40[0-4]/.test(e.message)) return { err: e.message }; throw e; }
}

async function run({ ledger, served, http, log }) {
  const DEFS = {
    cbp: [['cbp_establishments', 'ESTAB', 'count', 1], ['cbp_employment', 'EMP', 'count', 1], ['cbp_annual_payroll', 'PAYANN', 'usd', 1000]],
    nonemp: [['nonemployer_establishments', 'NESTAB', 'count', 1], ['nonemployer_receipts', 'NRCPTOT', 'usd', 1000]],
  };
  const src = {}; // ind -> level -> id -> Map
  const unavailable = [];
  for (const ds of ['cbp', 'nonemp']) {
    for (let y = 2015; y <= 2025; y++) {
      for (const lvl of ['state', 'county']) {
        const rows = await pull(http, ds, y, lvl);
        if (rows.err) { unavailable.push(`${ds} ${y} ${lvl}: ${rows.err.slice(0, 80)}`); continue; }
        for (const r of rows) {
          const id = lvl === 'state' ? '31' : '31' + r.county;
          for (const [ind, v, unit, mult] of DEFS[ds]) {
            const n = L.num(r[v]);
            (((src[ind] ||= {})[lvl] ||= {})[id] ||= new Map()).set(`all|${y}`, n === null ? null : n * mult);
          }
        }
      }
    }
    log('cbp family done', ds);
  }
  log('API unavailable combos:', unavailable.join(' ; ') || 'none');
  let cells = 0;
  for (const ds of ['cbp', 'nonemp']) for (const [ind, , unit] of DEFS[ds]) {
    const fam = ds === 'cbp' ? 'CBP' : 'Nonemployer';
    const ids = { state: ['31'], county: Array.from({ length: 93 }, (_, i) => `31${String(i * 2 + 1).padStart(3, '0')}`) };
    for (const lvl of ['state', 'county']) for (const id of ids[lvl]) {
      const rows = L.rowsOf(served, lvl, id, ind) || [];
      const srcMap = (src[ind] && src[ind][lvl] && src[ind][lvl][id]) || new Map();
      const r = L.compareCells({ ledger, family: fam, indicatorId: ind, level: lvl, geoId: id, source: ds === 'cbp' ? 'Census CBP' : 'Census Nonemployer Statistics', rows, srcMap, unit,
        pipeline_step: 'scripts/data-pull/economics/cbp_nonemployer_business.py', proposed_fix: 'payroll/receipts are published in $1,000: multiply once' });
      cells += r.compared;
    }
  }
  L.flushNotes(ledger, log);
  log(`cbp/nonemp: ${cells} cells compared`);
}
module.exports = { run };
