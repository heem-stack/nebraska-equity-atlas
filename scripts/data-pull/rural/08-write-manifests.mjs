#!/usr/bin/env node
// Writes scripts/data-pull/manifests/rural.json and rural_indicator_metadata.json (pattern of health_cdc_brfss*.json) from the staged files.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib/fetch.mjs';
import { IND } from './lib/indicators.mjs';
const DATA = path.join(ROOT, 'public', 'data');
const MAN = path.join(ROOT, 'scripts', 'data-pull', 'manifests');
const acsFiles = ['2010_2016', '2017_2024'].map((p) => [`geo_indicators_rural_pooled_acs5_${p}.json`, JSON.parse(fs.readFileSync(path.join(DATA, `geo_indicators_rural_pooled_acs5_${p}.json`), 'utf8'))]);
const acs = acsFiles.flatMap(([, r]) => r);
const dec = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_indicators_rural_pooled_dec.json'), 'utf8'));
const dir = { lower_is_better: 'lower_better', higher_is_better: 'higher_better', neutral: 'neutral' };
const POOLNOTE = 'POOLED AREA, not a local value: numerators and denominators are summed over the member counties (or census tracts) of a named pool defined in advance in geo_rural_classification.json; ACS margins of error are aggregated as the square root of the summed squared margins (Census zero-estimate rule: only the largest zero-MOE counts); percentages are never averaged.';
const meta = {};
for (const i of IND) {
  meta[`rural_pool_${i.id}`] = {
    label: i.label, domain: i.domain, unit: i.unit === 'percent' ? 'percent (0-100)' : 'count', kind: i.unit === 'percent' ? 'share' : 'count', decimals: i.unit === 'percent' ? 1 : 0,
    direction: dir[i.dir], comparableAcrossRaces: i.unit === 'percent',
    definition: `${i.label}. ${POOLNOTE} ACS 5-year race-iteration table ${i.table} (A-G race alone/two or more, H White alone non-Hispanic, I Hispanic or Latino; the all-race row uses the base table where one exists, otherwise the sum of the mutually exclusive race groups A-G).`,
    source: 'U.S. Census Bureau, American Community Survey 5-year estimates, aggregated by topic-rural-data', vintage: 'every ACS 5-year vintage 2006-2010 to 2020-2024 (tract pools from 2007-2011 to 2015-2019 on 2010-boundary tracts and 2016-2020 to 2020-2024 on 2020-boundary tracts; none for 2006-2010 (2000 tracts))',
    pooled: true, sub_topic: 'rural_urban_pooled', race_basis_note: 'White = non-Hispanic White alone; Hispanic or Latino can be of any race and overlaps the race-alone groups; never add Hispanic to the race groups.',
  };
}
const extra = {
  population_share_of_area: ["Group's share of the pooled area's population", 'neutral'],
  share_of_state_group: ["Share of the state's group population who live in the pooled area", 'neutral'],
};
for (const [id, [label, d]] of Object.entries(extra)) meta[`rural_pool_${id}`] = { label: `${label} (pooled area)`, domain: 'demographics', unit: 'percent (0-100)', kind: 'share', decimals: 1, direction: dir[`${d}`] || 'neutral', comparableAcrossRaces: false, definition: `${label}. ${POOLNOTE} ACS B01001 race-iteration population counts.`, source: 'U.S. Census Bureau, American Community Survey 5-year estimates, aggregated by topic-rural-data', vintage: '2006-2010 to 2020-2024', pooled: true, sub_topic: 'rural_urban_pooled' };
const decDef = { dec_population: ['Population, decennial Census count (pooled area)', 'count'], dec_population_share_of_area: ["Group's share of the pooled area's population, decennial Census (pooled area)", 'percent (0-100)'], dec_share_of_state_group: ["Share of the state's group population who live in the pooled area, decennial Census (pooled area)", 'percent (0-100)'] };
for (const [id, [label, unit]] of Object.entries(decDef)) meta[`rural_pool_${id}`] = { label, domain: 'demographics', unit, kind: unit === 'count' ? 'count' : 'share', decimals: unit === 'count' ? 0 : 1, direction: 'neutral', comparableAcrossRaces: false, definition: `${label}. ${POOLNOTE} Decennial Census 2010 (SF1 P3, P5) and 2020 (DHC P3, P5): race alone any ethnicity and Hispanic origin by race: exact counts (2020 subject to Census disclosure-avoidance noise).`, source: 'U.S. Census Bureau, 2010 Census Summary File 1 and 2020 Census Demographic and Housing Characteristics File', vintage: '2010, 2020', pooled: true, sub_topic: 'rural_urban_pooled' };
fs.writeFileSync(path.join(MAN, 'rural_indicator_metadata.json'), JSON.stringify(meta, null, 1));
const idsOf = (rows) => [...new Set(rows.map((r) => r.indicator_id))];
const manifest = {
  domain: 'rural', pulled_at: new Date().toISOString(), owner: 'topic-rural-data', staged_only: true,
  note: 'Phase 1 tranche B staging: not integrated. stat-datawriter merges at the phase boundary.',
  source: 'Census API (acs/acs5 race-iteration tables B01001A-I, B17001A-I, C27001A-I, C23002A-I, B25003A-I, C15002A-I, B28009A-I; 2020 DHC P3/P5) aggregated over pools in geo_rural_classification.json',
  classification_file: 'geo_rural_classification.json',
  file: {
    ...Object.fromEntries(acsFiles.map(([f, rows]) => [f, { rows: rows.length, indicator_ids: idsOf(rows).length, suppressed_rows: rows.filter((r) => r.suppressed).length, geography_level: 'region', years: [...new Set(rows.map((r) => r.year))].sort(), bytes: fs.statSync(path.join(DATA, f)).size }])),
    'geo_indicators_rural_pooled_dec.json': { rows: dec.length, indicator_ids: idsOf(dec).length, suppressed_rows: 0, geography_level: 'region', years: [2010, 2020] },
  },
  pools: 'see geo_rural_classification.json pools (17 pools: 12 county-based, 5 tract-based with 2010- and 2020-tract member lists)',
  identity_key: 'indicator_id, geography_id (rural_pool:<pool_key>), race_group, year',
  proposed_geography: { level: 'region', id_pattern: 'rural_pool:<pool_key>', note: 'lib/results-path.mjs classifyGeoLevel does not know level region yet: stat-datawriter/stat-ui decide (see topic-rural-data.md section Display proposal).' },
};
fs.writeFileSync(path.join(MAN, 'rural.json'), JSON.stringify(manifest, null, 1));
console.log('metadata ids', Object.keys(meta).length, 'manifest written');
