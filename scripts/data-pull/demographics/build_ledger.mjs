// Coverage ledger for the demographics topic: one row per measure x geography level x race group with first/last year, years loaded and missing (with the reason),
// cell counts (valued / suppressed by reason / zero-denominator cells the API publishes as an empty group) and status.
// Reads the cached row files + coverage JSONs written by pull_acs.mjs / pull_census.mjs / pull_pep.mjs. No keys, no network.
// Usage: node scripts/data-pull/demographics/build_ledger.mjs <out.csv>
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib/client.mjs';
import { SPECS, SUBTOPIC } from './specs/acs_specs.mjs';
import { SPECS as CEN } from './pull_census.mjs';
import { PEP_META } from './specs/pep_meta.mjs';

const ROWS = path.join(ROOT, 'scripts', 'data-pull', '.cache', 'demographics', 'rows');
const out = process.argv[2];
const EXPECT = { acs5: { state: [2009, 2024], county: [2009, 2024], place: [2009, 2024], tract: [2009, 2024], zcta: [2010, 2024] }, acs1: { state: [2010, 2025], county: [2010, 2025], place: [2010, 2025] }, cen: { state: [2010, 2020], county: [2010, 2020], place: [2010, 2020], tract: [2010, 2020], zcta: [2010, 2020] } };
const yearsOf = (src, geo) => { const [a, b] = EXPECT[src][geo]; const ys = []; for (let y = a; y <= b; y++) { if (src === 'acs1' && y === 2020) continue; if (src === 'cen' && y !== 2010 && y !== 2020) continue; ys.push(y); } return ys; };
const tab = new Map(); // key id|level|race -> {src, years:Set, n, valued, sup:{}, zero, noest, missing:{year:status}}
const slot = (id, level, race, src) => { const k = [id, level, race].join('|'); if (!tab.has(k)) tab.set(k, { id, level, race, src, years: new Set(), n: 0, valued: 0, sup: {}, zero: 0, noest: 0, missing: {} }); return tab.get(k); };
const meta = new Map();
for (const s of SPECS) meta.set(s.id, { fam: SUBTOPIC[s.subtopic], table: s.table, src: 'ACS 5-year' });
for (const s of CEN) if (!meta.has(s.id)) meta.set(s.id, { fam: SUBTOPIC[s.subtopic], table: s.table + (s.tables?.[2010] ? '/' + s.tables[2010] : ''), src: 'Decennial census 2010 SF1 / 2020 DHC' });
for (const id of Object.keys(PEP_META)) meta.set(id, { fam: 'Population estimates and components of change', table: 'PEP', src: 'Population Estimates Program' });
const covFiles = fs.readdirSync(ROWS).filter((f) => f.endsWith('.cov.json'));
const rowFiles = fs.readdirSync(ROWS).filter((f) => f.endsWith('.json') && !f.endsWith('.cov.json') && !f.startsWith('dropped_'));
for (const f of rowFiles) {
  const m = f.match(/^(acs5|acs1|cen|pep)_([a-z]+)_(\d{4})\.json$/); if (!m) continue;
  for (const r of JSON.parse(fs.readFileSync(path.join(ROWS, f), 'utf8'))) {
    const src = m[1] === 'pep' ? 'pep' : m[1];
    const t = slot(r.indicator_id, r.geography_level, r.race_group, src);
    t.years.add(r.year); t.n++; if (r.value === null) { const k = r.suppression_reason ?? 'null'; t.sup[k] = (t.sup[k] || 0) + 1; } else t.valued++;
  }
}
for (const f of covFiles) {
  const m = f.match(/^(acs5|acs1|cen)_([a-z]+)_(\d{4})\.cov\.json$/); if (!m) continue;
  const cov = JSON.parse(fs.readFileSync(path.join(ROWS, f), 'utf8'));
  for (const [k, v] of Object.entries(cov)) {
    const [id, rg] = k.split('|');
    const races = rg ? [rg] : ['all', 'black', 'aian', 'asian', 'nhpi', 'other', 'multiracial', 'white', 'hispanic'];
    if (v.status && v.status !== 'ok') { for (const r of races) { const t = slot((m[1] === 'acs1' ? id.replace(/^acs5_/, 'acs1_') : id), m[2], r, m[1]); t.missing[m[3]] = v.status; } continue; }
    for (const [r, n] of Object.entries(v.zeroDen ?? {})) slot(m[1] === 'acs1' ? id.replace(/^acs5_/, 'acs1_') : id, m[2], r, m[1]).zero += n;
    for (const [r, n] of Object.entries(v.noEstimate ?? {})) slot(m[1] === 'acs1' ? id.replace(/^acs5_/, 'acs1_') : id, m[2], r, m[1]).noest += n;
  }
}
const csv = [['measure_id', 'family', 'source_table', 'source', 'geography_level', 'race_group', 'first_year', 'last_year', 'years_loaded', 'years_expected', 'years_not_loaded', 'reason_not_loaded', 'n_cells', 'n_valued', 'n_suppressed', 'suppressed_by_reason', 'n_zero_denominator_cells', 'n_no_estimate_cells', 'status', 'note']];
const NOTE = {
  group_unavailable: 'table not published by the Census API for this vintage/geography (Census did not tabulate it)', layout_missing: 'the measure\'s table lines do not exist in this vintage (table redesigned); not mapped, never guessed',
  iteration_layout_differs: 'race-iteration tables use a different line layout in this vintage', error: 'API error', file_unavailable: 'published file not available',
};
for (const t of [...tab.values()].sort((a, b) => (a.id + a.level + a.race).localeCompare(b.id + b.level + b.race))) {
  const base = t.id.replace(/^acs1_/, 'acs5_'); const mm = meta.get(base) ?? meta.get(t.id) ?? { fam: '', table: '', src: '' };
  const src = t.src === 'pep' ? 'pep' : t.src;
  const exp = t.src === 'pep' ? null : EXPECT[src]?.[t.level] ? yearsOf(src, t.level) : null;
  const loaded = [...t.years].sort((a, b) => a - b);
  const notLoaded = exp ? exp.filter((y) => !t.years.has(y)) : [];
  const reasons = [...new Set(notLoaded.map((y) => t.missing[y] ?? (t.zero || t.noest ? 'group_empty_or_no_estimate' : 'no_row')))];
  let status = 'not publicly published';
  if (loaded.length) status = t.valued === 0 ? 'suppressed' : notLoaded.length && exp ? 'partially loaded' : 'loaded';
  csv.push([t.id, mm.fam, mm.table, mm.src, t.level, t.race, loaded[0] ?? '', loaded.at(-1) ?? '', loaded.length, exp ? exp.length : '', notLoaded.join(' '), reasons.map((r) => r + (NOTE[r] ? ' (' + NOTE[r] + ')' : '')).join('; '), t.n, t.valued, t.n - t.valued, Object.entries(t.sup).map(([k, v]) => `${k}:${v}`).join(' '), t.zero, t.noest, status, '']);
}
// ---- topics with no stageable series: honest ledger rows
const GAP = [
  ['Tribal areas (AIANNH)', 'Tribal areas', 'ACS B01003/B02001/B03002; 2020 DHC P3', 'tribal_area', 'all', 'not wired', 'Census publishes Omaha, Santee and Winnebago reservations and Ponca trust land; the site has no tribal-area geography level, so values are in fix-reports/demographics-tribal-areas.csv only (ACS 2014/2019/2024, DHC 2020)'],
  ['Population projections (state demographer)', 'Projections', 'none', 'state/county', 'all', 'not publicly published', 'No machine-readable Nebraska state demographer projection by race exists in a public API; the Atlas legacy series nea_race_ethnicity_* carries 2030-2060 projections (National Equity Atlas / IPUMS, not Census-API verifiable)'],
  ['Migration flows (county-to-county)', 'Residence one year ago', 'ACS Migration Flows API (acs/flows, vintages 2010-2022)', 'county', 'all', 'not yet pulled', 'API available (origin-destination pairs with MOEs); aggregation of in/out/net across origin rows needs Census guidance (rows mix counties, regions and foreign areas). Domestic and international net migration for counties are staged from PEP components; residence-one-year-ago shares by race are staged from B07004'],
  ['Year of entry (B05005): entry periods before the 2013 vintage', 'Nativity, citizenship and place of birth', 'B05005', 'state/county/place/zcta/tract', 'all', 'partially loaded', 'B05005 is staged (acs5_b05005_*) for the vintages whose entry periods are before 1990 / 1990-1999 / 2000-2009 / 2010 or later; the earlier vintages use before 1980 / 1980-1989 / 1990-1999 / 2000 or later and are not mapped onto the later buckets. The final bucket (2010 or later) is open-ended, so it is not comparable across vintages'],
  ['Language spoken at home below the state level, 2016 onward (B16001)', 'Language spoken at home', 'B16001 / C16001', 'county/place/tract/zcta', 'all', 'partially loaded', 'From 2016 the Census Bureau withholds B16001 below the state level (the API returns empty cells for every county, place, tract and ZCTA). The collapsed C16001 (12 language groups plus limited English) is published at every level and is staged as acs5_c16001_* for 2016 onward; B16001 (9 languages) is staged for 2009-2015. The two series use different language groups and are not spliced'],
  ['ACS tables published only at the state level (B11017, B11009, B12007, B26103)', 'Households, marital status, group quarters', 'B11017, B11009, B12007, B26103', 'county/place/tract/zcta', 'all', 'not publicly published', 'The Census API returns empty cells below the state level for multigenerational households (B11017), same-sex couples (B11009), median age at first marriage (B12007) and group quarters by race (B26103), in every vintage. State rows are staged; sub-state values do not exist in the public API (decennial PCT15 supplies same-sex couples for 2010 and 2020)'],
  ['ACS 1-year coverage is limited by population size', 'All ACS 1-year series', 'ACS 1-year', 'county/place', 'all', 'partially loaded', 'ACS 1-year estimates are published only for areas with 65,000 or more residents: in Nebraska that is Douglas, Lancaster and Sarpy counties and a handful of places; 2020 has no standard 1-year release. Race-group rows appear only where the group has an estimate in the table'],
  ['Country of birth detail (B05006 individual countries)', 'Nativity, citizenship and place of birth', 'B05006', 'state/county', 'all', 'partially loaded', 'region of birth staged for every level; ~150 individual-country lines are available through the API but not staged (volume)'],
  ['Other languages and ancestries (B16001, B04006 beyond the listed ones)', 'Language / ancestry', 'B16001, B04006', 'all', 'all', 'partially loaded', '8 languages and 15 ancestries staged; the remaining lines are published by the API and can be added from specs/acs_specs.mjs'],
  ['Group quarters by type (decennial)', 'Group quarters', 'DHC P18/PCT19, SF1 P42', 'all', 'all', 'covered elsewhere', 'adult correctional, juvenile and institutional group quarters are already served by criminal_justice nea_cj_gq_* (2010, 2020); ACS B26103 institutionalized shares by race staged for 2017 onward'],
  ['Same-sex couples before 2019 (ACS)', 'Households and families', 'B11009', 'all', 'all', 'not publicly published', 'ACS B11009 was redesigned in 2019 (married same-sex couples were not tabulated before); decennial PCT15 (2010 unmarried-partner, 2020 married and unmarried) is staged'],
  ['PEP population by age x race 2010-2019', 'Population estimates', 'pep/charagegroups', 'state/county', 'all', 'not yet pulled', 'API has AGEGROUP x SEX x RACE x HISP; only total-age population by race and Hispanic origin staged (volume)'],
  ['ACS 5-year ZCTA before 2010 / tract 2009 boundaries', 'all', 'ACS 5-year', 'zcta', 'all', 'not publicly published', 'ACS 5-year ZCTA tables begin with the 2006-2010 vintage; tracts for vintage 2009 use 2000 boundaries (tract_boundaries tag)'],
  ['Block groups', 'all', 'ACS / decennial', 'block_group', 'all', 'not wired', 'the site has no block-group geography level'],
];
for (const g of GAP) csv.push(['', g[1], g[2], '', g[3], g[4], '', '', '', '', '', '', '', '', '', '', '', '', g[5], `${g[0]}: ${g[6]}`]);
fs.writeFileSync(out, csv.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n') + '\n');
console.log(csv.length - 1, 'ledger rows');
