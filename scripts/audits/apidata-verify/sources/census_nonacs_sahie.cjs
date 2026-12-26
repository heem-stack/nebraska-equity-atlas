'use strict';
/** SAHIE (timeseries/healthins/sahie): state by race (RACECAT 0-7) + all counties (all races), under-65 and under-19, plus the county 2023 age x sex x income grid. */
const L = require('./census_nonacs_lib.cjs');
const URL = `${L.BASE}/timeseries/healthins/sahie`;
const RACE = { 0: 'all', 1: 'white', 2: 'black', 3: 'hispanic', 4: 'aian', 5: 'asian', 6: 'nhpi', 7: 'multiracial' };
const CNTY = Array.from({ length: 93 }, (_, i) => `31${String(i * 2 + 1).padStart(3, '0')}`);

async function pull(http, lvl, y, age, sex = '0', ipr = '0') {
  const p = { get: 'NAME,PCTUI_PT,PCTUI_MOE,RACECAT', for: lvl === 'state' ? 'state:31' : 'county:*', time: String(y), AGECAT: String(age), SEXCAT: String(sex), IPRCAT: String(ipr) };
  if (lvl === 'county') p.in = 'state:31';
  try { return L.objs(await L.cget(http, URL, p)); } catch (e) { if (/HTTP 40[04]/.test(e.message)) return null; throw e; }
}

async function run({ ledger, served, http, log }) {
  const src = {}; // key lvl|id|age -> Map(race|year -> pct)
  const put = (lvl, id, age, race, y, v) => { const k = `${lvl}|${id}|${age}`; (src[k] ||= new Map()).set(`${race}|${y}`, v); };
  const unavailable = [];
  for (let y = 2015; y <= 2024; y++) for (const age of [0, 4]) for (const lvl of ['state', 'county']) {
    const rows = await pull(http, lvl, y, age);
    if (!rows) { unavailable.push(`${lvl} ${y} age${age}`); continue; }
    for (const r of rows) { const id = lvl === 'state' ? '31' : '31' + r.county; if (age === 4 && r.RACECAT !== '0') continue; put(lvl, id, age, RACE[r.RACECAT], y, L.num(r.PCTUI_PT)); }
  }
  log('sahie main pulled; unavailable:', unavailable.join(',') || 'none');
  let cells = 0;
  const cmp = (fam, ind, lvl, id, age, years, step) => {
    const rows = L.rowsOf(served, lvl, id, ind) || [];
    const m = src[`${lvl}|${id}|${age}`] || new Map();
    const srcMap = new Map([...m].filter(([k]) => !years || years.has(Number(k.split('|')[1]))));
    cells += L.compareCells({ ledger, family: fam, indicatorId: ind, level: lvl, geoId: id, source: 'SAHIE PCTUI_PT', rows: rows.filter((r) => !years || years.has(r.year)), srcMap, unit: 'percent', years,
      pipeline_step: step, proposed_fix: 'compare PCTUI_PT for RACECAT/AGECAT of the same time=year' }).compared;
  };
  for (const id of ['31', ...CNTY]) {
    const lvl = id === '31' ? 'state' : 'county';
    cmp('SAHIE', 'sahie_uninsured_under65_pct', lvl, id, 0, null, 'scripts/data-pull/health_social_infra/pull_sahie.py');
    cmp('SAHIE', 'sahie_uninsured_under19_pct', lvl, id, 4, null, 'scripts/data-pull/health_social_infra/pull_sahie.py');
  }
  cmp('SAHIE legacy', 'demographics.sahie_uninsured_by_race', 'state', '31', 0, new Set([2023, 2024]), 'legacy fold geo_indicators_fold_health_insurance.json');
  cmp('SAHIE legacy', 'health.sahie_uninsured_allrace_r7', 'state', '31', 0, new Set([2022]), 'legacy fold geo_indicators_fold_health_insurance.json');

  // ---- county 2023 age x sex x income grid (nea_demographics_sahie_2023): the measure text names the category combination
  const AGE = { 'under 65': 0, '18 to 64': 1, '40 to 64': 2, '50 to 64': 3, 'under 19': 4, '21 to 64': 5, '21 to 29': 6 };
  const SEX = { 'both sexes': 0, 'male only': 1, 'female only': 2 };
  const iprOf = (t) => { const x = t.toLowerCase(); if (x.includes('all incomes')) return 0; if (x.includes('138% to 400')) return 5; if (x.includes('138')) return 3; if (x.includes('200')) return 1; if (x.includes('250')) return 2; if (x.includes('400')) return 4; return null; };
  const grid = new Map(); const cats = new Set();
  const sample = served.loadServed('county', '31055').rows.filter((r) => r.indicator_id === 'nea_demographics_sahie_2023');
  for (const r of sample) { const m = /^pct_uninsured_(.+?)_(Both Sexes|Male Only|Female Only)_(.+)$/.exec(r.meas || ''); if (m) cats.add(`${AGE[m[1].toLowerCase().replace(/ years$/, '')]}|${SEX[m[2].toLowerCase()]}|${iprOf(m[3])}`); }
  for (const c of cats) { const [a, s, i] = c.split('|'); if ([a, s, i].some((x) => x === 'undefined' || x === 'null')) { log('unparsed category', c); continue; }
    const rows = await pull(http, 'county', 2023, a, s, i); if (!rows) continue;
    for (const r of rows) if (r.RACECAT === '0') grid.set(`${'31' + r.county}|${a}|${s}|${i}`, L.num(r.PCTUI_PT)); }
  log('sahie grid categories', cats.size);
  for (const id of CNTY) {
    const rows = (L.rowsOf(served, 'county', id, 'nea_demographics_sahie_2023') || []);
    for (const r of rows) {
      const m = /^pct_uninsured_(.+?)_(Both Sexes|Male Only|Female Only)_(.+)$/.exec(r.meas || ''); if (!m) { ledger.record({ family: 'SAHIE grid', indicator_id: 'nea_demographics_sahie_2023', source: 'SAHIE', geo_level: 'county', geo_id: id, race: r.race, year: r.year, served: r.value, source_value: null, unit: 'percent', candidates: {}, pipeline_step: 'unparsed measure label', proposed_fix: '' }); continue; }
      const key = `${id}|${AGE[m[1].toLowerCase().replace(/ years$/, '')]}|${SEX[m[2].toLowerCase()]}|${iprOf(m[3])}`;
      const sv = grid.has(key) ? grid.get(key) : null;
      if (r.suppressed && r.value === null) continue;
      ledger.record({ family: 'SAHIE grid', series_id: 'nea_demographics_sahie_2023', indicator_id: 'nea_demographics_sahie_2023', source: 'SAHIE PCTUI_PT', geo_level: 'county', geo_id: id, race: r.race, year: 2023, served: r.value, source_value: sv, unit: 'percent', candidates: {},
        pipeline_step: 'legacy fold geo_indicators_fold_health_insurance.json', proposed_fix: 'compare the category combination named in the measure label' });
      cells++;
    }
  }
  L.flushNotes(ledger, log);
  log('sahie cells', cells);
}
module.exports = { run };
