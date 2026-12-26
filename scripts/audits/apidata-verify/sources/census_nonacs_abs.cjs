'use strict';
/**
 * Annual Business Survey: abscs (employer firms) + absnesd (nonemployer by demographics).
 * State: vintages 2018-2024. County: vintages 2022-2024 (ALL counties, one request per vintage).
 * Independent rule: a cell is PUBLISHED only when its _F flag is empty; a flagged cell (S, D, X, N, size-class letters)
 * carries a placeholder 0 in the value column and must not be served as a number.
 */
const L = require('./census_nonacs_lib.cjs');
const MAP = { all: ['00', '001'], white: ['30', '001'], black: ['40', '001'], aian: ['50', '001'], asian: ['60', '001'], nhpi: ['70', '001'], hispanic: ['00', '020'] };

async function pull(http, ds, v, lvl) {
  const naics = v < 2022 ? 'NAICS2017' : 'NAICS2022';
  const vars = ds === 'abscs' ? 'FIRMPDEMP,FIRMPDEMP_F,EMP,EMP_F,PAYANN,PAYANN_F,RCPPDEMP,RCPPDEMP_F' : 'FIRMNOPD,FIRMNOPD_F,RCPNOPD,RCPNOPD_F';
  const p = { get: `NAME,YEAR,RACE_GROUP,ETH_GROUP,SEX,VET_GROUP,${vars},${naics}`, for: lvl === 'state' ? 'state:31' : 'county:*', [naics]: '00' };
  if (lvl === 'county') p.in = 'state:31';
  try { return L.objs(await L.cget(http, `${L.BASE}/${v}/${ds}`, p)).filter((r) => r.SEX === '001' && r.VET_GROUP === '001'); } catch (e) { if (/HTTP 40/.test(e.message)) return null; throw e; }
}
const flagged = (r, f) => { const x = r[f]; return x !== null && x !== undefined && x !== ''; };

async function run({ ledger, served, http, log }) {
  const src = {}; // ind -> level -> id -> Map(race|year -> value)
  const flagTally = {};
  const rawZeroByIndLevel = {};
  const put = (ind, lvl, id, race, year, v) => (((src[ind] ||= {})[lvl] ||= {})[id] ||= new Map()).set(`${race}|${year}`, v);
  for (let v = 2018; v <= 2024; v++) for (const lvl of ['state', 'county']) {
    if (lvl === 'county' && v < 2022) continue;
    for (const ds of ['abscs', 'absnesd']) {
      const rows = await pull(http, ds, v, lvl);
      if (!rows) { log('ABS unavailable', ds, v, lvl); continue; }
      const by = new Map();
      for (const r of rows) by.set(`${lvl === 'state' ? '31' : '31' + r.county}|${r.RACE_GROUP}|${r.ETH_GROUP}`, r);
      const ids = [...new Set([...by.keys()].map((k) => k.split('|')[0]))];
      for (const id of ids) {
        const tot = by.get(`${id}|00|001`);
        for (const [race, [rg, eg]] of Object.entries(MAP)) {
          const r = by.get(`${id}|${rg}|${eg}`);
          if (!r) continue;
          const yr = Number(r.YEAR);
          const clean = (val, f) => { if (flagged(r, f)) { flagTally[`${ds}.${f}=${r[f]}`] = (flagTally[`${ds}.${f}=${r[f]}`] || 0) + 1; return null; } return L.num(val); };
          if (ds === 'abscs') {
            const n = clean(r.FIRMPDEMP, 'FIRMPDEMP_F'); const t = tot && !flagged(tot, 'FIRMPDEMP_F') ? L.num(tot.FIRMPDEMP) : null;
            put('abs_employer_firms', lvl, id, race, yr, n);
            put('abs_employer_firm_employment', lvl, id, race, yr, clean(r.EMP, 'EMP_F'));
            const pay = clean(r.PAYANN, 'PAYANN_F'); put('abs_employer_firm_payroll', lvl, id, race, yr, pay === null ? null : pay * 1000);
            const rc = v < 2022 ? null : clean(r.RCPPDEMP, 'RCPPDEMP_F'); put('abs_employer_firm_receipts', lvl, id, race, yr, rc === null ? null : rc * 1000);
            put('abs_employer_firm_share', lvl, id, race, yr, n === null || !t ? null : L.r2(100 * n / t));
          } else {
            const n = clean(r.FIRMNOPD, 'FIRMNOPD_F'); const t = tot && !flagged(tot, 'FIRMNOPD_F') ? L.num(tot.FIRMNOPD) : null;
            put('abs_nonemployer_firms', lvl, id, race, yr, n);
            const rc = clean(r.RCPNOPD, 'RCPNOPD_F'); put('abs_nonemployer_receipts', lvl, id, race, yr, rc === null ? null : rc * 1000);
            put('abs_nonemployer_firm_share', lvl, id, race, yr, n === null || !t ? null : L.r2(100 * n / t));
          }
        }
      }
    }
    log('abs vintage', v, lvl);
  }
  log('ABS flag tally (flagged cells treated as unpublished):', JSON.stringify(flagTally));
  const INDS = { abs_employer_firms: 'count', abs_employer_firm_employment: 'count', abs_employer_firm_payroll: 'usd', abs_employer_firm_receipts: 'usd', abs_employer_firm_share: 'percent',
    abs_nonemployer_firms: 'count', abs_nonemployer_receipts: 'usd', abs_nonemployer_firm_share: 'percent' };
  const override = (k, sv, srcv) => (srcv === null && sv !== null && Number(sv) === 0
    ? { root_cause: 'suppression_sentinel_leakage', severity: 'critical' } : null);
  let cells = 0;
  const geoList = { state: ['31'], county: Array.from({ length: 93 }, (_, i) => `31${String(i * 2 + 1).padStart(3, '0')}`) };
  for (const [ind, unit] of Object.entries(INDS)) for (const lvl of ['state', 'county']) for (const id of geoList[lvl]) {
    const rows = L.rowsOf(served, lvl, id, ind) || [];
    const srcMap = (src[ind] && src[ind][lvl] && src[ind][lvl][id]) || new Map();
    if (!rows.length && !srcMap.size) continue;
    const r = L.compareCells({ ledger, family: 'ABS', indicatorId: ind, level: lvl, geoId: id, source: 'Census ABS abscs/absnesd', rows, srcMap, unit, rootOverride: override,
      pipeline_step: 'scripts/data-pull/economics/abs_business_ownership.py (value column read without the *_F flag column)',
      proposed_fix: 'read FIRMPDEMP_F/EMP_F/PAYANN_F/RCPPDEMP_F/FIRMNOPD_F/RCPNOPD_F; any non-empty flag => value None + suppressed (not only county 2022/2023 zeros)' });
    cells += r.compared;
  }
  L.flushNotes(ledger, log);
  log(`abs: ${cells} cells compared`);
}
module.exports = { run };
