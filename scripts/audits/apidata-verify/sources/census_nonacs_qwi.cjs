'use strict';
/**
 * QWI (timeseries/qwi/rh): annual roll-ups of Emp, EarnS, HirA, Sep, TurnOvrS, state + all 93 counties, all served years 2015-2025,
 * plus the legacy "fold" series (qwi.avg_employment, qwi.avg_annual_earnings, nea.qwi_avg_quarterly_earnings, *_2024 county series)
 * and the sector-by-race state series (sampled years).
 */
const L = require('./census_nonacs_lib.cjs');
const URL = `${L.BASE}/timeseries/qwi/rh`;
const NH = { all: ['A0', 'A0'], white: ['A1', 'A1'], black: ['A2', 'A1'], aian: ['A3', 'A1'], asian: ['A4', 'A1'], nhpi: ['A5', 'A1'], multiracial: ['A7', 'A1'], hispanic: ['A0', 'A2'] };
const ALONE = { all: ['A0', 'A0'], white: ['A1', 'A0'], black: ['A2', 'A0'], aian: ['A3', 'A0'], asian: ['A4', 'A0'], nhpi: ['A5', 'A0'], multiracial: ['A7', 'A0'], hispanic: ['A0', 'A2'] };
const SECTORS = { '11': 'Agriculture, forestry, fishing', '21': 'Mining and extraction', '22': 'Utilities', '23': 'Construction', '31-33': 'Manufacturing', '42': 'Wholesale trade', '44-45': 'Retail trade', '48-49': 'Transportation and warehousing', '51': 'Information', '52': 'Finance and insurance', '53': 'Real estate', '54': 'Professional, scientific, technical services', '55': 'Management of companies', '56': 'Administrative and waste services', '61': 'Educational services', '62': 'Health care and social assistance', '71': 'Arts, entertainment, recreation', '72': 'Accommodation and food services', '81': 'Other services', '92': 'Public administration' };
const CNTY = Array.from({ length: 93 }, (_, i) => `31${String(i * 2 + 1).padStart(3, '0')}`);

const store = new Map(); // `${lvl}|${id}|${rc}|${ec}|${ind}|${y}` -> {var:{q:val}}
async function pull(http, lvl, rc, ec, y, q, vars, ind = '00') {
  const p = { get: vars, for: lvl === 'state' ? 'state:31' : 'county:*', year: String(y), quarter: String(q), race: rc, ethnicity: ec, industry: ind, ownercode: 'A05' };
  if (lvl === 'county') p.in = 'state:31';
  let rows = [];
  try { rows = L.objs(await L.cget(http, URL, p)); } catch (e) { if (!/HTTP 204/.test(e.message)) { if (/HTTP 40[04]/.test(e.message)) return; throw e; } }
  for (const r of rows) {
    const id = lvl === 'state' ? '31' : '31' + r.county;
    const k = `${lvl}|${id}|${rc}|${ec}|${ind}|${y}`;
    const e = store.get(k) || {};
    for (const v of vars.split(',')) (e[v] ||= {})[q] = L.num(r[v]);
    store.set(k, e);
  }
}
const full = (e, v) => { if (!e || !e[v]) return null; const qs = [1, 2, 3, 4].map((q) => e[v][q]); return qs.every((x) => x !== undefined && x !== null) ? qs : null; };
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const sum = (a) => a.reduce((x, y) => x + y, 0);

function annual(lvl, id, combo, y, fn, ind = '00') { return fn(store.get(`${lvl}|${id}|${combo[0]}|${combo[1]}|${ind}|${y}`)); }

