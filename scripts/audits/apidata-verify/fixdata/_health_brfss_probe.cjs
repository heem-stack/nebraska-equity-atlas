'use strict';
const http = require('../lib/http.cjs'); const served = require('../lib/served.cjs'); const fs = require('fs');
const SOC = 'https://data.cdc.gov/resource';
const BRACE = { 'overall': 'all', 'white, non-hispanic': 'white', 'black, non-hispanic': 'black', 'hispanic': 'hispanic', 'asian, non-hispanic': 'asian', 'american indian or alaskan native, non-hispanic': 'aian', 'native hawaiian or other pacific islander, non-hispanic': 'nhpi', 'multiracial, non-hispanic': 'multiracial', 'other, non-hispanic': 'other' };
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
(async () => {
  const out = []; let off = 0;
  for (;;) { const d = await http.get(`${SOC}/dttw-5yxu.json`, { params: { $where: "locationabbr='NE'", $limit: 50000, $offset: off, $order: 'year,topicid,questionid,responseid,breakoutid' } }); out.push(...d); off += 50000; if (d.length < 50000) break; }
  console.log('rows', out.length, 'years', [...new Set(out.map((x) => x.year))].sort().join(','));
  console.log('breakouts', [...new Set(out.map((x) => x.break_out_category + '/' + x.break_out))].join(' ; ').slice(0, 900));
  const idx = new Map();
  for (const x of out) { const race = BRACE[String(x.break_out).toLowerCase()]; if (!race) continue; const iid = `brfss_q.${slug(x.questionid)}` + (String(x.response).toLowerCase() === 'yes' ? '' : '.' + slug(x.response).slice(0, 40)); idx.set(`${iid}|${x.year}|${race}`, x); }
  const st = served.loadServed('state', '31'); const rows = st.rows.filter((r) => r.indicator_id.startsWith('brfss_q.'));
  const ids = new Set(rows.map((r) => r.indicator_id));
  const servedKeys = new Set(rows.map((r) => `${r.indicator_id}|${r.year}|${r.race}`));
  const byId = {}; let miss = 0, missVal = 0;
  for (const [k, x] of idx) { const iid = k.split('|')[0]; if (!ids.has(iid)) continue; if (!servedKeys.has(k)) { miss++; const has = x.data_value !== undefined && x.data_value !== ''; if (has) missVal++; const o = (byId[iid] = byId[iid] || { n: 0, nv: 0, yrs: new Set() }); o.n++; if (has) o.nv++; o.yrs.add(x.year); } }
  console.log('source cells for served ids', [...idx.keys()].filter((k) => ids.has(k.split('|')[0])).length, 'not served', miss, 'with value', missVal);
  console.log(Object.entries(byId).slice(0, 15).map(([k, v]) => k + ':' + v.n + '/' + v.nv + ':' + [...v.yrs].join(',')).join('\n'));
  // source question ids not served at all
  const srcIds = {}; for (const [k, x] of idx) { const iid = k.split('|')[0]; if (!ids.has(iid)) { const o = (srcIds[iid] = srcIds[iid] || { n: 0, nv: 0, q: x.question, yrs: new Set() }); o.n++; if (x.data_value) o.nv++; o.yrs.add(x.year); } }
  console.log('source ids not served:', Object.keys(srcIds).length);
  console.log(Object.entries(srcIds).slice(0, 20).map(([k, v]) => `${k} n=${v.n} nv=${v.nv} yrs=${[...v.yrs].join(',')} ${v.q.slice(0, 50)}`).join('\n'));
  // years served for ids
  const sy = {}; for (const r of rows) (sy[r.year] = sy[r.year] || 0, sy[r.year]++);
  console.log('served years', JSON.stringify(sy));
})();
