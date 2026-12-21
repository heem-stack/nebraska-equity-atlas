// HUD Qualified Census Tracts (LIHTC section 42(d)(5)(B)) for Nebraska, 2025 and 2026 designations, via HUD's public ArcGIS REST service
// (services.arcgis.com/VTyQ9soqVukalItT; layers QUALIFIED_CENSUS_TRACTS = 2025 list, QUALIFIED_CENSUS_TRACTS_2026 = 2026 list). No key needed.
// Difficult Development Areas: checked -- HUD's DDA layers (ZCTA5-based) contain no Nebraska area (only a bogus Northern Mariana Islands ZCTA 69999), so none are emitted.
// Output rows (cache): HUDQCT_tract_<year>.json -> geo_indicators_housing_hud_qct_2025_2026.json via build-hde-outputs.mjs
// Indicators: hud_qct_designated (tract, value 1 = designated, unit 'flag'), hud_qct_tract_count (county, count of designated tracts).
import fs from 'node:fs';
import path from 'node:path';
import { ROWS_DIR } from '../_shared-hde/engine.mjs';
import { ROOT } from '../_shared-hde/census.mjs';

const BASE = 'https://services.arcgis.com/VTyQ9soqVukalItT/arcgis/rest/services';
const LAYERS = { 2025: 'QUALIFIED_CENSUS_TRACTS', 2026: 'QUALIFIED_CENSUS_TRACTS_2026' };
const pulledAt = new Date().toISOString();
const crosswalk = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_crosswalk.json'), 'utf8').replace(/^\uFEFF/, ''));
const tractSet = new Set(crosswalk.filter((r) => r.geography_type === 'tract').map((r) => r.geography_id));
const countyName = new Map(crosswalk.filter((r) => r.geography_type === 'county').map((r) => [r.geography_id, r.name]));

for (const [year, svc] of Object.entries(LAYERS)) {
  const url = `${BASE}/${svc}/FeatureServer/0/query?where=${encodeURIComponent("STATE='31'")}&outFields=GEOID,STATE,COUNTY,TRACT,NAME&returnGeometry=false&f=json&orderByFields=GEOID`;
  const res = await fetch(url, { headers: { 'User-Agent': 'nea-data-pull/1.0' } });
  const j = await res.json();
  if (!j.features) throw new Error('HUD QCT query failed: ' + JSON.stringify(j).slice(0, 200));
  const tracts = j.features.map((f) => f.attributes).filter((a) => a.GEOID && a.GEOID.startsWith('31'));
  const rows = [];
  const byCounty = {};
  let notInCrosswalk = 0;
  for (const a of tracts) {
    if (!tractSet.has(a.GEOID)) notInCrosswalk++;
    const county = '31' + a.COUNTY;
    byCounty[county] = (byCounty[county] ?? 0) + 1;
    rows.push({
      indicator_id: 'hud_qct_designated', domain: 'housing', geography_id: a.GEOID, geography_level: 'tract',
      geography_name: `${a.NAME}, ${countyName.get(county) ?? county}`, race_group: 'all', raceth_label: 'All', value: 1, unit: 'flag',
      year: Number(year), moe: null, suppressed: false, source: `HUD-QCT-${year}`,
    });
  }
  for (const [county, n] of Object.entries(byCounty)) {
    rows.push({
      indicator_id: 'hud_qct_tract_count', domain: 'housing', geography_id: county, geography_level: 'county',
      geography_name: countyName.get(county) ?? county, race_group: 'all', raceth_label: 'All', value: n, unit: 'count',
      year: Number(year), moe: null, suppressed: false, source: `HUD-QCT-${year}`,
    });
  }
  fs.writeFileSync(path.join(ROWS_DIR, `HUDQCT_tract_${year}.json`), JSON.stringify(rows));
  console.log(`HUD QCT ${year}: ${tracts.length} Nebraska tracts, ${Object.keys(byCounty).length} counties, ${notInCrosswalk} not in geo_crosswalk tract list; pulled_at ${pulledAt}`);
}
