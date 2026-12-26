'use strict';
/** Package qwi_2010_2014: QWI race x ethnicity (timeseries/qwi/rh, all industries, ownercode A05) for state + 93 counties, 2010-2014,
 *  same transform as qwi_race_workforce.py (annual only when all 4 quarters are published). */
const X = require('./census_bls_common.cjs');
const { L, http } = X;
const COMBOS = { all: ['A0', 'A0'], white: ['A1', 'A1'], black: ['A2', 'A1'], aian: ['A3', 'A1'], asian: ['A4', 'A1'], nhpi: ['A5', 'A1'], multiracial: ['A7', 'A1'], hispanic: ['A0', 'A2'] };
const VARS = 'Emp,EarnS,HirA,Sep,TurnOvrS';
const YEARS = (process.argv[2] ? process.argv[2].split(',') : ['2014', '2013', '2012', '2011', '2010']).map(Number);
(async () => {
  const acc = {};
  for (const y of YEARS) {
    for (const q of [1, 2, 3, 4]) for (const [race, [rc, ec]] of Object.entries(COMBOS)) for (const [lvl, forq, inq] of [['state', 'state:31'], ['county', 'county:*', 'state:31']]) {
      const p = { get: VARS, for: forq, year: String(y), quarter: String(q), race: rc, ethnicity: ec, industry: '00', ownercode: 'A05' }; if (inq) p.in = inq;
      let d = null; try { d = await L.cget(http, 'https://api.census.gov/data/timeseries/qwi/rh', p); } catch (e) { console.log('ERR', y, q, race, lvl, e.message.slice(0, 80)); }
      for (const r of L.objs(d)) {
        const gid = lvl === 'state' ? '31' : '31' + r.county;
        const k = `${lvl}|${gid}|${race}|${y}`; const a = (acc[k] ||= {});
        for (const v of VARS.split(',')) (a[v] ||= {})[q] = L.num(r[v]);
      }
    }
    console.log('qwi year', y);
  }
  const rows = []; const partial = { n: 0 };
  for (const [k, vv] of Object.entries(acc)) {
    const [lvl, gid, race, ys] = k.split('|'); const y = Number(ys);
    const full = (v) => { const qs = [1, 2, 3, 4].map((q) => (vv[v] || {})[q]); return qs.every((x) => x !== null && x !== undefined) ? qs : null; };
    const e = full('Emp'), s = full('EarnS'), h = full('HirA'), sp = full('Sep'), t = full('TurnOvrS');
    const out = {
      qwi_avg_employment: e && e.reduce((a, b) => a + b, 0) / 4, qwi_avg_monthly_earnings: s && s.reduce((a, b) => a + b, 0) / 4,
      qwi_hires: h && h.reduce((a, b) => a + b, 0), qwi_separations: sp && sp.reduce((a, b) => a + b, 0), qwi_turnover_rate: t && (100 * t.reduce((a, b) => a + b, 0)) / 4,
    };
    if (Object.values(out).every((v) => v === null)) continue;
    for (const [id, v] of Object.entries(out)) {
      const unit = X.meta(id).unit;
      const flag = (race === 'hispanic' ? 'qwi_hispanic_any_race' : race === 'all' ? 'qwi_all_workers' : 'qwi_non_hispanic_race_alone') + ';annual_from_4_published_quarters';
      rows.push(X.mk(id, lvl, gid, race, y, v === null ? null : (unit === 'percent' ? X.round(v, 2) : Math.round(v)), { reason: 'source_not_published', vintage: y, flag,
        source: 'Census LEHD Quarterly Workforce Indicators (api.census.gov/data/timeseries/qwi/rh; industry 00, ownercode A05)' }));
    }
  }
  const ids = ['qwi_avg_employment', 'qwi_avg_monthly_earnings', 'qwi_hires', 'qwi_separations', 'qwi_turnover_rate'];
  const have = X.servedKeys(ids);
  const add = rows.filter((r) => !have.has([r.indicator_id, r.geography_level, r.geography_id, r.race_group, r.year].join('|')));
  add.sort((a, b) => b.year - a.year || a.indicator_id.localeCompare(b.indicator_id) || a.geography_id.localeCompare(b.geography_id) || a.race_group.localeCompare(b.race_group));
  console.log('rows', add.length, 'values', add.filter((r) => !r.suppressed).length, 'suppressed', add.filter((r) => r.suppressed).length, 'dups', X.dupCheck(add), X.summarize(add));
  X.writePackage(process.argv[3] || 'qwi_2010_2014', { 'rows.json': add });
  console.log('KB', X.kbEstimate(add));
})().catch((e) => { console.error(e); process.exit(1); });
