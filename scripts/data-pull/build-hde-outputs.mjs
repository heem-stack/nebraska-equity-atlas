// Assemble cached per-table rows into the public/data/geo_indicators_<domain>_<source>_<vintage>.json files
// (housing + demographics + education gap fill) and write the provenance manifests.
// Additive only: refuses to overwrite any file in public/data that this script did not create (checked via manifest).
// Usage: node scripts/data-pull/build-hde-outputs.mjs
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, OUT_DIR } from './_shared-hde/census.mjs';
import { ROWS_DIR } from './_shared-hde/engine.mjs';
import { CATALOG, LETTERS } from './_shared-hde/catalog.mjs';
import { META, DECIMALS } from './_shared-hde/meta.mjs';

const bridge = JSON.parse(fs.readFileSync(path.join(OUT_DIR, 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, ''));
const bridgeByFips = new Map(bridge.map((b) => [b.place_fips, b]));
const unmappedPlaces = new Map();
const droppedPlaces = new Map();

const MANIFEST_DIR = path.join(ROOT, 'scripts', 'data-pull', 'manifests');
fs.mkdirSync(MANIFEST_DIR, { recursive: true });
const PULLED_AT = new Date().toISOString();

const domainOfTable = Object.fromEntries(CATALOG.map((c) => [c.table, c.domain]));
domainOfTable.DECPL = 'demographics';
domainOfTable.PEP = 'demographics';
domainOfTable.HUDQCT = 'housing';
domainOfTable.DHC = 'housing';
domainOfTable.HMDA = 'housing';
domainOfTable.CCD = 'education';
domainOfTable.SPP = 'housing'; // per-row domain wins for SPP (housing + education indicators)

// file plan: [domain, outFileName, predicate(row, rowsFileInfo)]
const FILES = {};
function add(domain, name, row) {
  const key = `${domain}|${name}`;
  (FILES[key] ??= []).push(row);
}

const statusLog = [];
for (const f of fs.readdirSync(ROWS_DIR).sort()) {
  const m = f.match(/^(A1)?([A-Z][A-Z0-9]+)_(state|county|place|zcta|tract)_(\d{4}|change|all)\.json$/);
  if (!m) continue;
  const [, a1, tbl, geo, yr] = m;
  const domain = domainOfTable[tbl];
  if (!domain) continue;
  const rows = JSON.parse(fs.readFileSync(path.join(ROWS_DIR, f), 'utf8'));
  statusLog.push({ file: f, rows: rows.length });
  if (!rows.length) continue;
  for (const r of rows) {
    let name;
    const dom = tbl === 'SPP' ? r.domain : domain;
    if (tbl === 'SPP') name = `acs1_profile_s0201_${dom}`;
    else if (tbl === 'DHC') name = 'dec_dhc2020_tenure';
    else if (tbl === 'HMDA') name = 'hmda_mortgage_2018_2025';
    else if (tbl === 'CCD') name = geo === 'state' || geo === 'county' ? 'ccd_enrollment_statecounty' : `ccd_enrollment_${geo}`;
    else if (a1) name = (geo === 'place') ? 'acs1_place' : 'acs1_statecounty';
    else if (tbl === 'DECPL') name = 'dec_pl94171_2010_2020';
    else if (tbl === 'PEP') name = 'pep_v2025_2020_2025';
    else if (tbl === 'HUDQCT') name = 'hud_qct_2025_2026';
    else if (geo === 'state' || geo === 'county') name = r.year <= 2013 ? 'acs5_statecounty_2009_2013' : r.year <= 2018 ? 'acs5_statecounty_2014_2018' : 'acs5_statecounty_2019_2024'; // split so every file stays well under Cloudflare Pages' 25 MiB per-file limit
    else if (geo === 'place') name = `acs5_place_${r.year}`;
    else if (geo === 'zcta') name = (tbl === 'B25140') ? `acs5_costburden_zcta_${r.year}` : `acs5_zcta_${r.year}`; // cost-burden-by-race split out to keep each file well under 25 MiB
    else if (geo === 'tract') {
      // every vintage is carried; the tract GEOIDs are the ones the Census API published for that vintage, tagged with the boundary set they belong to
      name = `acs5_tract_${r.year}`;
    }
    // ---- normalize row for the data standard / wiring conventions ----
    if (geo === 'tract') r.tract_boundaries = (tbl === 'DHC' || (tbl === 'DECPL' && r.year >= 2020)) ? '2020' : tbl === 'DECPL' ? '2010' : r.year <= 2009 ? '2000' : r.year <= 2019 ? '2010' : '2020'; // verified against the API: ACS 5-year vintage 2009 returns 2000-boundary tracts (503), vintages 2010-2019 return the 532 2010-boundary tracts, 2020+ return the 553 2020-boundary tracts; decennial = its own census year
    delete r.numerator;
    delete r.source;
    if (a1 && /^acs5_/.test(r.indicator_id)) r.indicator_id = r.indicator_id.replace(/^acs5_/, 'acs1_'); // provenance (source/table/vintage/pulled-at) lives in the manifest; keeps rows small
    if (r.geography_level === 'zcta') delete r.geography_name; // derivable: 'ZCTA5 <id>'
    if (!r.indicator) r.indicator = META[r.indicator_id]?.name ?? r.indicator_id;
    if (r.geography_level === 'place' && r.year <= 2013 && !a1 && tbl !== 'DECPL' && tbl !== 'PEP' && tbl !== 'CCD' && tbl !== 'DHC') {
      // vintages 2009-2013 (new, unregistered files): a vintage-only place code that the bridge knows under another code is mapped (vintage code kept in
      // vintage_place_code); a place that exists only in an old vintage and is not in the bridge is dropped and listed in manifest.dropped_places (data-gap-wiring decision)
      const ALIAS = { '3124055': '3124005' };
      if (ALIAS[r.geography_id]) { r.vintage_place_code = r.geography_id; r.geography_id = ALIAS[r.geography_id]; }
      else if (!bridgeByFips.has(r.geography_id)) { const d = droppedPlaces.get(r.geography_id) ?? { place_fips: r.geography_id, name: r.geography_name, years: new Set(), rows: 0 }; d.years.add(r.year); d.rows++; droppedPlaces.set(r.geography_id, d); continue; }
    }
    if (r.geography_level === 'place') {
      const b = bridgeByFips.get(r.geography_id);
      r.place_fips = r.geography_id;
      if (b) r.geography_id = b.city_id;
      else { r.geography_id = 'City:' + r.geography_name; unmappedPlaces.set(r.place_fips, r.geography_name); }
    }
    add(dom, name, r);
  }
}

const idKey = (r) => [r.indicator_id, r.geography_level, r.geography_id, r.race_group, r.year].join('|');
const ORDER = ['indicator_id', 'indicator', 'domain', 'geography_id', 'place_fips', 'geography_level', 'geography_name', 'race_group', 'raceth_label', 'value', 'unit', 'year', 'moe', 'denominator', 'suppressed', 'suppression_reason', 'low_reliability', 'tract_boundaries', 'vintage_place_code'];
const ordered = (r) => { const o = {}; for (const k of ORDER) if (r[k] !== undefined) o[k] = r[k]; for (const k of Object.keys(r)) if (!(k in o) && !k.startsWith('__')) o[k] = r[k]; return o; };
const written = [];
// size guard: every output stays under 20 MiB (Cloudflare Pages caps a file at 25 MiB). Oversized file keys are split by indicator id into _p1.._pN.
const LIMIT = 20 * 1048576;
const PREV_FILES = new Set(fs.readdirSync(OUT_DIR).filter((f) => /^geo_indicators_(housing|demographics|education)_/.test(f))); // the LIVE files are the truth for the sticky single/split decision
const UNITS = [];
for (const [key, rows] of Object.entries(FILES)) {
  const [domain, name] = key.split('|');
  rows.sort((a, b) => idKey(a).localeCompare(idKey(b)));
  const sizes = rows.map((r) => JSON.stringify(ordered(r)).length + 2);
  const total = sizes.reduce((a, b) => a + b, 0);
  // registered-file freeze: the single-file / split decision of the previous manifest is sticky so no registered name changes.
  // A file that was single stays single while it is under 24 MiB (Cloudflare Pages caps a file at 25 MiB); a file that was split stays split (_p1.._pN).
  const prevSingle = PREV_FILES.has(`geo_indicators_${domain}_${name}.json`);
  const prevSplit = PREV_FILES.has(`geo_indicators_${domain}_${name}_p1.json`);
  if (prevSingle && total <= 24 * 1048576) { UNITS.push([domain, name, rows]); continue; }
  if (!prevSplit && total <= LIMIT) { UNITS.push([domain, name, rows]); continue; }
  const groups = new Map();
  rows.forEach((r, i) => { const g = groups.get(r.indicator_id) ?? { rows: [], b: 0 }; g.rows.push(r); g.b += sizes[i]; groups.set(r.indicator_id, g); });
  let part = [], pb = 0, n = 1;
  for (const [, g] of [...groups].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (pb + g.b > LIMIT && part.length) { UNITS.push([domain, `${name}_p${n++}`, part]); part = []; pb = 0; }
    part.push(...g.rows); pb += g.b;
  }
  if (part.length) UNITS.push([domain, `${name}_p${n}`, part]);
}
for (const [domain, name, rows] of UNITS) {
  const file = `geo_indicators_${domain}_${name}.json`;
  const target = path.join(OUT_DIR, file);
  // additive guard: only overwrite files that an earlier run of this script created
  if (fs.existsSync(target)) {
    const mf = path.join(MANIFEST_DIR, 'housing_demographics_education.json');
    const prev = fs.existsSync(mf) ? JSON.parse(fs.readFileSync(mf, 'utf8')) : null;
    if (!/^geo_indicators_(housing|demographics|education)_(acs5|acs1|dec_|hmda|pep_|hud_|ccd_)/.test(file) && (!prev || !prev.outputs?.some((o) => o.file === file))) throw new Error(`refusing to overwrite pre-existing ${file}`);
  }
  const body = '[\n' + rows.map((r) => JSON.stringify(ordered(r))).join(',\n') + '\n]\n';
  // idempotent: leave byte-identical files untouched so file mtimes (and the shard-staleness check) do not churn
  // HDE_STAGE=<dir>: write only the files whose content differs into <dir> (temp name, then rename) and leave public/data untouched;
  // a separate step swaps them in atomically when data-gap-wiring gives the go. Without HDE_STAGE the file is written in place (atomic temp + rename).
  if (!(fs.existsSync(target) && fs.readFileSync(target, 'utf8') === body)) {
    const destDir = process.env.HDE_STAGE ? process.env.HDE_STAGE : OUT_DIR;
    fs.mkdirSync(destDir, { recursive: true });
    const dest = path.join(destDir, file); const tmp = dest + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, body); fs.renameSync(tmp, dest);
    if (process.env.HDE_STAGE) console.log('STAGED', file);
  }
  const levels = {}, years = new Set(), inds = new Set(), races = new Set();
  for (const r of rows) { levels[r.geography_level] = (levels[r.geography_level] ?? 0) + 1; years.add(r.year); inds.add(r.indicator_id); races.add(r.race_group); }
  written.push({ file, domain, rows: rows.length, bytes: Buffer.byteLength(body), geography_levels: levels, years: [...years].sort(), indicator_ids: [...inds].sort(), race_groups: [...races].sort() });
  console.log(`${file}: ${rows.length} rows, ${(Buffer.byteLength(body) / 1048576).toFixed(2)} MB`);
}

