'use strict';
// Independent fresh (noCache) re-check of sbo_business_revenue_nominal: one predicate-filtered request per cell.
const fs = require('fs'); const path = require('path');
const { http, OUT_ROOT, served } = require('./_common.cjs');
const L = require('../sources/census_nonacs_lib.cjs');
const U = 'https://api.census.gov/data/2012/sbo/cs';
const dir = path.join(OUT_ROOT, 'sbo_business_revenue_nominal');
const rd = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
const rows = [...rd('rows.json'), ...rd('rows_additions_counties.json')];
const MAP = { all: ['96', '001'], white: ['92', '001'], black: ['40', '001'], aian: ['50', '001'], asian: ['60', '001'], nhpi: ['70', '001'], other: ['80', '001'], people_of_color: ['90', '001'], hispanic: ['00', '020'] };
const checks = [['31', 'black'], ['31', 'all'], ['31', 'other'], ['31', 'hispanic'], ['31', 'nhpi'], ['31055', 'white'], ['31055', 'asian'], ['31109', 'people_of_color'], ['31153', 'all'], ['31153', 'other'], ['31001', 'all'], ['31079', 'white'], ['31019', 'hispanic'], ['31173', 'aian'], ['31055', 'other', 'emp']];
(async () => {
  const out = []; let bad = 0;
  for (const [id, race, emp] of checks) {
    const [rg, eg] = MAP[race];
    const p = { get: 'FIRMALL,RCPALL,FIRMPDEMP,RCPPDEMP', for: id === '31' ? 'state:31' : 'county:' + id.slice(2), RACE_GROUP: rg, ETH_GROUP: eg, SEX: '001', VET_GROUP: '001', RCPSZFI: '001', NAICS2012: '00' }; if (id !== '31') p.in = 'state:31';
    const j = await http.get(U, { params: p, secretParam: ['key', 'CENSUS_API_KEY'], noCache: true });
    const o = Object.fromEntries(j[0].map((k, i) => [k, j[1][i]]));
    const f = Number(emp ? o.FIRMPDEMP : o.FIRMALL), r = Number(emp ? o.RCPPDEMP : o.RCPALL);
    const fresh = Math.round((r * 1000 / f) * 100) / 100;
    const pk = rows.find((x) => x.geography_id === id && x.race_group === race && x.indicator_id === (emp ? 'nea.business_revenue_per_firm' : 'nea_business_revenue_per_firm_all'));
    const level = id === '31' ? 'state' : 'county';
    const sv = served.rowsFor(level, id, emp ? 'nea.business_revenue_per_firm' : 'nea_business_revenue_per_firm_all').find((x) => x.year === 2012 && x.race === (race === 'other' ? 'multiracial' : race));
    const rec = { geo: id, race, series: emp ? 'employer' : 'all', fresh_firms: f, fresh_receipts_k: r, fresh_value: fresh, pkg_value: pk ? pk.value : 'ABSENT', served_2012: sv ? sv.value : 'not served', served_over_nominal: sv && sv.value ? Math.round((sv.value / fresh) * 1e5) / 1e5 : null };
    rec.ok = !!pk && pk.value === fresh && pk.numerator === r * 1000 && pk.denominator === f; if (!rec.ok) bad++;
    out.push(rec);
  }
  console.table(out); console.log('mismatches', bad);
  fs.writeFileSync(path.join(dir, 'validation_fresh_recheck.json'), JSON.stringify(out, null, 1));
})().catch((e) => { console.error(e.message); process.exit(1); });
