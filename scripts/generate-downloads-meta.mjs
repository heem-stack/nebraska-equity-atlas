/**
 * Generates public/data/downloads_meta.json for the /downloads page.
 * Run with: node scripts/generate-downloads-meta.mjs
 *
 * Reads all geo_indicators_*.json files, extracts indicator metadata (id, domain, rowCount),
 * and writes a lightweight JSON used by DownloadsClient on page load.
 * Domain-to-files mapping is also included so the client knows which files to fetch on export.
 */
import { readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const dataDir = join(root, 'public', 'data');

// Source files and their domain assignments (matches lib/data.ts getAllRaceRows)
const SOURCES = [
  { file: 'geo_indicators_health.json',                       domain: 'health', specialDomain: (r) => {
    if (r.indicator_id.startsWith('nea_housing_precarity')) return 'housing';
    if (r.indicator_id.startsWith('nea_poverty')) return 'social_justice';
    if (r.indicator_id.startsWith('nea_working_poor')) return 'economics';
    return 'health';
  }},
  { file: 'geo_indicators_housing.json',                      domain: 'housing' },
  { file: 'geo_indicators_education.json',                    domain: 'education' },
  { file: 'geo_indicators_other.json',                        domain: 'other' },
  { file: 'geo_indicators_economics__employment.json',        domain: 'economics' },
  { file: 'geo_indicators_economics__wages_median.json',      domain: 'economics' },
  { file: 'geo_indicators_economics__business_revenue.json',  domain: 'economics' },
  { file: 'geo_indicators_economics__job_growth.json',        domain: 'economics' },
  { file: 'geo_indicators_economics__occupational_segregation.json', domain: 'economics' },
  { file: 'geo_indicators_economics__wages_15_hr_min.json',   domain: 'economics' },
  { file: 'geo_indicators_zcta.json',                         domain: 'zcta' },
  { file: 'geo_indicators_social_justice.json',               domain: 'social_justice' },
  { file: 'geo_indicators_health_expanded.json',              domain: 'health' },
  { file: 'geo_indicators_education_kidscount.json',          domain: 'education' },
  { file: 'geo_indicators_criminal_justice.json',             domain: 'criminal_justice' },
  { file: 'geo_indicators_economics__full_coverage.json',     domain: 'economics' },
  { file: 'geo_indicators_housing_expanded.json',             domain: 'housing' },
  { file: 'geo_indicators_education_expanded.json',           domain: 'education' },
  { file: 'geo_indicators_economics__unbanked_households.json', domain: 'economics' },
  { file: 'geo_indicators_economics__snap_takeup.json',       domain: 'economics' },
  { file: 'geo_indicators_economics__quarterly_earnings_qwi.json', domain: 'economics' },
  { file: 'geo_indicators_demographics_part1.json',           domain: 'demographics' },
  { file: 'geo_indicators_demographics_part2.json',           domain: 'demographics' },
  { file: 'geo_indicators_demographics_part3.json',           domain: 'demographics' },
  { file: 'geo_indicators_social_justice_jj2025.json',        domain: 'social_justice' },
  { file: 'geo_indicators_health_wonder_mortality.json',      domain: 'health' },
  { file: 'geo_indicators_health_brfss.json',                 domain: 'health' },
  { file: 'geo_indicators_economics_commute_disability.json', domain: 'economics' },
];

console.log('Generating downloads metadata...');

const indicatorCounts = {}; // indicator_id -> { domain, count }
const domainFiles = {};      // domain -> ['/data/file.json', ...]
let totalRows = 0;

for (const src of SOURCES) {
  const path = join(dataDir, src.file);
  let rows;
  try {
    rows = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    console.warn(`  Skipping ${src.file}: ${e.message}`);
    continue;
  }
  if (!Array.isArray(rows)) {
    console.warn(`  Skipping ${src.file}: not an array`);
    continue;
  }

  totalRows += rows.length;
  console.log(`  ${src.file}: ${rows.length} rows`);

  for (const row of rows) {
    const id = row.indicator_id ?? row.indicator ?? 'unknown';
    const domain = src.specialDomain ? src.specialDomain(row) : src.domain;

    if (!indicatorCounts[id]) {
      indicatorCounts[id] = { domain, count: 0 };
    }
    indicatorCounts[id].count++;

    // Track which files belong to which domain
    if (!domainFiles[domain]) domainFiles[domain] = new Set();
    domainFiles[domain].add(`/data/${src.file}`);
  }
}

const indicators = Object.entries(indicatorCounts)
  .map(([id, { domain, count }]) => ({ id, domain, rowCount: count }))
  .sort((a, b) => a.id.localeCompare(b.id));

const domainFilesObj = {};
for (const [domain, files] of Object.entries(domainFiles)) {
  domainFilesObj[domain] = [...files];
}

const meta = {
  totalRows,
  totalIndicators: indicators.length,
  totalDomains: Object.keys(domainFiles).length,
  indicators,
  domainFiles: domainFilesObj,
};

const outPath = join(dataDir, 'downloads_meta.json');
writeFileSync(outPath, JSON.stringify(meta));
console.log(`\nWrote ${outPath}`);
console.log(`  ${totalRows.toLocaleString()} total rows`);
console.log(`  ${indicators.length} indicators`);
console.log(`  ${Object.keys(domainFiles).length} domains`);