// remove files an earlier run of THIS script created that are no longer part of the output set (e.g. renamed vintage ranges)
{
  const mf = path.join(MANIFEST_DIR, 'housing_demographics_education.json');
  if (fs.existsSync(mf)) {
    const prev = JSON.parse(fs.readFileSync(mf, 'utf8'));
    const now = new Set(written.map((w) => w.file));
    if (!process.env.HDE_STAGE) for (const o of prev.outputs ?? []) if (!now.has(o.file) && fs.existsSync(path.join(OUT_DIR, o.file))) { fs.unlinkSync(path.join(OUT_DIR, o.file)); console.log('removed stale output', o.file); }
  }
}

// indicator metadata sidecar
const indicators = [];
for (const c of CATALOG) {
  for (const ind of c.indicators) {
    indicators.push({
      indicator_id: ind.id, domain: c.domain, label: ind.label, source_table: c.table, source_table_name: c.name,
      unit: ind.type === 'rate' ? 'percent' : ind.unit, scale: ind.type === 'rate' ? '0-100 (percent)' : ind.unit,
      race_iterated: c.race, definition: ind.type === 'rate'
        ? { numerator_vars: ind.num, denominator_vars_plus: ind.den.plus, denominator_vars_minus: ind.den.minus }
        : ind.type === 'count' ? { sum_of_vars: ind.vars } : { variable: ind.var },
    });
  }
}
indicators.push(
  { indicator_id: 'dec_pl94171_population', domain: 'demographics', label: 'Population by race and Hispanic origin (2010/2020 Census, PL 94-171)', source_table: 'dec/pl P002 (2010), P2 (2020)', unit: 'count', race_basis: 'non-Hispanic race alone; hispanic = any race' },
  { indicator_id: 'dec_pl94171_population_share', domain: 'demographics', label: 'Share of population by race and Hispanic origin (2010/2020 Census)', source_table: 'dec/pl P002 / P2', unit: 'percent', scale: '0-100', race_basis: 'non-Hispanic race alone; hispanic = any race' },
  { indicator_id: 'dec_pl94171_population_change_2010_2020_pct', domain: 'demographics', label: 'Population change 2010 to 2020 by race (percent)', source_table: 'dec/pl P002 / P2', unit: 'percent', scale: 'percent change (can be negative or exceed 100)', race_basis: 'non-Hispanic race alone; hispanic = any race; 2020 counts carry differential-privacy noise' },
  { indicator_id: 'hud_qct_designated', domain: 'housing', label: 'HUD Qualified Census Tract designation (1 = designated)', source_table: 'HUD ArcGIS QUALIFIED_CENSUS_TRACTS(_2026)', unit: 'flag', scale: '1 = designated QCT; absence of a row = not designated' },
  { indicator_id: 'hud_qct_tract_count', domain: 'housing', label: 'Number of HUD Qualified Census Tracts in the county', source_table: 'HUD ArcGIS QUALIFIED_CENSUS_TRACTS(_2026)', unit: 'count' },
  { indicator_id: 'pep_v2025_population', domain: 'demographics', label: 'Population estimate by race and Hispanic origin (PEP vintage 2025, July 1)', source_table: 'pep/charv', unit: 'count', race_basis: 'white = White alone not Hispanic; black/aian/asian/nhpi/multiracial = race alone/two+ any ethnicity; hispanic = any race' },
  { indicator_id: 'pep_v2025_population_share', domain: 'demographics', label: 'Share of population by race (PEP vintage 2025)', source_table: 'pep/charv', unit: 'percent', scale: '0-100', race_basis: 'as pep_v2025_population' },
);

