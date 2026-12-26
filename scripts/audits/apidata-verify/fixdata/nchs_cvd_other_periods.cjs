'use strict';
/** Package nchs_cvd_other_periods: NCHS heart/stroke 3-year periods published on data.cdc.gov (2015-2017, 2016-2018, 2017-2019, 2021-2023 heart; 2015-2017 .. 2021-2023 stroke) absent from the shards. Derived from nchs_cvd_missing.cjs. Key-free. */
const fs = require('fs'); const path = require('path');
const http = require('../lib/http.cjs'); const served = require('../lib/served.cjs');
const OUT = process.argv[2];
const SOC = 'https://data.cdc.gov/resource';
const CVD = [['heart', '48mw-5apu', '2014-2016'], ['heart', 'mfvi-hkb9', '2015-2017'], ['heart', '6x7h-usvx', '2016-2018'], ['heart', 's6p7-fvbw', '2017-2019'], ['heart', 'jiwm-ppbh', '2018-2020'], ['heart', '55yu-xksw', '2019-2021'], ['heart', 'th8y-thx5', '2021-2023'], ['heart', 'mri7-5jtw', '2022-2024'], ['stroke', 'kgsi-35re', '2014-2016'], ['stroke', 'v246-z5tb', '2015-2017'], ['stroke', 'tqwu-4a7k', '2016-2018'], ['stroke', 'ua33-yiiu', '2017-2019'], ['stroke', 'g5fg-bgtw', '2018-2020'], ['stroke', 'vutr-sfkh', '2019-2021'], ['stroke', 'cpdh-8cna', '2021-2023'], ['stroke', 'y5ii-knwc', '2022-2024']];
const RACE = { overall: ['all', 'All Races'], white: ['white', 'White'], black: ['black', 'Black'], hispanic: ['hispanic', 'Latino'], 'american indian or alaska native': ['aian', 'Native American'], 'american indian and alaskan native': ['aian', 'Native American'], asian: ['asian', 'Asian American'], 'native hawaiian or other pacific islander': ['nhpi', 'Pacific Islander'], 'more than one race': ['multiracial', 'Mixed/other'] };
(async () => {
  const idx = new Map(); const datasetsSeen = {};
  for (const [kind, ds, per] of CVD) {
    const d = await http.get(`${SOC}/${ds}.json`, { params: { $where: "locationabbr='NE'", $limit: 50000 } });
    datasetsSeen[ds] = d.length;
    for (const x of d) {
      const rc = RACE[String(x.stratification2).toLowerCase()]; if (!rc) continue;
      const y = Number(x.year); const period = `${y - 1}-${y + 1}`;
      if (period !== per) throw new Error(`period mismatch ${ds} ${period} vs ${per}`);
      const sex = x.stratification1 === 'Overall' ? '' : '_' + String(x.stratification1).toLowerCase();
      const gl = x.geographiclevel === 'State' ? 'state' : 'county'; const gid = gl === 'state' ? '31' : x.locationid;
      const iid = `health.${kind === 'heart' ? 'heart_disease' : 'stroke'}_mortality${sex}`;
      const k = `${iid}|${gl}|${gid}|${period}|${rc[0]}`;
      if (idx.has(k)) throw new Error('dup ' + k);
      idx.set(k, { x, iid, gl, gid, period, rc, kind, sex, ds });
    }
  }
  const cw = JSON.parse(fs.readFileSync(path.join(http.ROOT, 'public/data/geo_crosswalk.json'), 'utf8').replace(/^\uFEFF/, ''));
  const names = {}; for (const e of cw) if (e.geography_type === 'county') names[e.geography_id] = e.name;
  // served keys per geography
  const geos = [['state', '31'], ...served.NE_COUNTIES.map((c) => ['county', c])];
  const have = new Map();
  for (const [gl, gid] of geos) {
    if (!served.hasShard(gl, gid)) { console.log('no shard', gl, gid); continue; }
    for (const r of served.loadServed(gl, gid).rows) {
      if (!/^health\.(heart_disease|stroke)_mortality(_male|_female)?$/.test(r.indicator_id)) continue;
      have.set(`${r.indicator_id}|${gl}|${gid}|${r.year}|${r.race}`, r);
    }
  }
  const rows = []; const stats = { source_cells: idx.size, missing_total: 0, missing_with_value: 0, missing_suppressed: 0, served_nonmissing: 0, present_value_match: 0, present_value_diff: [], present_suppressed_but_source_value: [] };
  const byGroup = {};
  for (const [k, c] of idx) {
    if (c.gl === 'county' && !served.hasShard('county', c.gid)) continue;
    const s = have.get(k);
    const v = c.x.data_value === undefined || c.x.data_value === '' ? null : Math.round(Number(c.x.data_value) * 10) / 10;
    if (s) {
      stats.served_nonmissing++;
      if (v !== null && s.value !== null && Math.abs(s.value - v) < 0.051) stats.present_value_match++;
      else if (v !== null && s.value !== null) stats.present_value_diff.push([k, s.value, v]);
      else if (v !== null && s.value === null) stats.present_suppressed_but_source_value.push([k, v]);
      continue;
    }
    if (c.period === '2022-2024') continue; // already packaged in nchs_cvd_county_missing
    stats.missing_total++;
    const foot = c.x.data_value_footnote || '';
    const label = (c.kind === 'heart' ? 'Heart Disease Mortality (NCHS)' : 'Stroke Mortality (NCHS)') + ({ '': '', _male: ', male', _female: ', female' }[c.sex]);
    const row = { indicator_id: c.iid, indicator: label, domain: 'health', geography_level: c.gl, geography_id: c.gid, geography_name: c.gl === 'state' ? 'Nebraska' : (names[c.gid] || c.x.locationdesc),
      race_group: c.rc[0], raceth_label: c.rc[1], year: c.period, period: c.period, value: v, unit: 'rate_per_100k', numerator: null, denominator: null, moe: null,
      suppressed: v === null, suppression_reason: v === null ? (/nsufficient/i.test(foot) ? 'low_n' : 'api_no_estimate') : null, quality_flag: null,
      source: `NVSS-${c.period}`, vintage: `data.cdc.gov ${c.ds} (Heart Disease and Stroke Mortality Data Among US Adults 35+ by State/Territory and County, ${c.period})`, pulled_by: 'stat-apidata-fixdata' };
    if (foot) row.footnote = foot;
    rows.push(row);
    if (v === null) stats.missing_suppressed++; else stats.missing_with_value++;
    const g = `${c.iid} ${c.period} ${c.rc[0]}`; byGroup[g] = byGroup[g] || { value: 0, suppressed: 0 }; byGroup[g][v === null ? 'suppressed' : 'value']++;
  }
  rows.sort((a, b) => a.indicator_id.localeCompare(b.indicator_id) || a.year.localeCompare(b.year) || a.geography_id.localeCompare(b.geography_id) || a.race_group.localeCompare(b.race_group));
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'rows.json'), JSON.stringify(rows, null, 1));
  const byRacePeriod = {}; for (const r of rows) { const g = `${r.year}|${r.race_group}`; byRacePeriod[g] = (byRacePeriod[g] || 0) + 1; }
  const byInd = {}; for (const r of rows) { byInd[r.indicator_id] = (byInd[r.indicator_id] || 0) + 1; }
  console.log(JSON.stringify({ datasetsSeen, ...stats, present_value_diff: stats.present_value_diff.length, present_suppressed_but_source_value: stats.present_suppressed_but_source_value.length, byRacePeriod, byInd, byGroup }, null, 1));
  fs.writeFileSync(path.join(OUT, '_stats.json'), JSON.stringify({ ...stats, byGroup, byRacePeriod, byInd }, null, 1));
})().catch((e) => { console.error(http.redact(e.message)); process.exit(1); });
