'use strict';
/** Package dec_tenure_2010: 2010 Census SF1 tenure by Hispanic origin by race of householder (table HCT1), state + 93 counties.
 *  Extends dec_dhc2020_households / dec_dhc2020_homeownership_rate with the SAME race basis (non-Hispanic race alone householder + Hispanic any race). */
const X = require('./census_bls_common.cjs');
const { L, http } = X;
const OWN = { white: 4, black: 5, aian: 6, asian: 7, nhpi: 8, other: 9, multiracial: 10 }; // non-Hispanic owner-occupied by race of householder
const REN = { white: 21, black: 22, aian: 23, asian: 24, nhpi: 25, other: 26, multiracial: 27 };
const v = (n) => 'HCT001' + String(n).padStart(3, '0');
const NEUTRAL = { households: 'Occupied housing units by race of householder, Decennial Census (%s)', rate: 'Homeownership rate by race of householder, Decennial Census (%)' };
(async () => {
  const vars = ['HCT001001', v(2), v(19), v(11), v(28), ...Object.values(OWN).map(v), ...Object.values(REN).map(v)];
  const rows = [];
  for (const [lvl, forq, inq] of [['state', 'state:31'], ['county', 'county:*', 'state:31']]) {
    const p = { get: vars.join(','), for: forq }; if (inq) p.in = inq;
    for (const r of L.objs(await L.cget(http, 'https://api.census.gov/data/2010/dec/sf1', p))) {
      const gid = lvl === 'state' ? '31' : '31' + r.county; const n = (k) => L.num(r[k]);
      const cells = { all: [n('HCT001001'), n(v(2))], hispanic: [n(v(11)) + n(v(28)), n(v(11))] };
      for (const [g, o] of Object.entries(OWN)) cells[g] = [n(v(o)) + n(v(REN[g])), n(v(o))];
      for (const [g, [tot, own]] of Object.entries(cells)) {
        const o = { vintage: 2010, source: 'Census 2010 Decennial SF1, table HCT1 (api.census.gov/data/2010/dec/sf1)', flag: (g === 'hispanic' ? 'hispanic_householder_any_race' : g === 'all' ? 'all_occupied_housing_units' : 'non_hispanic_race_alone_householder') + ';decennial_2010_sf1_HCT1' };
        const hh = X.mk('dec_dhc2020_households', lvl, gid, g, 2010, tot, { ...o, reason: 'not_published' });
        const hr = X.mk('dec_dhc2020_homeownership_rate', lvl, gid, g, 2010, tot >= 100 ? X.round((100 * own) / tot, 2) : null, { ...o, suppressed: !(tot >= 100), reason: 'low_n', numerator: own, denominator: tot });
        // the served labels carry '2020 Census'; these rows use the vintage-neutral label so the series reads as one indicator across 2010 and 2020
        hh.indicator = 'Occupied housing units by race of householder, Decennial Census'; hr.indicator = 'Homeownership rate by race of householder, Decennial Census (%)';
        rows.push(hh, hr);
      }
    }
  }
  const have = X.servedKeys(['dec_dhc2020_households', 'dec_dhc2020_homeownership_rate']);
  const add = rows.filter((r) => !have.has([r.indicator_id, r.geography_level, r.geography_id, r.race_group, r.year].join('|')));
  add.sort((a, b) => a.indicator_id.localeCompare(b.indicator_id) || a.geography_id.localeCompare(b.geography_id) || a.race_group.localeCompare(b.race_group));
  console.log('rows', add.length, 'suppressed', add.filter((r) => r.suppressed).length, 'dups', X.dupCheck(add), X.summarize(add), 'KB', X.kbEstimate(add));
  const st = add.filter((r) => r.geography_id === '31' && r.indicator_id === 'dec_dhc2020_households').map((r) => r.race_group + ':' + r.value).join(' '); console.log('state hh 2010', st);
  X.writePackage('dec_tenure_2010', { 'rows.json': add });
})().catch((e) => { console.error(e); process.exit(1); });