// ACS 1-year variants (acs1_*) of the detailed-table indicators + the S0201 Selected Population Profile indicators
const presentIds = new Set(written.flatMap((w) => w.indicator_ids));
for (const i of [...indicators]) {
  const a1 = i.indicator_id.replace(/^acs5_/, 'acs1_');
  if (i.indicator_id.startsWith('acs5_') && presentIds.has(a1)) indicators.push({ ...i, indicator_id: a1, label: i.label + ' (ACS 1-year)' });
}
const SPP_BASIS = 'white = White alone not Hispanic; black/other/multiracial = race alone or two-or-more (any ethnicity); hispanic = Hispanic any race. American Indian/Alaska Native, Asian and NHPI alone are not tabulated for Nebraska in the Selected Population Profile (Census publishes a group only above its population threshold)';
const SPP_DEFS = {
  acs1spp_s0201_homeownership_rate: ['housing', 'Homeownership rate (owner-occupied share of occupied units), ACS 1-year Selected Population Profile'],
  acs1spp_s0201_median_home_value: ['housing', 'Median value of owner-occupied units, ACS 1-year Selected Population Profile'],
  acs1spp_s0201_median_gross_rent: ['housing', 'Median gross rent, ACS 1-year Selected Population Profile'],
  acs1spp_s0201_rent_burdened_rate: ['housing', 'Renters paying 30 percent or more of income on gross rent (race-split rent burden for 2014-2022), ACS 1-year Selected Population Profile'],
  acs1spp_s0201_owner_cost_burdened_rate: ['housing', 'Owners with a mortgage paying 30 percent or more of income on owner costs, ACS 1-year Selected Population Profile'],
  acs1spp_s0201_bachelors_or_higher_rate: ['education', "Adults 25+ with a bachelor's degree or higher, ACS 1-year Selected Population Profile"],
  acs1spp_s0201_hs_or_higher_rate: ['education', 'Adults 25+ with a high school diploma or higher, ACS 1-year Selected Population Profile'],
  acs1spp_s0201_graduate_degree_rate: ['education', 'Adults 25+ with a graduate or professional degree (race-split), ACS 1-year Selected Population Profile'],
  acs1spp_s0201_less_than_hs_rate: ['education', 'Adults 25+ with less than a high school diploma, ACS 1-year Selected Population Profile'],
};
if (presentIds.has('ccd_enrollment_students')) {
  const CB = 'NCES Common Core of Data race categories: non-Hispanic race alone (white = White non-Hispanic, black = Black non-Hispanic, asian, aian, nhpi), multiracial = Two or more races, hispanic = Hispanic any race; all = total enrollment (incl. race unknown). Counts are students in public schools LOCATED in the unit (school-level counts summed by NCES county code, school location city matched to the place by name, school location ZIP); this is not the residence of the students.';
  indicators.push({ indicator_id: 'ccd_enrollment_students', domain: 'education', label: 'Public school students enrolled, by race (schools located in the unit), NCES CCD', source_table: 'NCES CCD via Urban Institute Education Data API: schools/ccd/enrollment (grade 99, race) + schools/ccd/directory', unit: 'count', race_basis: CB });
  indicators.push({ indicator_id: 'ccd_enrollment_share', domain: 'education', label: 'Share of public school students by race (schools located in the unit), NCES CCD; suppressed when the unit has fewer than 100 students', source_table: 'NCES CCD via Urban Institute Education Data API: schools/ccd/enrollment (grade 99, race) + schools/ccd/directory', unit: 'percent', scale: '0-100', race_basis: CB });
}
if (presentIds.has('hmda_denial_rate')) {
  const HM = 'HMDA applicant race (first reported), any ethnicity: white = White, black = Black or African American, asian, aian, nhpi, multiracial = "2 or more minority races"; hispanic = applicant ethnicity Hispanic or Latino (any race); all = every applicant incl. Joint / Race Not Available. No "other" category exists in HMDA. All loan purposes, occupancy and lien statuses (the API cannot combine those filters with race). Administrative complete counts (no sampling error).';
  const D = { hmda_loan_decisions: ['Mortgage loan decisions: originated + approved-not-accepted + denied applications', 'count'], hmda_originations: ['Mortgage loans originated', 'count'], hmda_denial_rate: ['Mortgage denial rate: denied / (originated + approved not accepted + denied), HMDA', 'percent'], hmda_avg_loan_amount: ['Average originated mortgage loan amount (dollars), HMDA', 'dollars'] };
  for (const [id, [label, unit]] of Object.entries(D)) indicators.push({ indicator_id: id, domain: 'housing', label, source_table: 'CFPB/FFIEC HMDA Data Browser API (aggregations)', unit, race_basis: HM });
}
if (presentIds.has('dec_dhc2020_households')) {
  const DHC_BASIS = 'non-Hispanic race alone (white = White alone not Hispanic, black = Black alone not Hispanic, ...); hispanic = Hispanic any race; all = all occupied units. Complete count (no sampling error; 2020 differential-privacy noise applies)';
  indicators.push({ indicator_id: 'dec_dhc2020_households', domain: 'housing', label: 'Occupied housing units by race of householder, 2020 Census DHC (table H4)', source_table: 'dec/dhc H4, H4H-H4O', unit: 'count', race_basis: DHC_BASIS });
  indicators.push({ indicator_id: 'dec_dhc2020_homeownership_rate', domain: 'housing', label: 'Homeownership rate by race of householder, 2020 Census DHC (owned with mortgage + owned free and clear over occupied)', source_table: 'dec/dhc H4, H4H-H4O', unit: 'percent', scale: '0-100', race_basis: DHC_BASIS });
}
for (const [id, [dom, label]] of Object.entries(SPP_DEFS)) if (presentIds.has(id)) indicators.push({ indicator_id: id, domain: dom, label, source_table: 'S0201', source_table_name: 'Selected Population Profile in the United States (ACS 1-year)', unit: META[id].rowUnit === 'dollars' ? 'dollars' : 'percent', race_iterated: true, race_basis: SPP_BASIS, definition: { published_percent_of_base: true } });
const metaOf = (id) => META[id] ?? (/^acs1_/.test(id) && META[id.replace(/^acs1_/, 'acs5_')] ? { ...META[id.replace(/^acs1_/, 'acs5_')], name: META[id.replace(/^acs1_/, 'acs5_')].name + ' (ACS 1-year)' } : undefined);

