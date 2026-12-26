// Early-childhood (births to kindergarten) staged loads for Nebraska, family `census`, scope B (ids nea_edu_ec_*).
// Inputs (raw, key-free, cached by fetch_ec.sh / extract_*.py under scripts/data-pull/.cache/education/census/ec/):
//   nieer_ne.json            NIEER State of Preschool Yearbook 2025 data-explorer workbooks (open xlsx), Nebraska rows
//   ne_childcare_roster.json Nebraska DHHS Child Care Licensing Roster (open PDF, snapshot 12/18/26), provider rows
// Outputs (staged only, never integrated here):
//   public/data/geo_indicators_education_census_ec_nieer_state_2002_2025.json
//   public/data/geo_indicators_education_census_ec_dhhs_licensing_statecounty_2026.json / _place_2026.json / _zcta_2026.json
//   scripts/data-pull/manifests/education_census_ec.json, education_census_ec_indicator_metadata.json
//   C:/Users/meeha/gate-scratch/stat-verify/topic-education/census/ec_build_summary.json (counts for the ledger/report)
// Re-run: node scripts/data-pull/education/census/ec/build_ec.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..');
const CACHE = path.join(ROOT, 'scripts', 'data-pull', '.cache', 'education', 'census', 'ec');
const OUT = path.join(ROOT, 'public', 'data');
const SCRATCH = 'C:/Users/meeha/gate-scratch/stat-verify/topic-education/census';
const rd = (f) => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
const r2 = (x) => Math.round(x * 100) / 100;

const nieer = rd(path.join(CACHE, 'nieer_ne.json'));
const rosterFile = ['ne_childcare_roster4.json', 'ne_childcare_roster3.json', 'ne_childcare_roster.json'].find((f) => fs.existsSync(path.join(CACHE, f)));
const roster = rd(path.join(CACHE, rosterFile));
const bridge = rd(path.join(OUT, 'geo_place_bridge.json'));
const normCity = (s) => String(s ?? '').toLowerCase().replace(/\bsaint\b/g, 'st').replace(/\bmc\s+/g, 'mc').replace(/[^a-z0-9]/g, '');
const placeByName = new Map(bridge.map((b) => [normCity(b.name), b]));
const zipSet = new Set(rd(path.join(OUT, 'geo_zip_crosswalk.json')).zips.filter((z) => z.status === 'zcta_current').map((z) => z.zip));
const counties = rd(path.join(OUT, 'geo_crosswalk.json')).filter((r) => r.geography_type === 'county');
const countyByName = new Map(counties.map((r) => [String(r.name).replace(/\s+County,?\s*(NE|Nebraska)$/i, '').trim().toLowerCase(), r]));
const countyLabel = (r) => String(r.name).replace(/, NE$/, ', Nebraska');

const RACE = { race_group: 'all', raceth_label: 'All' };
const summary = { nieer: {}, roster: {}, files: {} };

// ------------------------------------------------------------------ NIEER (state, all children, school-year END year)
const NIEER_SRC = 'National Institute for Early Education Research (2025). Preconfigured NIEER Data Sets (State of Preschool Yearbook 2025; https://nieer.org/data-explorer)';
const NIEER_VINTAGE = 'Yearbook 2025 (data through 2024-25); series restated each yearbook';
const per = (y) => `${y - 1}-${String(y).slice(2)}`;
const pick = (file, variable) => new Map(nieer[file].rows.filter((r) => r.variable === variable && r.value !== null && r.value !== '').map((r) => [r.year, r.value])); // blank source cells = not published (omitted, never 0)

const N = {}; // id -> meta
const addMeta = (id, m) => { N[id] = m; };
const rows = [];
const base = (id, y) => ({ indicator_id: id, indicator: N[id].label, domain: 'education', geography_id: '31', geography_level: 'state', geography_name: 'Nebraska', ...RACE, year: y, period: per(y), moe: null });