async function run({ ledger, served, http, log }) {
  const YEARS = [2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025];
  // ---- A. the main state+county series
  for (const y of YEARS) {
    for (const q of [1, 2, 3, 4]) for (const combo of Object.values(NH)) for (const lvl of ['state', 'county']) await pull(http, lvl, combo[0], combo[1], y, q, 'Emp,EarnS,HirA,Sep,TurnOvrS');
    log('qwi main year', y);
  }
  const MAIN = {
    qwi_avg_employment: ['count', (e) => { const f = full(e, 'Emp'); return f && mean(f); }],
    qwi_avg_monthly_earnings: ['usd', (e) => { const f = full(e, 'EarnS'); return f && mean(f); }],
    qwi_hires: ['count', (e) => { const f = full(e, 'HirA'); return f && sum(f); }],
    qwi_separations: ['count', (e) => { const f = full(e, 'Sep'); return f && sum(f); }],
    qwi_turnover_rate: ['percent', (e) => { const f = full(e, 'TurnOvrS'); return f && 100 * mean(f); }],
  };
  let cells = 0;
  for (const [ind, [unit, fn]] of Object.entries(MAIN)) for (const lvl of ['state', 'county']) for (const id of (lvl === 'state' ? ['31'] : CNTY)) {
    const srcMap = new Map();
    for (const y of YEARS) for (const [race, combo] of Object.entries(NH)) { const v = annual(lvl, id, combo, y, fn); if (v !== undefined) srcMap.set(`${race}|${y}`, v === null ? null : v); }
    const rows = L.rowsOf(served, lvl, id, ind) || [];
    cells += L.compareCells({ ledger, family: 'QWI main', indicatorId: ind, level: lvl, geoId: id, source: 'QWI timeseries/qwi/rh A05 industry 00', rows, srcMap, unit,
      pipeline_step: 'scripts/data-pull/economics/qwi_race_workforce.py', proposed_fix: 'see root cause' }).compared;
  }
  log('qwi main cells', cells);

  // ---- C. legacy fold series (state 2024/2025, county 2024)
  for (const q of [1, 2, 3, 4]) for (const combo of Object.values(ALONE)) for (const lvl of ['state', 'county']) await pull(http, lvl, combo[0], combo[1], 2024, q, 'Emp,EarnS,EmpS');
  for (const q of [1, 2, 3, 4]) for (const combo of Object.values(ALONE)) await pull(http, 'state', combo[0], combo[1], 2025, q, 'Emp,EarnS,EmpS');
  const drift = (tol) => (k, sv, srcv) => (srcv && sv !== null && Math.abs(sv - srcv) / Math.abs(srcv) <= tol ? { root_cause: 'qwi_release_revision_drift', severity: 'low' } : null);
  const legacy = [
    // [indicator, level, ids, year, unit, fn, hypothesis label, basis]
    ['qwi.avg_employment', 'state', ['31'], 2024, 'count', (e) => { const f = full(e, 'Emp'); return f && mean(f); }, ALONE],
    ['qwi.avg_annual_earnings', 'state', ['31'], 2024, 'usd', (e) => { const f = full(e, 'EarnS'); return f && 12 * mean(f); }, ALONE], // correct: 12 x mean monthly earnings
    ['qwi.avg_annual_earnings', 'county', ['31055', '31109', '31153'], 2024, 'usd', (e) => { const f = full(e, 'EarnS'); return f && 12 * mean(f); }, ALONE],
    ['qwi_monthly_earnings_2024', 'county', CNTY, 2024, 'usd', (e) => { const f = full(e, 'EarnS'); return f && mean(f); }, ALONE],
    ['qwi_employment_count_2024', 'county', CNTY, 2024, 'count', (e) => { const f = full(e, 'EmpS'); return f && mean(f); }, ALONE],
  ];
  for (const [ind, lvl, ids, y, unit, fn, basis] of legacy) for (const id of ids) {
    for (const [bn, B] of [['alone_any_ethnicity', ALONE], ['nonhisp', NH]]) {
      const srcMap = new Map();
      for (const [race, combo] of Object.entries(B)) { const v = annual(lvl, id, combo, y, fn, '00'); if (v !== undefined && v !== null) srcMap.set(`${race}|${y}`, v); }
      const primary = bn === 'alone_any_ethnicity';
      const rows = (L.rowsOf(served, lvl, id, ind) || []).filter((r) => r.year === y);
      if (primary) {
        // alt = the hypothesis candidates for the classifier: the 4x(monthly) mistake and the non-Hispanic basis
        const altNH = new Map();
        for (const [race, combo] of Object.entries(NH)) { const v = annual(lvl, id, combo, y, fn, '00'); if (v) altNH.set(`${race}|${y}`, v); }
        const cmp = (k, race) => ({ other_race: altNH.get(k) });
        cells += L.compareCells({ ledger, family: 'QWI legacy fold', indicatorId: ind, level: lvl, geoId: id, source: 'QWI rh fresh pull race alone any ethnicity', rows, srcMap, unit, cands: cmp, rootOverride: legacyOverride(ind, fn, lvl, id, y),
          pipeline_step: 'legacy fold file geo_indicators_fold_economics.json / fold_workforce.json (generator not in repo)', proposed_fix: 'regenerate from qwi_race_workforce.py semantics' }).compared;
      }
    }
  }
  function legacyOverride(ind, fn, lvl, id, y) {
    return (k, sv, srcv) => {
      if (sv === null) return { root_cause: 'coverage_gap_served_missing', severity: 'medium' };
      if (srcv === null || srcv === undefined) {
        if (sv === 0) return { root_cause: 'suppression_sentinel_leakage', severity: 'critical' };
        return { root_cause: 'partial_year_average_missing_quarters', severity: 'high' };   // mean over fewer than 4 published quarters shown as the year
      }
      if (ind === 'qwi.avg_annual_earnings' && Math.abs(sv / srcv - 1 / 3) < 0.02) return { root_cause: 'unit_scale_annual_earnings_sums_monthly_earnings_x4_not_x12', severity: 'critical' };
      const rel = Math.abs(sv - srcv) / Math.abs(srcv);
      if (rel <= 0.01 || Math.abs(sv - srcv) <= 10) return { root_cause: 'qwi_release_revision_drift', severity: 'low' };
      return { root_cause: 'legacy_fold_not_reproducible_non4quarter_window_or_release', severity: rel >= 0.1 ? 'high' : 'medium' };
    };
  }
  // nea.qwi_avg_quarterly_earnings state 2025: mean EarnS over the quarters present when the file was built (3 quarters?) vs full year
  {
    const rows = (L.rowsOf(served, 'state', '31', 'nea.qwi_avg_quarterly_earnings') || []);
    for (const r of rows) {
      const combo = ALONE[r.race]; if (!combo) continue;
      const e = store.get(`state|31|${combo[0]}|${combo[1]}|00|2025`);
      const q4 = full(e, 'EarnS'); const q13 = [1, 2, 3].map((q) => e && e.EarnS && e.EarnS[q]);
      const cands = { q1_3_mean: q13.every((x) => x != null) ? mean(q13) : null, monthly_mean: q4 ? mean(q4) : null };
      const nh = NH[r.race]; const e2 = store.get(`state|31|${nh[0]}|${nh[1]}|00|2025`); const f2 = full(e2, 'EarnS');
      // "quarterly earnings" = 3 x average monthly earnings of stable jobs
      const want = q4 ? 3 * mean(q4) : null;
      const c = ledger.record({ family: 'QWI legacy fold', series_id: 'nea.qwi_avg_quarterly_earnings', indicator_id: 'nea.qwi_avg_quarterly_earnings', source: 'QWI rh EarnS (x3 = quarterly)', geo_level: 'state', geo_id: '31', race: r.race, year: 2025,
        served: r.value, source_value: want === null ? null : Math.round(want * 100) / 100, unit: 'usd', candidates: { stale_cache: cands.q1_3_mean, other_geo: cands.monthly_mean },
        pipeline_step: 'legacy fold geo_indicators_fold_economics.json', proposed_fix: 'quarterly = 3 x monthly (or Payroll/EmpTotal); do not label an EarnS monthly mean as quarterly' });
      cells++;
      if (!c.match) {
        const row = ledger.rows[ledger.rows.length - 1];
        const mm = cands.monthly_mean, qq = cands.q1_3_mean;
        row.root_cause = (mm && Math.abs(r.value - mm) / mm <= 0.015) ? 'wrong_unit_label_monthly_earnings_labeled_quarterly'
          : (qq && Math.abs(r.value - qq) / qq <= 0.015 ? 'partial_year_average_3_quarters_labeled_year' : row.root_cause);
        row.severity = 'high';
      }
    }
  }
  // qwi_employment_share_2024: derived from the served counts (internal consistency vs all)
  for (const id of CNTY) {
    const cnt = (L.rowsOf(served, 'county', id, 'qwi_employment_count_2024') || []);
    const sh = (L.rowsOf(served, 'county', id, 'qwi_employment_share_2024') || []);
    const all = cnt.find((r) => r.race === 'all' && r.value !== null);
    for (const r of sh) {
      if (r.value === null) continue;
      const c = cnt.find((x) => x.race === r.race && x.value !== null);
      let exp = null;
      if (c && all) { const lo = 100 * (c.value - 0.05) / (all.value + 0.05) - 0.006, hi = 100 * (c.value + 0.05) / Math.max(all.value - 0.05, 1e-9) + 0.006; exp = r.value < lo ? lo : r.value > hi ? hi : r.value; }
      ledger.record({ family: 'QWI derived share', series_id: 'qwi_employment_share_2024', indicator_id: 'qwi_employment_share_2024', source: 'derived: served count / served all count', geo_level: 'county', geo_id: id, race: r.race, year: 2024,
        served: r.value, source_value: exp, unit: 'percent', candidates: {}, pipeline_step: 'legacy fold_workforce', proposed_fix: 'share must be computed from the same basis; races overlap (alone any ethnicity) so shares do not sum to 100' });
      cells++;
    }
  }
  L.flushNotes(ledger, log);
  log('qwi legacy cells (cumulative)', cells);
}
module.exports = { run, store, NH, ALONE, SECTORS, CNTY, pull, full, mean };