const manifest = {
  generated_by: 'scripts/data-pull/build-hde-outputs.mjs',
  domains: ['housing', 'demographics', 'education'],
  pulled_at: PULLED_AT,
  sources: [
    { name: 'ACS 5-Year Estimates (detailed tables)', url: 'https://api.census.gov/data/<year>/acs/acs5', vintages_requested: 'state/county 2014,2019,2024; place 2019,2024; zcta 2019,2024; tract 2024 (2020 boundaries)' },
    { name: 'Decennial Census PL 94-171', url: 'https://api.census.gov/data/<2010|2020>/dec/pl' },
    { name: 'HUD Qualified Census Tracts 2025 and 2026 (ArcGIS REST, no key)', url: 'https://services.arcgis.com/VTyQ9soqVukalItT/arcgis/rest/services' },
  { name: 'Population Estimates Program characteristics (vintage 2025)', url: 'https://api.census.gov/data/2025/pep/charv' },
  ],
  race_letter_mapping: Object.fromEntries(Object.entries(LETTERS).map(([L, v]) => [L, { race_group: v.group, raceth_label: v.label, basis: v.basis }])),
  race_all_definition: "race_group 'all' = sum of iterations A..G (White alone incl. Hispanic through Two or More Races) for count/rate indicators; base-table value for median/average indicators; base table for non-race-iterated indicators",
  moe_method: 'Census derived-proportion formula (Handbook 8): sqrt(MOE_num^2 - p^2*MOE_den^2)/den, falling back to the ratio formula when the radicand is negative; sums combine in quadrature; reported in percentage points for rates',
  suppression_rule: "rates: suppressed (value null, suppressed true) when denominator < 20 or MOE > 40 percentage points; median/average: when MOE > 50% of estimate; suppressed rows kept only at state/county/place; zero-denominator cells omitted",
  year_semantics: "year = ACS 5-year end year (e.g. 2024 = 2020-2024); dollars are in the vintage's own dollars",
  indicators,
  outputs: written,
  table_pull_status: statusLog,
};
manifest.dropped_places = [...droppedPlaces.values()].map((d) => ({ ...d, years: [...d.years].sort() }));
manifest.unmapped_places = [...unmappedPlaces].map(([fips, name]) => ({ place_fips: fips, name }));
fs.writeFileSync(path.join(MANIFEST_DIR, 'housing_demographics_education.json'), JSON.stringify(manifest, null, 1));