function countSeries(id, label, file, variable, def, extra = {}) {
  addMeta(id, { label, unit: 'count', kind: 'count', decimals: 0, direction: 'higher_better', comparableAcrossRaces: false, definition: def, ...extra });
  const m = pick(file, variable);
  for (const [y, v] of [...m].sort((a, b) => a[0] - b[0])) {
    const value = Math.round(v);
    rows.push({ ...base(id, y), value, unit: 'count', suppressed: false, ...(Math.abs(v - value) > 1e-9 ? { source_value: v, quality_flag: 'source_estimate_not_integer' } : {}), source: NIEER_SRC, vintage: NIEER_VINTAGE });
  }
}
function shareSeries(id, label, file, nVar, pVar, def, extra = {}) {
  addMeta(id, { label, unit: 'percent_0_100', kind: 'share', decimals: 1, direction: 'higher_better', comparableAcrossRaces: false, definition: def, ...extra });
  const n = pick(file, nVar), p = pick(file, pVar);
  for (const [y, pv] of [...p].sort((a, b) => a[0] - b[0])) {
    const nv = n.get(y);
    const hasDen = nv !== undefined && pv > 0;
    rows.push({ ...base(id, y), value: r2(pv * 100), unit: 'percent_0_100', numerator: nv === undefined ? null : Math.round(nv), denominator: hasDen ? Math.round(nv / pv) : null, denominator_basis: 'implied_population = enrolled / published share (NIEER uses Census population estimates; the population itself is not published)', suppressed: false, source: NIEER_SRC, vintage: NIEER_VINTAGE });
  }
}

const AGES = [['3', 3], ['4', 4]];
const common = { source: 'NIEER State of Preschool Yearbook', vintage: NIEER_VINTAGE, race_basis: 'all children; NIEER publishes no race or ethnicity detail in these workbooks or in the Nebraska state profile', pooled: false, sub_topic: 'education_census_ec' };
for (const [a] of AGES) {
  countSeries(`nea_edu_ec_nieer_prek_enrolled_${a}yo`, `${a}-year-olds enrolled in Nebraska state-funded pre-K (NIEER)`, 'statepreschoolenrollment', `Number of ${a}-year-olds Enrolled in State Pre-K`,
    `Number of ${a}-year-olds enrolled in Nebraska's state-funded preschool program (Early Childhood Education Program) in the school year, as reported to NIEER by the state. Year = school-year END year (2024-25 -> 2025).`, { ...common, reliability_note: 'Administrative enrollment count reported by the state to NIEER (exact count of the reporting program, not a survey). No margin of error. Statewide; not a county or district figure.' });
  shareSeries(`nea_edu_ec_nieer_prek_share_${a}yo`, `Share of Nebraska ${a}-year-olds enrolled in state-funded pre-K (NIEER)`, 'statepreschoolenrollment', `Number of ${a}-year-olds Enrolled in State Pre-K`, `Percentage of ${a}-year-olds Enrolled in State Pre-K`,
    `Enrolled ${a}-year-olds divided by the Census-estimated population of ${a}-year-olds in Nebraska (NIEER access measure). Published as a proportion; stored x100. Numerator is the published enrollment; denominator is implied (numerator / published share).`, { ...common, reliability_note: 'Numerator is an administrative count; denominator is a Census population estimate that NIEER does not publish, so it is back-computed (rounded) and carries the sampling error of the Census estimate (unknown). No margin of error published.', per_denominator: 'implied population of the age group (rounded)' });
}
countSeries('nea_edu_ec_nieer_prek_total_enrolled', 'Children enrolled in Nebraska state-funded pre-K, all ages (NIEER)', 'statepreschoolenrollment', 'Total State Pre-K Enrollment', 'Total children enrolled in the state-funded preschool program, all ages (includes ages other than 3 and 4). Year = school-year END year.', { ...common, reliability_note: 'Administrative enrollment count. No margin of error.' });

