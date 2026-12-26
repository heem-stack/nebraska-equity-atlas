'use strict';
// Validate nchs_cvd_other_periods: schema, not already served, 20 live (noCache) county/state re-queries by dataset+period.
const fs = require('fs'); const path = require('path'); const { http, served, OUT_ROOT } = require('./_common.cjs');
const OUT = path.join(OUT_ROOT, 'nchs_cvd_other_periods'); const rows = JSON.parse(fs.readFileSync(path.join(OUT, 'rows.json'), 'utf8'));
const DS = { 'heart|2015-2017': 'mfvi-hkb9', 'heart|2016-2018': '6x7h-usvx', 'heart|2017-2019': 's6p7-fvbw', 'heart|2018-2020': 'jiwm-ppbh', 'heart|2019-2021': '55yu-xksw', 'heart|2021-2023': 'th8y-thx5', 'heart|2014-2016': '48mw-5apu',
  'stroke|2014-2016': 'kgsi-35re', 'stroke|2015-2017': 'v246-z5tb', 'stroke|2016-2018': 'tqwu-4a7k', 'stroke|2017-2019': 'ua33-yiiu', 'stroke|2018-2020': 'g5fg-bgtw', 'stroke|2019-2021': 'vutr-sfkh', 'stroke|2021-2023': 'cpdh-8cna' };
const SEX = { '': 'Overall', _male: 'Male', _female: 'Female' }; const RACE = { all: 'Overall', white: 'White', black: 'Black', hispanic: 'Hispanic', aian: 'American Indian or Alaska Native', asian: 'Asian', nhpi: 'Native Hawaiian or Other Pacific Islander', multiracial: 'More than one race' };
(async () => {
  const keys = new Set(); let dup = 0, already = 0;
  const by = {}; for (const r of rows) { const k = `${r.indicator_id}|${r.geography_level}|${r.geography_id}|${r.race_group}|${r.year}`; if (keys.has(k)) dup++; keys.add(k); (by[`${r.geography_level}/${r.geography_id}`] = by[`${r.geography_level}/${r.geography_id}`] || []).push(r); }
  for (const [k, rs] of Object.entries(by)) { const [l, id] = k.split('/'); const s = served.loadServed(l, id); const set = new Set(s.rows.map((x) => `${x.indicator_id}|${x.race}|${x.year}`)); for (const r of rs) if (set.has(`${r.indicator_id}|${r.race_group}|${r.year}`)) already++; served.clearCache(); }
  const withVal = rows.filter((r) => r.value !== null); const sample = served.sample(withVal, 24, 99); let ok = 0; const bad = [];
  for (const r of sample) {
    const kind = r.indicator_id.startsWith('health.heart') ? 'heart' : 'stroke'; const sex = (r.indicator_id.match(/_(male|female)$/) || [])[0] || '';
    const ds = DS[`${kind}|${r.year}`]; const mid = Number(r.year.slice(0, 4)) + 1;
    const where = { locationabbr: 'NE', year: String(mid), stratification1: SEX[sex], stratification2: RACE[r.race_group] };
    if (r.geography_level === 'county') where.locationid = r.geography_id; else where.geographiclevel = 'State';
    const d = await http.get(`https://data.cdc.gov/resource/${ds}.json`, { params: { ...where, $limit: 5 }, noCache: true });
    const live = d[0] && d[0].data_value !== undefined ? Math.round(Number(d[0].data_value) * 10) / 10 : null;
    if (live === r.value) ok++; else bad.push([r.indicator_id, r.geography_id, r.race_group, r.year, r.value, live, d.length]);
  }
  const res = { rows: rows.length, dupKeys: dup, alreadyServed: already, with_value: withVal.length, suppressed: rows.length - withVal.length, live_ok: ok, live_n: sample.length, live_bad: bad };
  console.log(JSON.stringify(res)); fs.writeFileSync(path.join(OUT, '_validation.json'), JSON.stringify(res, null, 1));
})().catch((e) => { console.error(http.redact(e.message)); process.exit(1); });
