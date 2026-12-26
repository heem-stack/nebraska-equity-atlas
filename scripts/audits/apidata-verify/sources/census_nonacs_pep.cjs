'use strict';
/** Population Estimates (2025/pep/charv): pep_v2025_population + share (state + all counties), legacy demographics.pep_* (state), 65+/under-18 shares by race. */
const L = require('./census_nonacs_lib.cjs');
const URL = `${L.BASE}/2025/pep/charv`;
const SPEC = { all: ['001', '0'], white: ['002', '1'], black: ['004', '0'], aian: ['006', '0'], asian: ['012', '0'], nhpi: ['050', '0'], multiracial: ['102', '0'], hispanic: ['001', '2'] };

async function pull(http, lvl, pg, hisp, age) {
  const p = { get: 'NAME,POP,YEAR,MONTH,POPGROUP,HISP,SEX,AGE', for: lvl === 'state' ? 'state:31' : 'county:*', MONTH: '7', SEX: '0', AGE: age, POPGROUP: pg, HISP: hisp }; if (lvl === 'county') p.in = 'state:31';
  return L.objs(await L.cget(http, URL, p));
}

async function run({ ledger, served, http, log }) {
  const pop = { state: new Map(), county: new Map() }; // id -> Map(race|year -> n)
  for (const lvl of ['state', 'county']) for (const [race, [pg, h]] of Object.entries(SPEC)) {
    for (const r of await pull(http, lvl, pg, h, '0000')) {
      const id = lvl === 'state' ? '31' : '31' + r.county; const m = pop[lvl].get(id) || new Map(); m.set(`${race}|${r.YEAR}`, L.num(r.POP)); pop[lvl].set(id, m);
    }
  }
  log('pep pulled', pop.state.size, pop.county.size);
  const blNH = new Map(); for (const r of await pull(http, 'state', '004', '1', '0000')) blNH.set(`black|${r.YEAR}`, L.num(r.POP));
  let cells = 0;
  const years = [2020, 2021, 2022, 2023, 2024, 2025];
  for (const lvl of ['state', 'county']) for (const [id, m] of pop[lvl]) {
    const cnt = new Map(), share = new Map();
    for (const y of years) { const tot = m.get(`all|${y}`); for (const race of Object.keys(SPEC)) { const n = m.get(`${race}|${y}`); if (n === undefined || n === null) continue; cnt.set(`${race}|${y}`, n); if (race !== 'all' && tot > 0) share.set(`${race}|${y}`, L.r2(100 * n / tot)); } }
    cells += L.compareCells({ ledger, family: 'PEP v2025', indicatorId: 'pep_v2025_population', level: lvl, geoId: id, source: '2025/pep/charv', rows: L.rowsOf(served, lvl, id, 'pep_v2025_population') || [], srcMap: cnt, unit: 'count', pipeline_step: 'scripts/data-pull/demographics/pep_charv.mjs', proposed_fix: 'n/a' }).compared;
    cells += L.compareCells({ ledger, family: 'PEP v2025', indicatorId: 'pep_v2025_population_share', level: lvl, geoId: id, source: '2025/pep/charv', rows: L.rowsOf(served, lvl, id, 'pep_v2025_population_share') || [], srcMap: share, unit: 'percent', pipeline_step: 'scripts/data-pull/demographics/pep_charv.mjs', proposed_fix: 'n/a' }).compared;
    if (lvl === 'state') {
      const sh4 = new Map(); for (const [k, v] of share) sh4.set(k, Math.round(1e4 * 100 * (cnt.get(k) / m.get(`all|${k.split('|')[1]}`))) / 1e4);
      const cn = new Map([...cnt].filter(([k]) => !k.startsWith('all|')));
      cells += L.compareCells({ ledger, family: 'PEP legacy', indicatorId: 'demographics.pep_population_total', level: lvl, geoId: id, source: '2025/pep/charv', rows: L.rowsOf(served, lvl, id, 'demographics.pep_population_total') || [], srcMap: cn, unit: 'count', cands: (k) => ({ hispanic_excluded: blNH.get(k) }), pipeline_step: 'legacy fold geo_indicators_fold_demographics.json', proposed_fix: 'n/a' }).compared;
      cells += L.compareCells({ ledger, family: 'PEP legacy', indicatorId: 'demographics.pep_population_share', level: lvl, geoId: id, source: '2025/pep/charv', rows: L.rowsOf(served, lvl, id, 'demographics.pep_population_share') || [], srcMap: sh4, unit: 'percent', cands: (k) => (blNH.has(k) ? { hispanic_excluded: Math.round(1e4 * 100 * blNH.get(k) / m.get(`all|${k.split('|')[1]}`)) / 1e4 } : {}), pipeline_step: 'legacy fold geo_indicators_fold_demographics.json', proposed_fix: 'n/a' }).compared;
    }
  }
  // 65+ and under-18 shares by race (state, 2025), from single years of age (0001 = age 0, 0100 = 1 ... 8400 = 84, 8599 = 85+).
  const code = (a) => (a === 0 ? '0001' : String(a).padStart(2, '0') + '00');
  const ages = async (pg, h) => { const rows = await pull(http, 'state', pg, h, 'XX').catch(() => null); return rows; };
  const getAges = async (pg, h) => {
    const p = { get: 'POP,YEAR,AGE', for: 'state:31', MONTH: '7', SEX: '0', POPGROUP: pg, HISP: h, YEAR: '2025' };
    return Object.fromEntries(L.objs(await L.cget(http, URL, p)).map((r) => [r.AGE, Number(r.POP)]));
  };
  const wa = await getAges('002', '0'), wh = await getAges('002', '2'), bl = await getAges('004', '0'), hi = await getAges('001', '2');
  const whNH = {}; for (const k of Object.keys(wa)) whNH[k] = wa[k] - (wh[k] || 0);
  const share = (m, from, to) => { let s = 0; for (let a = from; a <= to; a++) s += a >= 85 ? 0 : m[code(a)]; if (to >= 85) s += m['8599']; return 100 * s / m['0000']; };
  const groups = { white: whNH, black: bl, hispanic: hi };
  for (const [ind, from, to, altTo] of [['demographics.pep_pct_65plus_by_race', 65, 99, null], ['demographics.pep_pct_under18_by_race', 0, 17, 14]]) {
    const srcMap = new Map(); const alt = new Map();
    for (const [race, m] of Object.entries(groups)) { srcMap.set(`${race}|2025`, share(m, from, to)); if (altTo !== null) alt.set(`${race}|2025`, share(m, 0, altTo)); }
    const rows = L.rowsOf(served, 'state', '31', ind) || [];
    cells += L.compareCells({ ledger, family: 'PEP age shares', indicatorId: ind, level: 'state', geoId: '31', source: '2025/pep/charv single-year ages', rows, srcMap, unit: 'percent',
      rootOverride: (k, sv, srcv) => { const a = alt.get(k); if (a !== undefined && Math.abs(a - sv) <= 0.0051) return { root_cause: 'age_threshold_error_ages_0_14_labeled_under_18', severity: 'high' }; return { root_cause: 'not_reproducible_from_pep_charv_age_detail', severity: 'high' }; },
      pipeline_step: 'legacy fold geo_indicators_fold_demographics.json (generator not in repo)', proposed_fix: 'under 18 = ages 0-17 (single-year codes 0001..1700); 65+ = 6500..8400 plus 8599' }).compared;
  }
  log('pep age shares white NH 65+/u18', share(whNH, 65, 99).toFixed(2), share(whNH, 0, 17).toFixed(2));
  L.flushNotes(ledger, log);
  log('pep cells', cells);
}
module.exports = { run };