for (const [a] of AGES) {
  countSeries(`nea_edu_ec_nieer_headstart_enrolled_${a}yo`, `${a}-year-olds enrolled in federally funded Head Start in Nebraska (NIEER estimate)`, 'federalheadstartenrollment', `Number of ${a}-year-olds Enrolled in Head Start in state`,
    `Estimated number of ${a}-year-olds in federally funded Head Start (not Early Head Start) in Nebraska, derived by NIEER from the HHS Head Start Program Information Report (PIR) cumulative enrollment and age distribution. Source values are fractional estimates; stored rounded with source_value kept. 2003 and 2005 are not in the NIEER workbook. Year = school-year END year.`, { ...common, source: 'NIEER State of Preschool Yearbook (derived from HHS ACF Head Start Program Information Report)', reliability_note: 'NIEER estimate (fractional values) from PIR, not the raw PIR count; PIR itself is a program-reported administrative count. No margin of error. 2003 and 2005 not published in the workbook.' });
  shareSeries(`nea_edu_ec_nieer_headstart_share_${a}yo`, `Share of Nebraska ${a}-year-olds enrolled in federally funded Head Start (NIEER estimate)`, 'federalheadstartenrollment', `Number of ${a}-year-olds Enrolled in Head Start in state`, `Percentage of ${a}-year-olds Enrolled in Head Start in state`,
    `Estimated ${a}-year-olds in federally funded Head Start divided by the Census-estimated population of ${a}-year-olds in Nebraska (NIEER). Stored x100; denominator implied.`, { ...common, source: 'NIEER State of Preschool Yearbook (derived from HHS ACF Head Start Program Information Report)', reliability_note: 'Numerator is a NIEER estimate (rounded here); denominator implied from the published share. No margin of error.', per_denominator: 'implied population of the age group (rounded)' });
}
for (const [a] of AGES) {
  countSeries(`nea_edu_ec_nieer_specialed_enrolled_${a}yo`, `${a}-year-olds receiving special education in Nebraska (NIEER)`, 'ecspecialedenrollment', `Number of ${a}-year-olds Receiving Special Education in state`,
    `Number of ${a}-year-olds receiving early childhood special education services (IDEA Part B Section 619) in Nebraska, from state-reported IDEA child counts compiled by NIEER. Year = school-year END year. The 'in schools/centers' variant (2023-2025) is loaded as separate ids nea_edu_ec_nieer_specialed_sc_*. 2003 is blank in the source workbook (omitted, not zero).`, { ...common, source: 'NIEER State of Preschool Yearbook (IDEA Part B child counts)', reliability_note: 'Administrative count (IDEA December child count as compiled by NIEER). No margin of error.' });
  shareSeries(`nea_edu_ec_nieer_specialed_share_${a}yo`, `Share of Nebraska ${a}-year-olds receiving special education (NIEER)`, 'ecspecialedenrollment', `Number of ${a}-year-olds Receiving Special Education in state`, `Percentage of ${a}-year-olds Receiving Special Education in state`,
    `Children receiving early childhood special education divided by the Census-estimated population of ${a}-year-olds in Nebraska. Stored x100; denominator implied.`, { ...common, source: 'NIEER State of Preschool Yearbook (IDEA Part B child counts)', reliability_note: 'Count numerator exact; denominator implied from published share; no margin of error.', per_denominator: 'implied population of the age group (rounded)' });
}

for (const [a] of AGES) {
  countSeries(`nea_edu_ec_nieer_specialed_sc_enrolled_${a}yo`, `${a}-year-olds receiving special education in schools or centers in Nebraska (NIEER)`, 'ecspecialedenrollment', `Number of ${a}-year-olds Receiving Special Education in schools/centers in state`,
    `Number of ${a}-year-olds receiving early childhood special education in school or center settings in Nebraska (NIEER variant published from the 2023 Yearbook; the Yearbook state profile sums ages 3 and 4 of this variant, e.g. 4,116 for 2024-25). Year = school-year END year.`, { ...common, source: 'NIEER State of Preschool Yearbook (IDEA Part B child counts, schools/centers variant)', reliability_note: 'Administrative count (IDEA child count as compiled by NIEER). No margin of error. Published 2023-2025 only.' });
  shareSeries(`nea_edu_ec_nieer_specialed_sc_share_${a}yo`, `Share of Nebraska ${a}-year-olds receiving special education in schools or centers (NIEER)`, 'ecspecialedenrollment', `Number of ${a}-year-olds Receiving Special Education in schools/centers in state`, `Percentage of ${a}-year-olds Receiving Special Education in schools/centers in state`,
    `Children receiving early childhood special education in school or center settings divided by the Census-estimated population of ${a}-year-olds in Nebraska. Stored x100; denominator implied. Published 2023-2025 only.`, { ...common, source: 'NIEER State of Preschool Yearbook (IDEA Part B child counts, schools/centers variant)', reliability_note: 'Count numerator exact; denominator implied from published share; no margin of error.', per_denominator: 'implied population of the age group (rounded)' });
}

