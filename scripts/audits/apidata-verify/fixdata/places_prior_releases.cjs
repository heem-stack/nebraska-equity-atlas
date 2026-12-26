'use strict';
/** Packages places_county_prior_releases / places_place_prior_releases / places_zcta_tract_prior_releases:
 *  CDC PLACES crude-prevalence cells from the 2020-2024 releases (data years 2017-2022) that the site (2025 release only) does not serve.
 *  Usage: node places_prior_releases.cjs   (writes OUT_ROOT/<package>/rows.json,_stats.json). Keyless Socrata. */
const fs = require('fs'); const path = require('path');
const { http, served, OUT_ROOT, writePackage, countyNames } = require('./_common.cjs');
const SOC = 'https://data.cdc.gov/resource';
const REL = {
  county: { 2020: 'dv4u-3x3q', 2021: 'pqpp-u99h', 2022: 'duw2-7jbt', 2023: 'h3ej-a9ec', 2024: 'fu4u-a9bh', 2025: 'swc5-untb' },
  place: { 2020: 'q8xq-ygsk', 2021: 'q8ig-wwk9', 2022: 'epbn-9bv3', 2023: 'krqc-563j', 2024: 'sd8v-uq83', 2025: 'eav7-hnsx' },
  tract: { 2020: '4ai3-zynv', 2021: '373s-ayzu', 2022: 'nw2y-v4gm', 2023: 'em5e-5hvn', 2024: 'ai6z-tcin', 2025: 'cwsq-ngmh' },
  zcta: { 2020: 'fbbf-hgkc', 2021: 's85h-9xpy', 2022: 'gd4x-jyhw', 2023: '9umn-c3jf', 2024: '4r2x-hcfq', 2025: 'qnzd-25i4' },
};
const BRFSS_YEAR_NOTE = (rel) => `places_release_${rel}_estimates_not_comparable_to_other_releases`;
const reg = JSON.parse(fs.readFileSync(path.join(http.ROOT, 'public', 'data', 'indicator_registry.json'), 'utf8').replace(/^\uFEFF/, '')).indicators;
const regById = Array.isArray(reg) ? Object.fromEntries(reg.map((r) => [r.id, r])) : reg;
const placesIds = Object.keys(regById).filter((k) => /^places_.*_crude_pct$/.test(k));
const bridge = JSON.parse(fs.readFileSync(path.join(http.ROOT, 'public', 'data', 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, ''));
const fipsToShard = new Map(bridge.filter((b) => b.in_crosswalk).map((b) => [b.place_fips, b.crosswalk_id]));
const cw = JSON.parse(fs.readFileSync(path.join(http.ROOT, 'public', 'data', 'geo_crosswalk.json'), 'utf8').replace(/^\uFEFF/, ''));
const nameBy = { county: {}, place: {}, zcta: {}, tract: {} };
for (const r of cw) if (nameBy[r.geography_type]) nameBy[r.geography_type][r.geography_id] = r.name;
const cn = countyNames(); const countyByName = {}; for (const [id, n] of Object.entries(cn)) countyByName[n.replace(/ County, Nebraska$/, '').toLowerCase()] = id;

async function pull(level, rel) {
  const where = level === 'zcta' ? "(starts_with(locationname,'68') OR starts_with(locationname,'69'))" : "stateabbr='NE'";
  const d = await http.get(`${SOC}/${REL[level][rel]}.json`, { params: { $where: where, $limit: 50000, $order: ':id' } });
  return d.filter((x) => x.datavaluetypeid === 'CrdPrv' && x.data_value_unit === '%' && x.data_value !== undefined && x.data_value !== '');
}
function geoOf(level, x) {
  if (level === 'county') { if (x.locationid) return String(x.locationid); return countyByName[String(x.locationname).toLowerCase()] || null; }
  if (level === 'place') return fipsToShard.get(String(x.locationid)) || null;
  if (level === 'zcta') return String(x.locationname);
  return String(x.locationid);
}
(async () => {
  const stats = {}; const pkgRows = { county: [], place: [], zcta: [], tract: [] }; const skipped = {};
  const ledger = [];
  for (const level of ['county', 'place', 'zcta', 'tract']) {
    stats[level] = {};
    const cur = await pull(level, 2025);
    const have = new Set(cur.map((x) => `${x.measureid}|${geoOf(level, x)}|${x.year}`));
    const seen = new Set(have);
    for (const rel of [2024, 2023, 2022, 2021, 2020]) {
      // tract boundaries: 2024 and 2025 releases use 2020 census tracts (552 tracts); 2020-2023 releases use 2010 tracts (532)
      const data = await pull(level, rel);
      const s = (stats[level][rel] = { source_rows: data.length, added: 0, dup_of_newer: 0, no_served_id: 0, no_served_geo: 0, tract_2010_boundary: 0, years: {} });
      for (const x of data) {
        const iid = `places_${x.measureid.toLowerCase()}_crude_pct`;
        if (!regById[iid]) { s.no_served_id++; continue; }
        const gid = geoOf(level, x);
        if (!gid) { s.no_served_geo++; continue; }
        if (level === 'tract' && rel < 2024) { s.tract_2010_boundary++; continue; }
        const k = `${x.measureid}|${gid}|${x.year}`;
        if (seen.has(k)) { s.dup_of_newer++; continue; }
        if (!served.hasShard(level, gid)) { s.no_served_geo++; continue; }
        seen.add(k);
        const lo = Number(x.low_confidence_limit), hi = Number(x.high_confidence_limit);
        const moe = Number.isFinite(lo) && Number.isFinite(hi) ? Math.round(((hi - lo) / 2) * 1.645 / 1.96 * 100) / 100 : null;
        const flags = [BRFSS_YEAR_NOTE(rel)];
        if (level === 'zcta' && rel < 2024) flags.push('zcta_2010_vintage_possible_boundary_difference');
        const row = {
          indicator_id: iid, indicator: regById[iid].label, domain: 'health', geography_level: level, geography_id: gid,
          geography_name: nameBy[level][gid] || (level === 'tract' ? `Census Tract ${gid}` : gid),
          race_group: 'all', raceth_label: 'All', year: Number(x.year), period: String(x.year), value: Number(x.data_value), unit: 'percent_0_100',
          numerator: null, denominator: null, moe, suppressed: false, suppression_reason: null, quality_flag: flags.join(';'),
          source: `CDC PLACES ${rel} release (data.cdc.gov ${REL[level][rel]}), crude prevalence`, vintage: `PLACES ${rel} release (BRFSS ${x.year}); model-based small-area estimate`, pulled_by: 'stat-apidata-fixdata',
          ci_low: lo, ci_high: hi,
        };
        pkgRows[level].push(row); s.added++; s.years[x.year] = (s.years[x.year] || 0) + 1;
      }
    }
  }
  const mk = (name, levels, readme) => {
    const rows = levels.flatMap((l) => pkgRows[l]);
    rows.sort((a, b) => b.year - a.year || a.indicator_id.localeCompare(b.indicator_id) || a.geography_id.localeCompare(b.geography_id));
    const dir = writePackage(name, { 'rows.json': rows, '_stats.json': { rows: rows.length, by_level: Object.fromEntries(levels.map((l) => [l, pkgRows[l].length])), per_release: Object.fromEntries(levels.map((l) => [l, stats[l]])) } });
    const kb = Math.round(fs.statSync(path.join(dir, 'rows.json')).size / 1024);
    console.log(name, rows.length, 'rows', kb, 'KB');
    fs.writeFileSync(path.join(dir, '_kb.txt'), String(kb));
  };
  mk('places_county_prior_releases', ['county']);
  mk('places_place_prior_releases', ['place']);
  mk('places_zcta_tract_prior_releases', ['zcta', 'tract']);
  fs.writeFileSync(path.join(OUT_ROOT, '_places_stats.json'), JSON.stringify(stats, null, 1));
  console.log(JSON.stringify(stats.county), JSON.stringify(stats.tract));
})();
