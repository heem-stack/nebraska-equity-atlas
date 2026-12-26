'use strict';
const http = require('../lib/http.cjs'); const served = require('../lib/served.cjs');
const SOC = 'https://data.cdc.gov/resource';
const REL = { county: { 2020: 'dv4u-3x3q', 2021: 'pqpp-u99h', 2022: 'duw2-7jbt', 2023: 'h3ej-a9ec', 2024: 'fu4u-a9bh', 2025: 'swc5-untb' },
  place: { 2020: 'q8xq-ygsk', 2021: 'q8ig-wwk9', 2022: 'epbn-9bv3', 2023: 'krqc-563j', 2024: 'sd8v-uq83', 2025: 'eav7-hnsx' },
  tract: { 2020: '4ai3-zynv', 2021: '373s-ayzu', 2022: 'nw2y-v4gm', 2023: 'em5e-5hvn', 2024: 'ai6z-tcin', 2025: 'cwsq-ngmh' },
  zcta: { 2020: 'fbbf-hgkc', 2021: 's85h-9xpy', 2022: 'gd4x-jyhw', 2023: '9umn-c3jf', 2024: '4r2x-hcfq', 2025: 'qnzd-25i4' } };
(async () => {
  const st = served.loadServed('county', '31055');
  const yrs = {}; for (const r of st.rows) if (/^places_/.test(r.indicator_id)) { yrs[r.year] = (yrs[r.year] || 0) + 1; }
  console.log('served county Douglas places years', yrs, 'ids', new Set(st.rows.filter((r) => /^places_/.test(r.indicator_id)).map((r) => r.indicator_id)).size);
  for (const lvl of ['county', 'place', 'tract', 'zcta']) for (const [rel, ds] of Object.entries(REL[lvl])) {
    const where = lvl === 'zcta' ? "(starts_with(locationname,'68') OR starts_with(locationname,'69'))" : "stateabbr='NE'";
    let d;
    try { d = await http.get(`${SOC}/${ds}.json`, { params: { $where: where, $limit: 50000 } }); } catch (e) { console.log(lvl, rel, ds, 'ERR', e.message.slice(0, 100)); continue; }
    const y = {}, vt = {}, ms = new Set(), geos = new Set();
    for (const x of d) { y[x.year] = (y[x.year] || 0) + 1; vt[x.datavaluetypeid] = (vt[x.datavaluetypeid] || 0) + 1; ms.add(x.measureid); geos.add(lvl === 'zcta' ? x.locationname : x.locationid); }
    console.log(lvl, rel, ds, 'rows', d.length, 'years', JSON.stringify(y), 'vt', JSON.stringify(vt), 'measures', ms.size, 'geos', geos.size, 'sample', [...geos].slice(0, 2).join(','));
  }
})();