// spending (USD, inflation adjusted to 2025 dollars by NIEER)
const spendTot = pick('preschoolspending', 'Total State Pre-K Spending (2025 Dollars)');
const spendAllTot = pick('preschoolspending', 'Total All-Reported Spending (2025 Dollars)');
const enrolledTot = pick('statepreschoolenrollment', 'Total State Pre-K Enrollment');
function usdSeries(id, label, variable, totMap, def, per_den) {
  addMeta(id, { label, unit: 'usd', kind: 'amount', decimals: 0, direction: 'higher_better', comparableAcrossRaces: false, definition: def, ...common, reliability_note: 'Dollar amount reported by the state to NIEER and restated to 2025 dollars by NIEER (every yearbook re-bases all years, so earlier values change between editions). Not a margin-of-error source.' });
  const m = pick('preschoolspending', variable);
  for (const [y, v] of [...m].sort((a, b) => a[0] - b[0])) {
    const isTotal = !/per Child/.test(variable);
    rows.push({ ...base(id, y), value: Math.round(v), unit: 'usd', ...(isTotal ? {} : { numerator: Math.round(totMap.get(y)), denominator: enrolledTot.get(y) }), suppressed: false, source: NIEER_SRC, vintage: NIEER_VINTAGE, quality_flag: 'adjusted_to_2025_dollars_by_source' });
  }
  if (per_den) N[id].per_denominator = per_den;
}
usdSeries('nea_edu_ec_nieer_prek_spend_per_child', 'State spending per child enrolled in Nebraska pre-K, 2025 dollars (NIEER)', 'State Spending per Child (2025 Dollars)', spendTot, 'State pre-K funding per enrolled child, inflation adjusted to 2025 dollars by NIEER. Numerator = total state pre-K spending (2025 dollars), denominator = total state pre-K enrollment.', 'children enrolled in state pre-K');
usdSeries('nea_edu_ec_nieer_prek_spend_total', 'Total state spending on Nebraska pre-K, 2025 dollars (NIEER)', 'Total State Pre-K Spending (2025 Dollars)', spendTot, 'Total state funding of the pre-K program, inflation adjusted to 2025 dollars by NIEER.');
usdSeries('nea_edu_ec_nieer_prek_allspend_per_child', 'All-reported spending per child enrolled in Nebraska pre-K, 2025 dollars (NIEER)', 'All-Reported Spending per Child (2025 Dollars)', spendAllTot, 'State, federal, local and other reported spending per enrolled child, 2025 dollars (published from 2003).', 'children enrolled in state pre-K');
usdSeries('nea_edu_ec_nieer_prek_allspend_total', 'Total all-reported spending on Nebraska pre-K, 2025 dollars (NIEER)', 'Total All-Reported Spending (2025 Dollars)', spendAllTot, 'Total reported spending from all sources on the state pre-K program, 2025 dollars (published from 2003).');

