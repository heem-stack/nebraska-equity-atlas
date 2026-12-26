'use strict';
const fs = require('fs'); const path = require('path'); const http = require('../lib/http.cjs');
const OUT = process.argv[2];
const rows = JSON.parse(fs.readFileSync(path.join(OUT, 'rows.json'), 'utf8'));
const legacy = JSON.parse(fs.readFileSync(path.join(http.ROOT, 'public/data/geo_indicators_health_nchs_mortality.json'), 'utf8').replace(/^\uFEFF/, ''));
const lk = new Map(legacy.map((r) => [`${r.indicator_id}|${r.geo_code_long}|${r.raceth}|${r.year}`, r]));
let eq = 0, ne = []; const rk = new Set();
for (const r of rows) { const k = `${r.indicator_id}|${r.geography_id}|${r.race_group}|${r.year}`; rk.add(k); const l = lk.get(k); if (l && l.value === r.value) eq++; else ne.push(k); }
console.log('rows', rows.length, 'equal to legacy file', eq, 'not', ne.length, 'legacy not in rows', [...lk.keys()].filter((k) => !rk.has(k)).length);
(async () => {
  // live re-query (noCache) for 14 spot values: county-specific query
  const spots = rows.filter((r) => r.value !== null).filter((_, i) => i % 29 === 0).slice(0, 14);
  let ok = 0; const log = [];
  for (const r of spots) {
    const ds = r.indicator_id.startsWith('health.heart') ? 'mri7-5jtw' : 'y5ii-knwc';
    const d = await http.get(`https://data.cdc.gov/resource/${ds}.json`, { params: { locationid: r.geography_id, stratification1: 'Overall', year: '2023', $limit: 50 }, noCache: true });
    const want = r.race_group === 'all' ? 'Overall' : r.race_group === 'white' ? 'White' : 'Black';
    const x = d.find((z) => z.stratification2 === want);
    const live = x ? Math.round(Number(x.data_value) * 10) / 10 : null;
    const pass = live === r.value; if (pass) ok++;
    log.push(`${r.geography_id} ${r.geography_name} ${r.indicator_id} ${r.race_group}: package ${r.value} live ${live} ${pass ? 'OK' : 'DIFF'}`);
  }
  console.log(log.join('\n')); console.log('live spot checks', ok + '/' + spots.length);
})().catch((e) => { console.error(http.redact(e.message)); process.exit(1); });
