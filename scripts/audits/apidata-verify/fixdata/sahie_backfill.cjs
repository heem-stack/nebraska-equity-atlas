'use strict';
/** Package sahie_2010_2014: SAHIE uninsured rate under 65 / under 19, state (race groups published for that year) + 93 counties (all races), 2010-2014.
 *  Same transform as scripts/data-pull/health_social_infra/pull_sahie.py. */
const X = require('./census_bls_common.cjs');
const { L, http } = X;
const RACE = { 0: 'all', 1: 'white', 2: 'black', 3: 'hispanic', 4: 'aian', 5: 'asian', 6: 'nhpi', 7: 'multiracial' };
const BASIS = { all: 'all_races', white: 'white_alone_not_hispanic', black: 'black_alone_not_hispanic', hispanic: 'hispanic_any_race', aian: 'aian_alone_not_hispanic', asian: 'asian_alone_not_hispanic', nhpi: 'nhpi_alone_not_hispanic', multiracial: 'two_or_more_not_hispanic' };
const IND = { 0: 'sahie_uninsured_under65_pct', 4: 'sahie_uninsured_under19_pct' };
(async () => {
  const rows = [];
  for (const y of [2014, 2013, 2012, 2011, 2010]) for (const [lvl, forq, inq] of [['state', 'state:31'], ['county', 'county:*', 'state:31']]) for (const age of [0, 4]) {
    const p = { get: 'NAME,PCTUI_PT,PCTUI_MOE,NIPR_PT,NUI_PT,RACECAT', for: forq, time: String(y), AGECAT: String(age), SEXCAT: '0', IPRCAT: '0' }; if (inq) p.in = inq;
    for (const r of L.objs(await L.cget(http, 'https://api.census.gov/data/timeseries/healthins/sahie', p))) {
      const race = RACE[r.RACECAT]; if (age === 4 && r.RACECAT !== '0') continue;
      const gid = lvl === 'state' ? '31' : '31' + r.county;
      const pct = L.num(r.PCTUI_PT), moe = L.num(r.PCTUI_MOE), n = L.num(r.NIPR_PT), nui = L.num(r.NUI_PT);
      rows.push(X.mk(IND[age], lvl, gid, race, y, pct, { moe, numerator: nui === null ? null : Math.round(nui), denominator: n === null ? null : Math.round(n), reason: 'api_no_estimate', vintage: y,
        flag: `sahie_model_estimate;${BASIS[race]};moe_90pct`, source: `Census SAHIE (api.census.gov/data/timeseries/healthins/sahie, time=${y})` }));
    }
    console.log('sahie', y, lvl, age);
  }
  const have = X.servedKeys(Object.values(IND));
  const add = rows.filter((r) => !have.has([r.indicator_id, r.geography_level, r.geography_id, r.race_group, r.year].join('|')));
  add.sort((a, b) => b.year - a.year || a.indicator_id.localeCompare(b.indicator_id) || a.geography_id.localeCompare(b.geography_id) || a.race_group.localeCompare(b.race_group));
  console.log('rows', add.length, 'suppressed', add.filter((r) => r.suppressed).length, 'dups', X.dupCheck(add), X.summarize(add), 'races', [...new Set(add.map((r) => r.race_group))]);
  X.writePackage('sahie_2010_2014', { 'rows.json': add });
  console.log('KB', X.kbEstimate(add));
})().catch((e) => { console.error(e); process.exit(1); });