// quality benchmarks met (count of Yes among the benchmarks assessed that year)
addMeta('nea_edu_ec_nieer_quality_benchmarks_met', { label: 'Quality standards benchmarks met by Nebraska state pre-K (NIEER)', unit: 'count', kind: 'count', decimals: 0, direction: 'higher_better', comparableAcrossRaces: false, definition: "Number of NIEER's research-based quality-standards benchmarks that Nebraska's state pre-K program meets (answer 'Yes' in the workbook). The checklist was revised over time (10 benchmarks in every year; the set changed in 2004 and 2016), so values are comparable as 'x of 10' only, not item by item. Denominator = benchmarks assessed that year.", ...common, reliability_note: 'Policy checklist count, not a survey estimate. No margin of error.', per_denominator: 'benchmarks assessed that year' });
{
  const by = new Map();
  for (const r of nieer.qualitystandards.rows) { const o = by.get(r.year) ?? { yes: 0, n: 0 }; o.n += 1; if (r.value === 'Yes') o.yes += 1; by.set(r.year, o); }
  for (const [y, o] of [...by].sort((a, b) => a[0] - b[0])) rows.push({ ...base('nea_edu_ec_nieer_quality_benchmarks_met', y), value: o.yes, unit: 'count', numerator: o.yes, denominator: o.n, suppressed: false, source: NIEER_SRC, vintage: NIEER_VINTAGE });
}
// shared metadata fill
for (const id of Object.keys(N)) { N[id].domain = 'education'; N[id].race_basis ??= common.race_basis; N[id].pooled ??= false; N[id].sub_topic ??= 'education_census_ec'; N[id].year_convention = 'school-year END year (2024-25 -> 2025; NIEER Yearbook edition year); period carries the school-year string'; }
const nieerFile = 'geo_indicators_education_census_ec_nieer_state_2002_2025.json';
fs.writeFileSync(path.join(OUT, nieerFile), JSON.stringify(rows));
summary.files[nieerFile] = { rows: rows.length, mb: fs.statSync(path.join(OUT, nieerFile)).size / 1048576, ids: new Set(rows.map((r) => r.indicator_id)).size };
for (const id of Object.keys(N)) { const rs = rows.filter((r) => r.indicator_id === id); const ys = rs.map((r) => r.year); summary.nieer[id] = { n: rs.length, first: Math.min(...ys), last: Math.max(...ys), missing: [] }; for (let y = Math.min(...ys); y <= Math.max(...ys); y++) if (!ys.includes(y)) summary.nieer[id].missing.push(y); }

