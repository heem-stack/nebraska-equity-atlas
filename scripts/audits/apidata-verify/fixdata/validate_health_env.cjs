'use strict';
/** Validation for health_env packages: (a) no row already served, (b) schema, (c) >=20 values re-queried LIVE (noCache) from data.cdc.gov (PLACES). Usage: node validate_health_env.cjs <package> */
const fs = require('fs'); const path = require('path');
const { http, served, OUT_ROOT } = require('./_common.cjs');
const pkg = process.argv[2];
const rows = JSON.parse(fs.readFileSync(path.join(OUT_ROOT, pkg, 'rows.json'), 'utf8'));
const REQ = ['indicator_id', 'indicator', 'domain', 'geography_level', 'geography_id', 'geography_name', 'race_group', 'raceth_label', 'year', 'period', 'value', 'unit', 'numerator', 'denominator', 'moe', 'suppressed', 'suppression_reason', 'quality_flag', 'source', 'vintage', 'pulled_by'];
(async () => {
  let schemaBad = 0; for (const r of rows) for (const k of REQ) if (!(k in r)) { schemaBad++; break; }
  const dupKeys = new Set(); let dup = 0; for (const r of rows) { const k = `${r.indicator_id}|${r.geography_level}|${r.geography_id}|${r.race_group}|${r.year}`; if (dupKeys.has(k)) dup++; dupKeys.add(k); }
  // already served?
  const by = {}; for (const r of rows) (by[`${r.geography_level}/${r.geography_id}`] = by[`${r.geography_level}/${r.geography_id}`] || []).push(r);
  let alreadyServed = 0, missingShard = 0;
  for (const [k, rs] of Object.entries(by)) { const [l, id] = k.split('/'); const s = served.loadServed(l, id); if (!s) { missingShard++; continue; } const set = new Set(s.rows.map((x) => `${x.indicator_id}|${x.race}|${x.year}`)); for (const r of rs) if (set.has(`${r.indicator_id}|${r.race_group}|${r.year}`)) alreadyServed++; served.clearCache(); }
  console.log(pkg, 'rows', rows.length, 'schemaBad', schemaBad, 'dupKeys', dup, 'alreadyServed', alreadyServed, 'missingShard', missingShard);
  // live re-check
  const sample = served.sample(rows, 24, 4242); let ok = 0, bad = [];
  const DS = { county: { 2020: 'dv4u-3x3q', 2021: 'pqpp-u99h', 2022: 'duw2-7jbt', 2023: 'h3ej-a9ec', 2024: 'fu4u-a9bh' }, place: { 2020: 'q8xq-ygsk', 2021: 'q8ig-wwk9', 2022: 'epbn-9bv3', 2023: 'krqc-563j', 2024: 'sd8v-uq83' }, tract: { 2024: 'ai6z-tcin' }, zcta: { 2020: 'fbbf-hgkc', 2021: 's85h-9xpy', 2022: 'gd4x-jyhw', 2023: '9umn-c3jf', 2024: '4r2x-hcfq' } };
  const bridge = JSON.parse(fs.readFileSync(path.join(http.ROOT, 'public', 'data', 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, ''));
  const shardToFips = new Map(bridge.filter((b) => b.in_crosswalk).map((b) => [b.crosswalk_id, b.place_fips]));
  for (const r of sample) {
    const rel = Number((r.source.match(/(\d{4}) release/) || [])[1]); const ds = DS[r.geography_level][rel];
    const mid = r.indicator_id.replace(/^places_/, '').replace(/_crude_pct$/, '').toUpperCase();
    let geoClause;
    if (r.geography_level === 'county') geoClause = rel === 2020 ? `locationname='${r.geography_name.replace(/ County.*/, '')}'` : `locationid='${r.geography_id}'`;
    else if (r.geography_level === 'place') geoClause = `locationid='${shardToFips.get(r.geography_id)}'`;
    else if (r.geography_level === 'zcta') geoClause = `locationname='${r.geography_id}'`; else geoClause = `locationid='${r.geography_id}'`;
    const where = `stateabbr='NE' AND measureid='${mid}' AND year='${r.year}' AND datavaluetypeid='CrdPrv' AND ${geoClause}`;
    const w2 = r.geography_level === 'zcta' ? where.replace("stateabbr='NE' AND ", '') : where;
    const d = await http.get(`https://data.cdc.gov/resource/${ds}.json`, { params: { $where: w2, $limit: 5 }, noCache: true });
    const src = d[0] ? Number(d[0].data_value) : null;
    if (src !== null && Math.abs(src - r.value) < 1e-9) ok++; else bad.push({ id: r.indicator_id, geo: r.geography_id, year: r.year, pkg: r.value, live: src, rel });
  }
  console.log('live re-check', ok, '/', sample.length, 'bad', JSON.stringify(bad));
  fs.writeFileSync(path.join(OUT_ROOT, pkg, '_validation.json'), JSON.stringify({ rows: rows.length, schemaBad, dupKeys: dup, alreadyServed, missingShard, live_ok: ok, live_n: sample.length, live_bad: bad }, null, 1));
})();
