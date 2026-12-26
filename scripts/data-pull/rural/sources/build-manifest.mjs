#!/usr/bin/env node
// Writes scripts/data-pull/manifests/rural_sources.json and rural_sources_indicator_metadata.json from the staged files (counts computed).
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../lib/fetch.mjs';
const FILES = {
  'geo_indicators_rural_nass_census_ag_2007_2022.json': { source: 'https://www.nass.usda.gov/sites/default/files/datasets/qs.census2022 / 2017 / 2012 / 2007 .txt.gz (open QuickStats bulk files)', script: 'scripts/data-pull/rural/sources/nass_census_ag.py' },
  'geo_indicators_rural_usaspending_rd_county_2010_2025.json': { source: 'https://api.usaspending.gov/api/v2/search/spending_by_category/county/ (open API, no key)', script: 'scripts/data-pull/rural/sources/usaspending-rd.mjs' },
  'geo_indicators_rural_ers_atlas_county_2010_2021.json': { source: 'https://www.ers.usda.gov/media/5776/download-the-data-in-csv.zip (USDA ERS Atlas, 2024 release)', script: 'scripts/data-pull/rural/sources/ers_atlas.py' },
  'geo_indicators_rural_ccd_locale_county_2010_2024.json': { source: 'https://educationdata.urban.org/api/v1/schools/ccd/ (NCES CCD via Urban Institute Education Data Portal, open, no key)', script: 'scripts/data-pull/rural/sources/ccd-locale.mjs' },
};
FILES['geo_indicators_rural_fcc_area_table_county_2016_2021.json'] = { source: 'https://opendata.fcc.gov/resource/<dataset>.json (FCC Form 477 Area Tables, Socrata, public domain; datasets listed in reports/fcc-area-table-build.json)', script: 'scripts/data-pull/rural/sources/fcc_area_table.mjs' };
FILES['geo_indicators_rural_fcc_area_table_pooled_2016_2021.json'] = { source: 'same as the county file, summed over the pools of geo_rural_classification.json (county pools)', script: 'scripts/data-pull/rural/sources/fcc_area_table.mjs' };
const META = {
  fcc: { kind: 'count', race_basis: 'No race detail: the FCC Area Table counts all residents (race_group all).', comparableAcrossRaces: false, reliability: 'Complete tabulation of Census population estimates by provider-reported availability: no sampling error and no margin of error published. Availability is reported by providers per census block (overstates coverage); it is not subscription or adoption. Population base is the Census estimate of the period apportioned to blocks (2010 SF-1 for the urban/rural split), not the 2010 count. Series ends June 2021: the successor National Broadband Map is restricted.' },
  nass: { kind: 'count', race_basis: 'NASS Census of Agriculture. 2017 and 2022 (PRODUCERS, up to 4 per farm): race alone or in combination, Hispanic origin reported separately; producers may appear in several race rows and in the Hispanic row. 2007 and 2012 (OPERATORS, up to 3 per farm; separate indicator ids, not a continuous series with producers): single race alone plus a MULTI-RACE row (mutually exclusive), Hispanic separate and overlapping; only counties with a row are published. Never sum rows. White is NOT non-Hispanic.', comparableAcrossRaces: false, reliability: 'cv_pct (NASS coefficient of variation, percent) carried; se derived = value*cv/100 where CV is numeric; (D) withheld -> null + reason; absent county rows = not published (not zero).' },
  usas: { kind: 'amount', race_basis: 'No race of recipient is published: all recipients combined (race_group all).', comparableAcrossRaces: false, reliability: 'Administrative award records (exact dollars as reported); net of de-obligations, can be negative; counties with no award in a fiscal year have no row.' },
  ers: { kind: 'count', race_basis: 'Population counts: non-Hispanic White, Black, AIAN, Asian alone, Hispanic any race, multiple race (non-Hispanic), 2020 Census. Veterans shares: ACS 2017-21 groups Black alone / non-Hispanic White alone / Hispanic / other or two or more.', comparableAcrossRaces: false, reliability: '2020 counts are exact (decennial). ACS-based shares have no margin of error in the ERS file: reliability unknown.' },
  ccd: { kind: 'count', race_basis: 'CCD school race categories (Hispanic of any race; other categories non-Hispanic); sums of school counts by NCES locale group.', comparableAcrossRaces: false, reliability: 'Administrative counts. Cells where some schools report no race count are lower bounds (caveat field); n_schools and n_schools_missing carried.' },
};
const unitDec = { count: 0, usd: 0, percent: 1, rate: 1 };
// Registry unit standard (scripts/data-quality/standard.mjs) has no 'acres'/'per_1000': acres are a 'count' (unit_label keeps the true unit), ERS per-1,000 rates are unit 'rate' with per text.
import { normalize } from './normalize-staged.mjs';
console.log('normalize', JSON.stringify(normalize()));
// Signed series (gate VALUE_RANGE/UNIT_MISMATCH): legitimate negatives (rates of decline, de-obligations) and percent change above 100.
const SIGNED = new Set(['rural_ers_population_change_2010_2020', 'rural_ers_net_migration_rate_2010_2019', 'rural_ers_natural_change_rate_2010_2019', ...['rbcs', 'rhs', 'rus'].flatMap((a) => ['grants', 'loans'].map((c) => `rural_usaspending_${a}_${c}`))]);
const manifest = { domain: 'rural_sources', pulled_at: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), owner: 'topic-rural-data', note: 'Staged only; integration (registry, shards) is done by stat-datawriter. Pooled/rural-vs-urban series are in the parent rural.json manifest.', file: {} };
const meta = {};
for (const [f, info] of Object.entries(FILES)) {
  const rows = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data', f), 'utf8'));
  const ids = {};
  for (const r of rows) { const e = (ids[r.indicator_id] ??= { rows: 0, races: new Set(), years: new Set(), levels: new Set(), suppressed: 0, label: r.indicator ?? r.label, unit: r.unit, domain: r.domain, source: r.source }); e.rows++; e.races.add(r.race_group); e.years.add(r.year); e.levels.add(r.geography_level); if (r.suppressed) e.suppressed++; }
  manifest.file[f] = { rows: rows.length, indicator_ids: Object.keys(ids).length, suppressed_rows: rows.filter((r) => r.suppressed).length, source: info.source, script: info.script };
  const fam = f.includes('fcc') ? 'fcc' : f.includes('nass') ? 'nass' : f.includes('usaspending') ? 'usas' : f.includes('ers_atlas') ? 'ers' : 'ccd';
  for (const [id, e] of Object.entries(ids)) {
    meta[id] = { label: String(e.label).replace(/ \(Census of Agriculture\)$/, ''), domain: e.domain, unit: e.unit, kind: e.unit === 'percent' || e.unit === 'rate' ? 'rate' : META[fam].kind, decimals: unitDec[e.unit] ?? 0, ...(e.unit === 'rate' ? { per: 'per 1,000' } : {}), ...(/acres/.test(id) || /acres/i.test(e.label) ? { unit_label: 'acres' } : {}), direction: 'neutral', comparableAcrossRaces: META[fam].comparableAcrossRaces,
      definition: `${e.label}. Geography: ${[...e.levels].join(', ')}; years ${[...e.years].sort().join(', ')}; race groups ${[...e.races].sort().join(', ')}. ${META[fam].race_basis}`,
      source: e.source, vintage: [...e.years].sort()[0] + (e.years.size > 1 ? '-' + [...e.years].sort().pop() : ''), race_basis: META[fam].race_basis, reliability_note: META[fam].reliability, pooled: false, sub_topic: 'rural', ...(SIGNED.has(id) ? { signed: true } : {}) };
    if (SIGNED.has(id)) meta[id].definition += id.startsWith('rural_usaspending') ? ' Signed: negative values are net de-obligations (an award reduced after it was obligated), so a county-year total can be below zero.' : ' Signed: negative values are real declines (population change, net migration or natural change); population change above 100 percent is real growth (small counties).';
    // precision_basis (vocabulary moe|se|counts|exact_count|modeled|source_publishes_none) for the ids topic-reliability's sheet does not cover;
    // ids on that sheet (NASS 11, RBCS/RHS/RUS grants+loans except rbcs_loans, ERS population_2020/population_change/veterans_race_share) are left to it.
    const pb = id === 'rural_usaspending_rbcs_loans' ? 'exact_count' // administrative award records, exact dollars; no sample
      : /^rural_ccd_enrollment_/.test(id) ? 'exact_count' // administrative school counts (lower bounds where some schools report no race count: see reliability_note)
      : /^rural_fcc_pop_/.test(id) ? 'exact_count' // complete tabulation of block population, no sampling
      : /^rural_fcc_/.test(id) ? 'source_publishes_none' // provider-reported availability (not adoption); FCC publishes no precision
      : /^rural_ers_(veterans_count|emp_share_)/.test(id) ? 'source_publishes_none' // ACS-derived; ERS atlas carries no margin of error
      : /^rural_ers_(net_migration|natural_change)_rate/.test(id) ? 'source_publishes_none' // Census population-estimates components; ERS publishes no precision
      : undefined;
    if (pb) meta[id].precision_basis = pb;
    if (/^rural_fcc_.*share_100_10/.test(id) || id === 'rural_fcc_no_provider_100_10_rural_part') meta[id].definition += ' Definition is identical in all ten FCC releases (tech all-terrestrial, 100 Mbps download tier, same block population apportionment); the large fall over 2016-2021 is real build-out of 100/10 service, not a break in the series.';
  }
}
fs.writeFileSync(path.join(ROOT, 'scripts/data-pull/manifests/rural_sources.json'), JSON.stringify(manifest, null, 1));
fs.writeFileSync(path.join(ROOT, 'scripts/data-pull/manifests/rural_sources_indicator_metadata.json'), JSON.stringify(meta, null, 1));
console.log(Object.keys(meta).length, 'indicator ids; rows', Object.values(manifest.file).reduce((a, x) => a + x.rows, 0));
