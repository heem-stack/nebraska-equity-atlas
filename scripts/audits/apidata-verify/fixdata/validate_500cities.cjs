'use strict';
const fs = require('fs'); const path = require('path'); const { http, served, OUT_ROOT } = require('./_common.cjs');
const OUT = path.join(OUT_ROOT, 'places_500cities_omaha_lincoln'); const rows = JSON.parse(fs.readFileSync(path.join(OUT, 'rows.json'), 'utf8'));
const REL = { 2019: '6vp6-wxuq', 2018: 'rja3-32tc', 2017: 'vurf-k5wr', 2016: '9z78-nsfp' }; const FIPS = { city_omaha: '3137000', city_lincoln: '3128000' };
(async () => {
  const keys = new Set(rows.map((r) => `${r.indicator_id}|${r.geography_id}|${r.year}`)); let already = 0;
  for (const gid of ['city_omaha', 'city_lincoln']) { const set = new Set(served.loadServed('place', gid).rows.map((x) => `${x.indicator_id}|${x.year}`)); for (const r of rows) if (r.geography_id === gid && set.has(`${r.indicator_id}|${r.year}`)) already++; }
  const sample = served.sample(rows, 20, 5); let ok = 0; const bad = [];
  for (const r of sample) {
    const rel = Number(r.source.match(/(\d{4}) release/)[1]); const mid = r.indicator_id.replace(/^places_/, '').replace(/_crude_pct$/, '').toUpperCase();
    const d = await http.get(`https://data.cdc.gov/resource/${REL[rel]}.json`, { params: { cityfips: FIPS[r.geography_id], measureid: mid, year: String(r.year), geographiclevel: 'City', datavaluetypeid: 'CrdPrv', $limit: 3 }, noCache: true });
    const live = d[0] ? Number(d[0].data_value) : null; if (live === r.value) ok++; else bad.push([r.indicator_id, r.geography_id, r.year, r.value, live]);
  }
  const res = { rows: rows.length, dupKeys: rows.length - keys.size, alreadyServed: already, live_ok: ok, live_n: sample.length, live_bad: bad };
  console.log(JSON.stringify(res)); fs.writeFileSync(path.join(OUT, '_validation.json'), JSON.stringify(res, null, 1));
})();
