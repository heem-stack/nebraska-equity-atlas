'use strict';
/** Package places_500cities_omaha_lincoln: CDC 500 Cities (2016-2019 releases, BRFSS data years 2013-2017) city-level crude prevalence for Omaha and Lincoln (the only Nebraska 500 Cities cities),
 *  for the places_*_crude_pct ids, keys not already in the served 2025 release or in places_place_prior_releases. Keyless Socrata. */
const fs = require('fs'); const path = require('path');
const { http, served, OUT_ROOT, writePackage } = require('./_common.cjs');
const REL = { 2019: '6vp6-wxuq', 2018: 'rja3-32tc', 2017: 'vurf-k5wr', 2016: '9z78-nsfp' };
const reg = JSON.parse(fs.readFileSync(path.join(http.ROOT, 'public/data/indicator_registry.json'), 'utf8').replace(/^\uFEFF/, '')).indicators;
const regById = Array.isArray(reg) ? Object.fromEntries(reg.map((r) => [r.id, r])) : reg;
const GEO = { '3137000': ['city_omaha', 'Omaha'], '3128000': ['city_lincoln', 'Lincoln'] };
(async () => {
  const have = new Set();
  for (const gid of ['city_omaha', 'city_lincoln']) for (const r of served.loadServed('place', gid).rows) have.add(`${r.indicator_id}|${gid}|${r.year}`);
  const prior = JSON.parse(fs.readFileSync(path.join(OUT_ROOT, 'places_place_prior_releases', 'rows.json'), 'utf8'));
  for (const r of prior) if (GEO && (r.geography_id === 'city_omaha' || r.geography_id === 'city_lincoln')) have.add(`${r.indicator_id}|${r.geography_id}|${r.year}`);
  const rows = []; const stats = {}; const unserved = new Set(); const names = {};
  for (const rel of [2019, 2018, 2017, 2016]) {
    const d = await http.get(`https://data.cdc.gov/resource/${REL[rel]}.json`, { params: { $where: "stateabbr='NE' AND geographiclevel='City' AND datavaluetypeid='CrdPrv'", $limit: 50000 } });
    stats[rel] = { source_rows: d.length, added: 0, dup: 0 };
    for (const x of d) {
      const iid = `places_${x.measureid.toLowerCase()}_crude_pct`; if (!regById[iid]) { unserved.add(x.measureid); continue; }
      const g = GEO[x.cityfips]; if (!g) continue;
      const k = `${iid}|${g[0]}|${x.year}`; if (have.has(k)) { stats[rel].dup++; continue; } have.add(k);
      const lo = Number(x.low_confidence_limit), hi = Number(x.high_confidence_limit);
      rows.push({ indicator_id: iid, indicator: regById[iid].label, domain: 'health', geography_level: 'place', geography_id: g[0], geography_name: g[1], race_group: 'all', raceth_label: 'All', year: Number(x.year), period: String(x.year),
        value: Number(x.data_value), unit: 'percent_0_100', numerator: null, denominator: null, moe: Number.isFinite(lo) && Number.isFinite(hi) ? Math.round(((hi - lo) / 2) * 1.645 / 1.96 * 100) / 100 : null,
        suppressed: false, suppression_reason: null, quality_flag: `cdc_500_cities_${rel}_release_estimates_not_comparable_to_places_releases;city_level_only`, source: `CDC 500 Cities ${rel} release (data.cdc.gov ${REL[rel]}), crude prevalence`,
        vintage: `500 Cities ${rel} release (BRFSS ${x.year}); model-based small-area estimate`, pulled_by: 'stat-apidata-fixdata', ci_low: lo, ci_high: hi });
      stats[rel].added++;
    }
  }
  rows.sort((a, b) => b.year - a.year || a.indicator_id.localeCompare(b.indicator_id) || a.geography_id.localeCompare(b.geography_id));
  const by = {}; for (const r of rows) by[r.year] = (by[r.year] || 0) + 1;
  writePackage('places_500cities_omaha_lincoln', { 'rows.json': rows, '_stats.json': { rows: rows.length, by_year: by, per_release: stats, source_measureids_without_served_id: [...unserved] } });
  console.log(rows.length, JSON.stringify(by), JSON.stringify(stats), [...unserved].join(','));
})();