// registry-shaped metadata for data-integrity (same shape as public/data/indicator_registry.json entries)
const filesById = {}, yearsById = {};
for (const o of written) for (const id of o.indicator_ids) { (filesById[id] ??= []).push(o.file); for (const y of o.years) (yearsById[id] ??= new Set()).add(y); }
const registry = {};
for (const i of indicators) {
  const m = metaOf(i.indicator_id); if (!m) continue;
  const ys = [...(yearsById[i.indicator_id] ?? [])].sort();
  registry[i.indicator_id] = {
    label: m.name, domain: i.domain, unit: m.unit, decimals: DECIMALS[m.unit] ?? 0, kind: m.kind, direction: m.direction,
    comparableAcrossRaces: m.comparable, definition: i.label, vintage: ys.length ? `${ys[0]}-${ys[ys.length - 1]}` : '', files: filesById[i.indicator_id] ?? [],
    source: i.indicator_id.startsWith('acs1spp_') ? `U.S. Census Bureau, American Community Survey 1-Year Selected Population Profile (S0201), vintages 2014-2025 (no 2020 release)`
      : i.indicator_id.startsWith('acs1_') ? `U.S. Census Bureau, American Community Survey 1-Year Estimates, table ${i.source_table}${i.race_iterated ? ' (race/ethnicity iterations B-I; A for the all-race total)' : ''}`
      : i.indicator_id.startsWith('acs5_') ? `U.S. Census Bureau, American Community Survey 5-Year Estimates, table ${i.source_table}${i.race_iterated ? ' (race/ethnicity iterations B-I; A for the all-race total)' : ''}`
      : i.indicator_id.startsWith('ccd_') ? 'National Center for Education Statistics, Common Core of Data (CCD), school-level enrollment by race and school directory, via the Urban Institute Education Data Portal API'
      : i.indicator_id.startsWith('hmda_') ? 'Consumer Financial Protection Bureau / FFIEC, Home Mortgage Disclosure Act (HMDA) Data Browser, 2018-2025'
      : i.indicator_id.startsWith('dec_dhc') ? 'U.S. Census Bureau, 2020 Decennial Census Demographic and Housing Characteristics (DHC), tables H4 and H4H-H4O (tenure by race of householder)'
      : i.indicator_id.startsWith('dec_') ? 'U.S. Census Bureau, Decennial Census PL 94-171 Redistricting Data (2010, 2020)'
      : i.indicator_id.startsWith('pep_') ? 'U.S. Census Bureau, Population Estimates Program, characteristics (vintage 2025)'
      : 'HUD, Qualified Census Tracts (LIHTC section 42(d)(5)(B)), 2025 and 2026 designations',
    race_basis: i.race_basis ?? (/^acs[15]_/.test(i.indicator_id) && i.race_iterated ? 'white = White alone not Hispanic; hispanic = Hispanic any race; black/aian/asian/nhpi/other/multiracial = race alone or two+ of ANY ethnicity (ACS publishes non-Hispanic iterations only for White); all = total' : undefined),
    ...(m.signed ? { signed: true } : {}), source_table: i.source_table,
  };
}
fs.writeFileSync(path.join(MANIFEST_DIR, 'housing_demographics_education_registry.json'), JSON.stringify({ generatedBy: 'scripts/data-pull/build-hde-outputs.mjs', indicators: registry }, null, 1));

