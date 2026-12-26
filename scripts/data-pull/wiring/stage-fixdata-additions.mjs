#!/usr/bin/env node
/**
 * stage-fixdata-additions.mjs -- stat-datawriter: turns the ADDITIVE stat-apidata FIXDATA packages into staged geo_indicators files
 * (the same files the generators would emit), so the normal intake (integrate-batch.mjs) registers and shards them.
 * Sources are copied under scripts/data-pull/fixdata/<pkg>.rows.json (reproducible, key-free public data); outputs are deterministic.
 *
 *   node scripts/data-pull/wiring/stage-fixdata-additions.mjs <fixdata-root> [pkg ...]
 *
 * Packages: nchs_cvd_county_missing (adds 558 county rows for existing ids), fbi_rate_covered_population (28 new `_covered_pop` ids),
 *           hmda_corrections (ADDITIONS only: rows_additions.json; the 25 replacements are fixes.json rules F289+).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DATA = path.join(ROOT, 'public', 'data');
const MAN = path.join(ROOT, 'scripts', 'data-pull', 'manifests');
const FIX = path.join(ROOT, 'scripts', 'data-pull', 'fixdata');
const [srcRoot, ...only] = process.argv.slice(2);
if (!srcRoot) { console.error('usage: stage-fixdata-additions.mjs <fixdata-root> [pkg...]'); process.exit(2); }
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
const key = (r) => [r.indicator_id, r.geography_level, r.geography_id, r.period ?? r.year, r.race_group].join('|');

function stage(pkg, outFile, rowsFile = 'rows.json', mapRow = (r) => ({ ...r })) {
  const rows = readJson(path.join(srcRoot, pkg, rowsFile));
  const seen = new Set();
  for (const r of rows) { const k = key(r); if (seen.has(k)) throw new Error(`${pkg}: duplicate key ${k}`); seen.add(k); }
  fs.mkdirSync(FIX, { recursive: true });
  fs.writeFileSync(path.join(FIX, `${pkg}.rows.json`), JSON.stringify(rows));
  const out = rows.map(mapRow);
  fs.writeFileSync(path.join(DATA, outFile), JSON.stringify(out));
  console.log(`${pkg}: ${out.length} rows -> public/data/${outFile}`);
  return out;
}

const want = (p) => !only.length || only.includes(p);

if (want('nchs_cvd_county_missing')) stage('nchs_cvd_county_missing', 'geo_indicators_health_nchs_cvd_county_missing_2022_2024.json', 'rows.json', (r) => ({ ...r, measure: r.measure ?? 'rate_per_100k' })); // the served NCHS rows carry measure 'rate_per_100k'; a blank measure would be a second measure of the same id

if (want('fbi_rate_covered_population')) {
  const rows = stage('fbi_rate_covered_population', 'geo_indicators_criminal_justice_fbi_cde_covered_pop_state_2010_2024.json');
  const base = readJson(path.join(MAN, 'justice_indicator_metadata.json'));
  const meta = {};
  for (const id of [...new Set(rows.map((r) => r.indicator_id))]) {
    const baseId = id.replace(/_covered_pop$/, '');
    const b = base[baseId];
    if (!b) throw new Error(`no base metadata for ${baseId}`);
    const sample = rows.find((r) => r.indicator_id === id);
    const label = `${sample.indicator.replace(/, covered-population basis$/, '')}, covered-population basis`;
    meta[id] = {
      indicator: label, label, domain: b.domain, unit: 'per_100k', scale: 'rate per 100,000', decimals: 1, direction: 'lower_is_better',
      definition: `${sample.indicator}. Arrests reported by the contributing agencies divided by the population those agencies cover (Census PEP state total x the FBI mean monthly "Percent of Population Coverage"), all races combined, Nebraska, ${sample.source.split(' + ')[0]}. The race-specific served rates keep the full-state population as denominator because the FBI publishes no population coverage by race, so do not compare this all-race rate with race-specific rates. Years 2021-2023 are suppressed because Omaha PD was not reporting.`,
      source: sample.source,
      race_basis: 'All races combined (FBI arrest race is not used). Numerator = the same race-attributed arrest count as the served rate for that year; only the denominator changes.',
      files: ['geo_indicators_criminal_justice_fbi_cde_covered_pop_state_2010_2024.json'],
    };
  }
  fs.writeFileSync(path.join(MAN, 'fbi_covered_pop_indicator_metadata.json'), JSON.stringify(meta, null, 1) + '\n');
  console.log(`fbi_rate_covered_population: ${Object.keys(meta).length} metadata entries -> manifests/fbi_covered_pop_indicator_metadata.json`);
}

if (want('hmda_corrections')) {
  const rows = stage('hmda_corrections', 'geo_indicators_housing_hmda_state_additions_2018_2025.json', 'rows_additions.json');
  const meta = {};
  for (const id of [...new Set(rows.map((r) => r.indicator_id))].filter((i) => /^economics\.hmda_home_purchase_denial_race_20(1\d|2[0-3])$/.test(i))) {
    const y = id.slice(-4);
    const label = `Home purchase loan denial rate, ${y} applications`; // a trailing '(year)' is stripped by the label normaliser: the year-split ids need a label that survives it
    meta[id] = {
      label, domain: 'housing', unit: 'percent_0_100', kind: 'share', decimals: 1, direction: 'lower_better', comparableAcrossRaces: true,
      definition: `Share of home-purchase loan applications decided in ${y} (originated or denied, approved-not-accepted excluded) that were denied, Nebraska, by applicant race (HMDA applicant race, any ethnicity; Hispanic is ethnicity of any race and overlaps the race rows, never sum). The all-applicant row is the source total, not a mean of the groups. Groups with fewer than 100 decided applications are suppressed.`,
      vintage: y, source: 'FFIEC / CFPB, Home Mortgage Disclosure Act (HMDA) data browser API',
      race_basis: 'alone_any_origin', race_basis_note: 'HMDA: applicant race as reported, ethnicity is a separate field (CFPB HMDA data browser)',
      files: ['geo_indicators_housing_hmda_state_additions_2018_2025.json'],
    };
  }
  fs.writeFileSync(path.join(MAN, 'hmda_additions_indicator_metadata.json'), JSON.stringify(meta, null, 1) + '\n');
  console.log(`hmda_corrections: ${Object.keys(meta).length} metadata entries -> manifests/hmda_additions_indicator_metadata.json`);
}
