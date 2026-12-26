'use strict';
/** Package saipe_2010_2014_2025: SAIPE state + 93 counties for 2010-2014 (back-fill) and 2025 (newest published); 4 served ids. */
const X = require('./census_bls_common.cjs');
const { L, http } = X;
const URL = 'https://api.census.gov/data/timeseries/poverty/saipe';
const VARS = 'NAME,SAEPOVALL_PT,SAEPOVRTALL_PT,SAEPOVRTALL_LB90,SAEPOVRTALL_UB90,SAEPOVRT0_17_PT,SAEPOVRT0_17_LB90,SAEPOVRT0_17_UB90,SAEMHI_PT,SAEMHI_LB90,SAEMHI_UB90';
const YEARS = [2025, 2014, 2013, 2012, 2011, 2010];
const DEFS = [['saipe_poverty_rate', 'SAEPOVRTALL', 2], ['saipe_child_poverty_rate', 'SAEPOVRT0_17', 2], ['saipe_median_household_income', 'SAEMHI', 0]];
(async () => {
  const rows = [];
  for (const y of YEARS) for (const [lvl, forq, inq] of [['state', 'state:31'], ['county', 'county:*', 'state:31']]) {
    const p = { get: VARS, for: forq, time: String(y) }; if (inq) p.in = inq;
    const rs = L.objs(await L.cget(http, URL, p));
    for (const r of rs) {
      const gid = lvl === 'state' ? '31' : '31' + r.county;
      const o = { source: `Census SAIPE (api.census.gov/data/timeseries/poverty/saipe, time=${y})`, vintage: y, flag: 'saipe_model_based_estimate;moe=half_of_90pct_CI' };
      for (const [id, stem, dp] of DEFS) {
        const v = L.num(r[`${stem}_PT`]), lb = L.num(r[`${stem}_LB90`]), ub = L.num(r[`${stem}_UB90`]);
        rows.push(X.mk(id, lvl, gid, 'all', y, v === null ? null : (dp ? X.round(v, 2) : Math.round(v)), { ...o, moe: lb === null || ub === null ? null : X.round((ub - lb) / 2, 2), reason: 'source_not_published' }));
      }
      const c = L.num(r.SAEPOVALL_PT);
      rows.push(X.mk('saipe_poverty_count', lvl, gid, 'all', y, c, { ...o, reason: 'source_not_published' }));
    }
    console.log('saipe', y, lvl, rs.length);
  }
  // keep only genuinely new cells (served 2015-2024 untouched)
  const have = X.servedKeys(['saipe_poverty_rate', 'saipe_child_poverty_rate', 'saipe_median_household_income', 'saipe_poverty_count']);
  const add = rows.filter((r) => !have.has([r.indicator_id, r.geography_level, r.geography_id, r.race_group, r.year].join('|')));
  console.log('rows', rows.length, 'new', add.length, 'dups', X.dupCheck(add), X.summarize(add));
  add.sort((a, b) => b.year - a.year || a.indicator_id.localeCompare(b.indicator_id) || a.geography_id.localeCompare(b.geography_id));
  X.writePackage('saipe_2010_2014_2025', { 'rows.json': add });
  console.log('KB', X.kbEstimate(add));
})().catch((e) => { console.error(e); process.exit(1); });