// ZCTA coverage matrix: ZCTA x race x indicator status counts per year (from the .cov.json accounting written by the pulls)
const zcov = {};
for (const f of fs.readdirSync(ROWS_DIR).filter((x) => /_zcta_\d{4}\.cov\.json$/.test(x))) {
  const c = JSON.parse(fs.readFileSync(path.join(ROWS_DIR, f), 'utf8'));
  if (!c.cells || /^(A1|DHC|SPP)/.test(f)) continue; // not-published table-years and DHC carry no per-ZCTA cell lists (see hde-coverage-matrix.json)
  for (const [ind, byRace] of Object.entries(c.cells)) for (const [race, st] of Object.entries(byRace)) {
    const e = ((zcov[ind] ??= {})[race] ??= {})[c.year] = { zctas_in_universe: c.zctas_in_universe };
    for (const k of ['ok', 'suppressed', 'zero_population', 'no_estimate', 'not_defined']) e[k] = st[k]?.length ?? 0;
    e.not_published = 0;
  }
}
for (const byRace of Object.values(zcov)) for (const byYear of Object.values(byRace)) for (let y = 2015; y <= 2024; y++) if (!byYear[y]) byYear[y] = { table_not_published_for_vintage: true };
const covOut = { generated_at: PULLED_AT, note: 'counts of Nebraska ZCTAs per indicator x race x year; ok = value published, suppressed = row present with value null (small denominator / high CV, MOE kept), zero_population = group has no residents/households in that ZCTA (no row), no_estimate = Census returned no estimate (no row), not_published = table not available for that vintage or geography', matrix: zcov };
fs.mkdirSync(path.join(ROOT, 'scripts', 'data-pull', 'reports'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'scripts', 'data-pull', 'reports', 'hde-zcta-coverage.json'), JSON.stringify(covOut));
console.log('manifest written; files:', written.length);
