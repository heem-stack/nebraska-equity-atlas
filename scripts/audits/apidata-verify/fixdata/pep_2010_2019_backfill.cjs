'use strict';
/** Package pep_2010_2019: PEP population by race/Hispanic origin, state + 93 counties, July 1 2010-2019, from Vintage 2019 (api.census.gov/data/2019/pep/charagegroups).
 *  Extends pep_v2025_population / pep_v2025_population_share with the SAME group definitions: white = White alone NOT Hispanic, black/aian/asian/nhpi/multiracial = race alone (any ethnicity),
 *  hispanic = Hispanic any race, all = total. Vintage break at 2019/2020 is flagged (2019 vintage is based on the 2010 census; vintage 2025 on the 2020 census). */
const X = require('./census_bls_common.cjs');
const { L, http } = X;
const GROUPS = { all: ['0', '0'], white: ['1', '1'], black: ['2', '0'], aian: ['3', '0'], asian: ['4', '0'], nhpi: ['5', '0'], multiracial: ['6', '0'], hispanic: ['0', '2'] };
const SRC = 'Census Population Estimates Program, Vintage 2019 (api.census.gov/data/2019/pep/charagegroups), AGEGROUP=0 total, July 1';
const FLAG = 'pep_vintage_2019_based_on_2010_census;series_break_vs_vintage_2025_from_2020;white_alone_non_hispanic;hispanic_row_overlaps_race_rows_never_sum';
(async () => {
  const data = {}; // data[lvl|id][group][year] = pop
  for (let dc = 3; dc <= 12; dc++) {
    const year = 2007 + dc; // 3 -> 2010 (7/1/2010) ... 12 -> 2019
    for (const [lvl, forq, inq] of [['state', 'state:31'], ['county', 'county:*', 'state:31']]) {
      const p = { get: 'POP,RACE,HISP', for: forq, AGEGROUP: '0', DATE_CODE: String(dc) }; if (inq) p.in = inq;
      const rs = L.objs(await L.cget(http, 'https://api.census.gov/data/2019/pep/charagegroups', p));
      const idx = {}; for (const r of rs) idx[`${lvl === 'state' ? '31' : '31' + r.county}|${r.RACE}|${r.HISP}`] = Number(r.POP);
      const ids = [...new Set(rs.map((r) => (lvl === 'state' ? '31' : '31' + r.county)))];
      for (const id of ids) for (const [g, [rc, hc]] of Object.entries(GROUPS)) { const v = idx[`${id}|${rc}|${hc}`]; if (v === undefined) throw new Error(`missing ${id} ${g} ${year}`); ((data[`${lvl}|${id}`] ||= {})[g] ||= {})[year] = v; }
    }
    console.log('pep date_code', dc, year);
  }
  const rows = [];
  for (const [k, g] of Object.entries(data)) {
    const [lvl, id] = k.split('|');
    for (const year of Object.keys(g.all).map(Number)) {
      const tot = g.all[year];
      for (const grp of Object.keys(GROUPS)) {
        const v = g[grp][year];
        const o = { source: SRC, vintage: 2019, flag: FLAG + (grp === 'hispanic' ? '' : '') };
        rows.push(X.mk('pep_v2025_population', lvl, id, grp, year, v, o));
        if (grp !== 'all') rows.push(X.mk('pep_v2025_population_share', lvl, id, grp, year, tot ? X.round((100 * v) / tot, 2) : null, { ...o, numerator: v, denominator: tot, reason: 'zero_population' }));
      }
    }
  }
  const have = X.servedKeys(['pep_v2025_population', 'pep_v2025_population_share']);
  const add = rows.filter((r) => !have.has([r.indicator_id, r.geography_level, r.geography_id, r.race_group, r.year].join('|')));
  add.sort((a, b) => b.year - a.year || a.indicator_id.localeCompare(b.indicator_id) || a.geography_id.localeCompare(b.geography_id) || a.race_group.localeCompare(b.race_group));
  console.log('rows', add.length, 'dups', X.dupCheck(add), X.summarize(add), 'KB', X.kbEstimate(add));
  // sanity: the six race-alone groups (white NH excluded) -- check race alone sum = total for the state
  X.writePackage('pep_2010_2019', { 'rows.json': add });
})().catch((e) => { console.error(e); process.exit(1); });
