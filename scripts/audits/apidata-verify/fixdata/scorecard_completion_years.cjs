'use strict';
/** College Scorecard 4-year 150% completion by race, cohort-weighted to state/county: add Scorecard data years 2010, 2011, 2024, 2025
 *  (served: 2012-2023). Same transform as the served series (and sources/education.cjs scorecardPart). Re-derives 2012-2023 to prove it reproduces served. */
const { http, served, row, writePackage, countyNames, round } = require('./_common.cjs');
const SC = 'https://api.data.gov/ed/collegescorecard/v1/schools.json';
const SC_RACE = { white: 'white', black: 'black', hispanic: 'hispanic', asian: 'asian', aian: 'aian', nhpi: 'nhpi', '2ormore': 'multiracial' };
const IID = 'nea_edu_scorecard_completion_rate_4yr_pct_cohort_weighted';
const LABEL = 'Completion rate (cohort-weighted across institutions located in the geography)';
const ADD = [2025, 2024, 2011, 2010], CHECK = [2012, 2013, 2014, 2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023];
const cn = countyNames();
(async () => {
  const schools = new Map(), perYear = {};
  for (const y of [...ADD, ...CHECK]) {
    const f = ['id', 'school.name', 'location.lat', 'location.lon'];
    for (const k of Object.keys(SC_RACE)) f.push(`${y}.completion.completion_rate_4yr_150_${k}`, `${y}.completion.completion_cohort_4yr_150_${k}`);
    f.push(`${y}.completion.completion_rate_4yr_150nt`, `${y}.completion.completion_cohort_4yr_150nt`);
    const d = await http.get(SC, { params: { 'school.state': 'NE', per_page: 100, fields: f.join(',') }, secretParam: ['api_key', 'DATA_GOV_API_KEY'] });
    if (d.metadata.total > 100) throw new Error('needs paging');
    perYear[y] = d.results; for (const r of d.results) schools.set(r.id, { name: r['school.name'], lat: r['location.lat'], lon: r['location.lon'] });
  }
  for (const [, s] of schools) {
    s.county = null; if (s.lat == null) continue;
    try { const g = await http.get('https://geocoding.geo.census.gov/geocoder/geographies/coordinates', { params: { x: s.lon, y: s.lat, benchmark: 'Public_AR_Current', vintage: 'Current_Current', layers: 'Counties', format: 'json' } }); const c = g.result.geographies.Counties[0]; s.county = c.STATE + c.COUNTY; } catch (e) { /* no county */ }
  }
  const agg = new Map();
  const add = (k, rate, coh) => { const a = agg.get(k) || { w: 0, c: 0, n: 0 }; a.w += rate * coh; a.c += coh; a.n++; agg.set(k, a); };
  for (const y of [...ADD, ...CHECK]) for (const r of perYear[y]) {
    const s = schools.get(r.id);
    for (const [apiK, race] of [...Object.entries(SC_RACE), ['nt', 'all']]) {
      const rate = r[`${y}.completion.completion_rate_4yr_150${apiK === 'nt' ? 'nt' : '_' + apiK}`];
      const coh = r[`${y}.completion.completion_cohort_4yr_150${apiK === 'nt' ? 'nt' : '_' + apiK}`];
      if (rate == null || coh == null || coh < 30) continue;
      add(`state|31|${race}|${y}`, rate, coh); if (s.county) add(`county|${s.county}|${race}|${y}`, rate, coh);
    }
  }
  const val = (a) => (a && a.c >= 30 ? Number(((a.w / a.c) * 100).toFixed(1)) : null);
  // validation against served
  let cmp = 0, bad = 0; const badS = [];
  for (const [lv, gid] of [['state', '31'], ...served.NE_COUNTIES.map((c) => ['county', c])]) for (const r of served.rowsFor(lv, gid, IID)) {
    const v = val(agg.get(`${lv}|${gid}|${r.race}|${r.year}`)); cmp++;
    if (v === null || Math.abs(v - r.value) > 1e-9) { bad++; if (badS.length < 10) badS.push({ lv, gid, race: r.race, year: r.year, served: r.value, source: v }); }
  }
  // new rows
  const out = [];
  for (const y of ADD) for (const [k, a] of agg) {
    const [lv, gid, race, yy] = k.split('|'); if (Number(yy) !== y) continue; const v = val(a); if (v === null) continue;
    out.push(row({ indicator_id: IID, indicator: LABEL, domain: 'education', geography_level: lv, geography_id: gid, geography_name: lv === 'state' ? 'Nebraska' : cn[gid], race_group: race, year: y, unit: 'percent', value: v, numerator: null, denominator: a.c,
      quality_flag: 'institutions_located_in_geography_not_residents', source: 'US Dept of Education College Scorecard (api.data.gov) completion_rate_4yr_150 by IPEDS race; cohort-weighted across Nebraska 4-year institutions located in the geography; cohorts <30 dropped', vintage: `Scorecard ${y}` }));
  }
  const by = {}; for (const r of out) { const k = `${r.year}/${r.geography_level}`; by[k] = (by[k] || 0) + 1; }
  const dir = writePackage('scorecard_completion_years', { 'rows.json': out, 'recheck_2012_2023_vs_served.json': { compared: cmp, mismatches: bad, samples: badS, institutions: schools.size, rowsByYearLevel: by } });
  console.log(dir, 'rows', out.length, by, 'check', cmp, 'bad', bad, badS.slice(0, 3));
})().catch((e) => { console.error(e.message); process.exit(1); });