// ------------------------------------------------------------------ DHHS licensing roster (snapshot)
const snap = roster.snapshot_date; // m/d/yy
const [mm, dd, yy] = snap.split('/').map(Number);
const SNAP_YEAR = 2000 + yy;
const SNAP_ISO = `${SNAP_YEAR}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
const DH_SRC = 'Nebraska DHHS Division of Public Health, Child Care Licensing Roster (https://dhhs.ne.gov/licensure/Documents/ChildCareRoster.pdf)';
const DH_VINT = `weekly roster printed ${SNAP_ISO}; single snapshot (earlier editions are replaced, not archived)`;
const D = {};
const dmeta = (id, m) => { D[id] = { domain: 'education', decimals: 0, direction: 'higher_better', comparableAcrossRaces: false, source: 'Nebraska DHHS Child Care Licensing Roster', vintage: DH_VINT, race_basis: 'not applicable: facility counts; the roster has no child race or ethnicity', pooled: false, sub_topic: 'education_census_ec', year_convention: `calendar year of the roster print date (${SNAP_YEAR}); period = 'roster ${SNAP_ISO}'`, ...m }; };
dmeta('nea_edu_ec_dhhs_licensed_programs', { label: 'Licensed child care and preschool programs (Nebraska DHHS roster)', unit: 'count', kind: 'count', definition: 'Number of programs on the Nebraska DHHS licensing roster (child care centers, preschools, family child care homes I and II; provisional and operating) located in the area. Programs, not children. The roster lists LICENSED programs only; license-exempt care (relatives, some school-run programs) is not included.', reliability_note: 'Complete administrative listing at the print date (exact count of listed licenses). No margin of error. Facility counts by location, not residents.' });
dmeta('nea_edu_ec_dhhs_licensed_capacity', { label: 'Licensed child care and preschool capacity, slots (Nebraska DHHS roster)', unit: 'count', kind: 'count', definition: 'Sum of the licensed capacity (maximum children) of the programs on the roster located in the area. A program with a single capacity entry is counted once. Slots, not enrolled children.', reliability_note: 'Sum of license capacities stated on the roster (exact listed numbers; actual enrollment unknown). Facility counts by location, not residents.' });
dmeta('nea_edu_ec_dhhs_licensed_rated_programs', { label: 'Licensed programs with a Step Up to Quality rating (Nebraska DHHS roster)', unit: 'count', kind: 'count', definition: 'Number of licensed programs on the roster showing a Step Up to Quality rating (levels 1-5). A blank rating means no rating shown (not participating or not yet rated), not a rating of zero.', reliability_note: 'Exact listed count at the print date; blank rating is not distinguishable between not participating and not yet rated.' });
dmeta('nea_edu_ec_dhhs_licensed_rated_share', { label: 'Share of licensed programs with a Step Up to Quality rating (Nebraska DHHS roster)', unit: 'percent_0_100', kind: 'share', decimals: 1, definition: 'Programs with a Step Up to Quality rating divided by licensed programs on the roster, in the area. Suppressed (null, reason low_n) when fewer than 100 programs (reliability standard section 3).', reliability_note: 'Numerator and denominator are exact roster counts; value suppressed when denominator is below 100.', per_denominator: 'licensed programs located in the area' });

const programs = roster.providers.map((p) => ({ zip: String(p.zip), county: p.county, city: p.city, cap: p.capacity, sutq: p.sutq, hdr: p.zip_header }));
// county fallback: header-level mode when missing
const modeCounty = new Map();
for (const p of programs) if (p.county) { const m = modeCounty.get(p.hdr) ?? new Map(); m.set(p.county, (m.get(p.county) || 0) + 1); modeCounty.set(p.hdr, m); }
for (const p of programs) if (!p.county) { const m = modeCounty.get(p.hdr); p.county = m ? [...m].sort((a, b) => b[1] - a[1])[0][0] : null; p.county_inferred = true; }
// city fallback: a ZIP whose providers with a parsed city all name the same city
const cityByZip = new Map();
for (const p of programs) if (p.city) { const m = cityByZip.get(p.zip) ?? new Set(); m.add(p.city.trim().toLowerCase()); cityByZip.set(p.zip, m); }
let cityInferred = 0;
for (const p of programs) if (!p.city) { const m = cityByZip.get(p.zip); if (m && m.size === 1) { p.city = [...m][0]; p.city_inferred = true; cityInferred++; } }
const units = { state: new Map(), county: new Map(), place: new Map(), zcta: new Map() };
const unit = (g, id, name, extra = {}) => { const m = units[g]; if (!m.has(id)) m.set(id, { name, n: 0, cap: 0, rated: 0, ...extra }); return m.get(id); };
let placeUnmatched = 0, zipNotZcta = 0, countyUnmatched = 0, capNull = 0;
for (const p of programs) {
  const t = [['state', '31', 'Nebraska']];
  const c = countyByName.get(String(p.county ?? '').trim().toLowerCase());
  if (c) t.push(['county', c.geography_id, countyLabel(c)]); else countyUnmatched++;
  const pb = placeByName.get(normCity(p.city));
  if (pb) t.push(['place', pb.city_id, pb.name, { place_fips: pb.place_fips }]); else placeUnmatched++;
  if (zipSet.has(p.zip)) t.push(['zcta', p.zip, null]); else zipNotZcta++;
  if (p.cap == null) capNull++;
  for (const [g, id, nm, ex] of t) { const u = unit(g, id, nm, ex); u.n += 1; u.cap += p.cap ?? 0; if (p.sutq != null) u.rated += 1; }
}
for (const c of counties) unit('county', c.geography_id, countyLabel(c)); // all 93 counties enumerated; 0 = no licensed program listed
const dRows = { state: [], county: [], place: [], zcta: [] };
const cnt = { suppressed: 0, total: 0 };
for (const g of Object.keys(units)) {
  for (const [id, u] of units[g]) {
    const b = { geography_id: id, geography_level: g, ...(g !== 'zcta' ? { geography_name: u.name } : {}), ...(u.place_fips ? { place_fips: u.place_fips } : {}), ...RACE, year: SNAP_YEAR, period: `roster ${SNAP_ISO}`, domain: 'education', moe: null, source: DH_SRC, vintage: DH_VINT };
    const mk = (ind, over) => ({ indicator_id: ind, indicator: D[ind].label, ...b, ...over });
    dRows[g].push(mk('nea_edu_ec_dhhs_licensed_programs', { value: u.n, unit: 'count', suppressed: false, quality_flag: 'facilities_located_in_area_not_residents' }));
    dRows[g].push(mk('nea_edu_ec_dhhs_licensed_capacity', { value: u.cap, unit: 'count', suppressed: false, quality_flag: 'facilities_located_in_area_not_residents' }));
    dRows[g].push(mk('nea_edu_ec_dhhs_licensed_rated_programs', { value: u.rated, unit: 'count', suppressed: false, quality_flag: 'blank_rating_means_none_shown' }));
    const sup = u.n < 100;
    dRows[g].push(mk('nea_edu_ec_dhhs_licensed_rated_share', { value: sup ? null : r2((100 * u.rated) / u.n), unit: 'percent_0_100', numerator: u.rated, denominator: u.n, suppressed: sup, ...(sup ? { suppression_reason: 'low_n' } : {}), quality_flag: 'facilities_located_in_area_not_residents' }));
    cnt.total++; if (sup) cnt.suppressed++;
  }
}
const dFiles = { statecounty: [...dRows.state, ...dRows.county], place: dRows.place, zcta: dRows.zcta };
for (const [k, v] of Object.entries(dFiles)) {
  const f = `geo_indicators_education_census_ec_dhhs_licensing_${k}_${SNAP_YEAR}.json`;
  fs.writeFileSync(path.join(OUT, f), JSON.stringify(v));
  summary.files[f] = { rows: v.length, mb: fs.statSync(path.join(OUT, f)).size / 1048576, ids: 4 };
}
summary.roster = { snapshot: SNAP_ISO, roster_file: rosterFile, providers: programs.length, capacity_total: programs.reduce((a, p) => a + (p.cap ?? 0), 0), rated: programs.filter((p) => p.sutq != null).length, units: Object.fromEntries(Object.entries(units).map(([g, m]) => [g, m.size])), placeUnmatched, cityInferred, zipNotZcta, countyUnmatched, capNull, county_inferred: programs.filter((p) => p.county_inferred).length, share_cells: cnt, zero_counties: [...units.county].filter(([, u]) => u.n === 0).map(([id, u]) => `${id} ${u.name}`) };

// ------------------------------------------------------------------ manifests
const all = { ...N, ...D };
fs.writeFileSync(path.join(ROOT, 'scripts', 'data-pull', 'manifests', 'education_census_ec_indicator_metadata.json'), JSON.stringify(all, null, 1));
const manifest = { domain: 'education_census_ec', pulled_at: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), owner: 'topic-education / census (scope B early childhood)', note: 'Staged only; integration (registry, shards) is done by stat-datawriter. State-level NIEER series are in the state shard; roster series are county/place/ZIP single-snapshot.', file: {} };
for (const [f, s] of Object.entries(summary.files)) manifest.file[f] = { rows: s.rows, indicator_ids: s.ids, size_mb: Math.round(s.mb * 100) / 100, suppressed_rows: f.includes('dhhs') ? undefined : 0, source: f.includes('nieer') ? 'https://nieer.org/data-explorer (open xlsx workbooks, Yearbook 2025)' : 'https://dhhs.ne.gov/licensure/Documents/ChildCareRoster.pdf (open PDF roster)', script: 'scripts/data-pull/education/census/ec/build_ec.mjs' };
fs.writeFileSync(path.join(ROOT, 'scripts', 'data-pull', 'manifests', 'education_census_ec.json'), JSON.stringify(manifest, null, 1));
fs.writeFileSync(path.join(SCRATCH, 'ec_build_summary.json'), JSON.stringify(summary, null, 1));
console.log(JSON.stringify({ files: summary.files, roster: summary.roster }, null, 1));
