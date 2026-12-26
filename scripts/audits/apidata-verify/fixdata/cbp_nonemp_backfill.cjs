'use strict';
/** Package cbp_nonemployer_2010_2014: County Business Patterns and Nonemployer Statistics (all NAICS) for state + 93 counties, 2010-2014. */
const X = require('./census_bls_common.cjs');
const { L, http } = X;
const YEARS = [2014, 2013, 2012, 2011, 2010];
const naics = (y) => (y >= 2012 ? 'NAICS2012' : 'NAICS2007');
const DS = [
  ['cbp', 'ESTAB,EMP,PAYANN', [['cbp_establishments', 'ESTAB', 1], ['cbp_employment', 'EMP', 1], ['cbp_annual_payroll', 'PAYANN', 1000]], 'Census County Business Patterns'],
  ['nonemp', 'NESTAB,NRCPTOT', [['nonemployer_establishments', 'NESTAB', 1], ['nonemployer_receipts', 'NRCPTOT', 1000]], 'Census Nonemployer Statistics'],
];
(async () => {
  const rows = []; const dropped = {};
  const valid = new Set(['31', ...X.served.NE_COUNTIES]);
  for (const y of YEARS) for (const [ds, vars, defs, label] of DS) for (const [lvl, forq, inq] of [['state', 'state:31'], ['county', 'county:*', 'state:31']]) {
    const p = { get: vars, for: forq, [naics(y)]: '00' }; if (inq) p.in = inq;
    const rs = L.objs(await L.cget(http, `https://api.census.gov/data/${y}/${ds}`, p));
    for (const r of rs) {
      const gid = lvl === 'state' ? '31' : '31' + r.county;
      if (!valid.has(gid)) { dropped[`${ds}|${y}|${gid}`] = 1; continue; }
      for (const [id, v, mult] of defs) {
        const n = L.num(r[v]);
        rows.push(X.mk(id, lvl, gid, 'all', y, n === null ? null : n * mult, { reason: 'source_not_published', vintage: y,
          source: `${label} (api.census.gov/data/${y}/${ds}, ${naics(y)}=00 all sectors)`,
          flag: y <= 2011 ? 'naics2007_basis_total_all_sectors' : null }));
      }
    }
    console.log(ds, y, lvl, rs.length);
  }
  const ids = DS.flatMap((d) => d[2].map((x) => x[0]));
  const have = X.servedKeys(ids);
  const add = rows.filter((r) => !have.has([r.indicator_id, r.geography_level, r.geography_id, r.race_group, r.year].join('|')));
  add.sort((a, b) => b.year - a.year || a.indicator_id.localeCompare(b.indicator_id) || a.geography_id.localeCompare(b.geography_id));
  console.log('rows', add.length, 'dups', X.dupCheck(add), 'suppressed', add.filter((r) => r.suppressed).length, X.summarize(add), 'dropped non-NE codes', Object.keys(dropped));
  console.log('geos with rows per id/year (county):', Object.entries(add.filter((r) => r.geography_level === 'county').reduce((m, r) => { const k = r.indicator_id + '|' + r.year; (m[k] = m[k] || new Set()).add(r.geography_id); return m; }, {})).filter(([, s]) => s.size !== 93).map(([k, s]) => k + ':' + s.size).join(' ') || 'all 93 every id/year');
  X.writePackage('cbp_nonemployer_2010_2014', { 'rows.json': add });
  console.log('KB', X.kbEstimate(add));
})().catch((e) => { console.error(e); process.exit(1); });
