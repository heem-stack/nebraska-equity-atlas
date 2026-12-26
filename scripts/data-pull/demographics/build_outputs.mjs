// Assemble cached row files (.cache/demographics/rows/*.json) into public/data/geo_indicators_demographics_<source>_*.json and write the manifests.
// Only files this script created are ever overwritten or removed (tracked in the manifest). Each file stays under 20 MiB (Cloudflare Pages limit 25 MiB).
// Usage: node scripts/data-pull/demographics/build_outputs.mjs [--sources acs5,acs1,cen,pep] [--tiers state:*,county:*,place:2024|2019,tract:2024,zcta:2024] [--dry]
// --tiers limits which cached geography/year files are staged (default: every cached file). The cache keeps everything; stat-datawriter can widen the tiers later.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib/client.mjs';
import { SPECS, SUBTOPIC } from './specs/acs_specs.mjs';
import { META_EXTRA } from './specs/extra_meta.mjs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
const DRY = process.argv.includes('--dry');
const SOURCES = arg('sources', 'acs5,acs1,cen,pep').split(',');
const TIERS = arg('tiers', '') ? Object.fromEntries(arg('tiers', '').split(',').map((t) => { const [g, y] = t.split(':'); return [g, y === '*' ? null : new Set(y.split('|').map(Number))]; })) : null;
// null set = every year; geography missing from TIERS = not staged. Only ACS 5-year is tiered (acs1, decennial and PEP files are small).
const ROWS = path.join(ROOT, 'scripts', 'data-pull', '.cache', 'demographics', 'rows');
const OUT = path.join(ROOT, 'public', 'data');
const MAN = path.join(ROOT, 'scripts', 'data-pull', 'manifests');
const MAN_FILE = path.join(MAN, 'demographics.json');
const LIMIT = 20 * 1048576;
const ORDER = ['indicator_id', 'indicator', 'domain', 'geography_id', 'place_fips', 'geography_level', 'geography_name', 'race_group', 'raceth_label', 'value', 'unit', 'year', 'moe', 'numerator', 'denominator', 'suppressed', 'suppression_reason', 'low_reliability', 'tract_boundaries', 'vintage_place_code', 'source'];
const ordered = (r) => { const o = {}; for (const k of ORDER) if (r[k] !== undefined) o[k] = r[k]; for (const k of Object.keys(r)) if (!(k in o) && !k.startsWith('__')) o[k] = r[k]; return o; };
// White incl. Hispanic (alone-or-in-combination, any-origin) must never be served under the `white` slug, which means non-Hispanic White site-wide.
const ANY_ORIGIN_WHITE = /^(acs5|acs1)_b02_population_alone_or_in_combination|^cen_population_(race_alone_any_origin|alone_or_in_combination)/;
// Row-level source of the PEP series: a name the reliability library recognises (Population Estimates Program) plus the plain statement that no sampling error is published.
const pepSource = (code) => { const m = /^PEP-V(\d{4})(-county-totals-file)?$/.exec(code ?? ''); return m ? `U.S. Census Bureau, Population Estimates Program, vintage ${m[1]}${m[2] ? ' county totals file' : ' estimates'} (modeled estimate, no sampling error published)` : code; };
const LABEL_OF = {}; for (const s of SPECS) { LABEL_OF[s.id] = s.label; LABEL_OF[s.id.replace(/^acs5_/, 'acs1_')] = s.label + ' (ACS 1-year)'; }
const idKey = (r) => [r.indicator_id, r.geography_level, r.geography_id, r.race_group, r.year].join('|');

const prev = fs.existsSync(MAN_FILE) ? JSON.parse(fs.readFileSync(MAN_FILE, 'utf8')) : { files: {} };
const mine = new Set(Object.keys(prev.files ?? {}));
const plan = new Map(); // file name -> rows
const add = (name, row) => { (plan.get(name) ?? plan.set(name, []).get(name)).push(row); };

const rowFiles = fs.readdirSync(ROWS).filter((f) => /\.json$/.test(f) && !/\.cov\.json$/.test(f) && !/^dropped_/.test(f)).sort();
const sc = []; // state+county rows per source
for (const f of rowFiles) {
  const m = f.match(/^(acs5|acs1|cen|pep)_([a-z0-9]+)_(\d{4})\.json$/);
  if (!m) continue;
  const [, src, geo, yr] = m;
  if (!SOURCES.includes(src)) continue;
  if (TIERS && src === 'acs5' && !(geo in TIERS && (TIERS[geo] === null || TIERS[geo].has(Number(yr))))) continue;
  const rows = JSON.parse(fs.readFileSync(path.join(ROWS, f), 'utf8')).filter((r) => !(r.race_group === 'white' && ANY_ORIGIN_WHITE.test(r.indicator_id)));
  if (src === 'pep') for (const r of rows) r.source = pepSource(r.source);
  // the row text always follows the current spec label (cached rows keep the label of the day they were pulled)
  if (src === 'acs5' || src === 'acs1') for (const r of rows) { const l = LABEL_OF[r.indicator_id]; if (l && r.indicator !== l) r.indicator = l; }
  const prefix = src === 'acs5' ? 'acs5detail' : src === 'acs1' ? 'acs1detail' : src === 'cen' ? 'census_2010_2020' : 'pep_detail';
  if (src === 'acs1') { for (const r of rows) add(`${prefix}_${geo === 'place' ? 'place' : 'statecounty'}`, r); continue; }
  if (geo === 'state' || geo === 'county') { for (const r of rows) sc.push([prefix, r]); continue; }
  for (const r of rows) add(`${prefix}_${geo}_${r.year}`, r);
}
// state+county: band consecutive years into files below the size limit
for (const prefix of [...new Set(sc.map((x) => x[0]))]) {
  const rows = sc.filter((x) => x[0] === prefix).map((x) => x[1]);
  const byYear = new Map();
  for (const r of rows) (byYear.get(r.year) ?? byYear.set(r.year, []).get(r.year)).push(r);
  let band = [], bytes = 0;
  const flush = () => { if (!band.length) return; const ys = band.map((r) => r.year); for (const r of band) add(`${prefix}_statecounty_${Math.min(...ys)}_${Math.max(...ys)}`, r); band = []; bytes = 0; };
  for (const y of [...byYear.keys()].sort((a, b) => a - b)) {
    const b = byYear.get(y).reduce((a, r) => a + JSON.stringify(ordered(r)).length + 2, 0);
    if (bytes + b > LIMIT && band.length) flush();
    band.push(...byYear.get(y)); bytes += b;
  }
  flush();
}
// split oversize units by indicator id
const units = [];
for (const [name, rows] of plan) {
  rows.sort((a, b) => idKey(a).localeCompare(idKey(b)));
  const sizes = rows.map((r) => JSON.stringify(ordered(r)).length + 2);
  const total = sizes.reduce((a, b) => a + b, 0);
  if (total <= LIMIT) { units.push([name, rows]); continue; }
  const groups = new Map();
  rows.forEach((r, i) => { const g = groups.get(r.indicator_id) ?? { rows: [], b: 0 }; g.rows.push(r); g.b += sizes[i]; groups.set(r.indicator_id, g); });
  let part = [], pb = 0, n = 1;
  for (const [, g] of [...groups].sort((a, b) => a[0].localeCompare(b[0]))) { if (pb + g.b > LIMIT && part.length) { units.push([`${name}_p${n++}`, part]); part = []; pb = 0; } part.push(...g.rows); pb += g.b; }
  if (part.length) units.push([`${name}_p${n}`, part]);
}
const written = {};
fs.mkdirSync(MAN, { recursive: true });
for (const [name, rows] of units) {
  const file = `geo_indicators_demographics_${name}.json`;
  const target = path.join(OUT, file);
  if (fs.existsSync(target) && !mine.has(file)) throw new Error(`refusing to overwrite pre-existing ${file}`);
  const body = '[\n' + rows.map((r) => JSON.stringify(ordered(r))).join(',\n') + '\n]\n';
  if (!DRY && !(fs.existsSync(target) && fs.readFileSync(target, 'utf8') === body)) { const tmp = target + '.tmp-' + process.pid; fs.writeFileSync(tmp, body); fs.renameSync(tmp, target); }
  const levels = {}, years = new Set(), ids = new Set(), races = new Set(); let valued = 0, sup = 0;
  for (const r of rows) { levels[r.geography_level] = (levels[r.geography_level] ?? 0) + 1; years.add(r.year); ids.add(r.indicator_id); races.add(r.race_group); if (r.value === null) sup++; else valued++; }
  written[file] = { rows: rows.length, valued_rows: valued, null_rows: sup, bytes: Buffer.byteLength(body), geography_levels: levels, years: [...years].sort((a, b) => a - b), indicator_ids: [...ids].sort(), race_groups: [...races].sort() };
  console.log(`${file}: ${rows.length} rows, ${(Buffer.byteLength(body) / 1048576).toFixed(2)} MB`);
}
// stale outputs of earlier runs
for (const f of mine) if (!written[f] && fs.existsSync(path.join(OUT, f)) && !DRY) { fs.unlinkSync(path.join(OUT, f)); console.log('removed stale output', f); }

// ---- manifest + indicator metadata ----
const SRC = { acs5: 'U.S. Census Bureau, American Community Survey 5-Year Estimates (api.census.gov /data/<year>/acs/acs5)', acs1: 'U.S. Census Bureau, American Community Survey 1-Year Estimates (api.census.gov /data/<year>/acs/acs1)' };
const ITER_NOTE = 'ACS race-iteration table: White = iteration H (White alone, not Hispanic or Latino); Black, American Indian/Alaska Native, Asian, Native Hawaiian/Pacific Islander, Other, Mixed/other = iterations B-G (race alone or two-or-more races, any ethnicity); Hispanic = iteration I (any race). Groups overlap (Hispanic persons are inside B-G): never sum them. All = the all-race base table (or the sum of race-alone iterations A-G where the base table has a different layout).';
const BASIS = {
  acs_iteration: ['acs_iteration', ITER_NOTE],
  not_applicable: ['not_applicable', 'All-race table: no race iteration is published for this measure, so only the All row exists.'],
  nonhispanic_all: ['nonhispanic_all', 'ACS B03002: White, Black, American Indian/Alaska Native, Asian, Native Hawaiian/Pacific Islander, Other and Mixed/other are race ALONE (or two or more races) AMONG NON-HISPANIC residents; Hispanic = Hispanic or Latino of any race. The groups are mutually exclusive and sum to the total.'],
  alone_or_in_combination: ['mixed', 'ACS B02008-B02013: each group is people who reported that race ALONE OR IN COMBINATION with one or more other races, any ethnicity (White includes Hispanic). Groups OVERLAP (a Black-and-White person is counted in both): never sum them; the total is the all-race population.'],
  hispanic_origin: ['not_applicable', 'Hispanic or Latino residents by specific origin (ACS B03001); the denominator of the share is all Hispanic or Latino residents.'],
};
const metaFor = (s, acs1) => {
  const basis = s.race_basis ? BASIS[s.race_basis] : s.iter ? BASIS.acs_iteration : BASIS.not_applicable;
  const unit = s.kind === 'rate' ? 'percent_0_100' : s.unit === 'years' ? 'years' : s.unit === 'rate' ? 'rate' : 'count';
  const kind = s.kind === 'rate' ? 'share' : s.kind === 'count' ? 'count' : s.kind === 'median' ? 'duration' : 'ratio';
  const lines = (arr) => (arr ?? []).length;
  const def = s.kind === 'median' ? `Median from ${s.table}.` : s.kind === 'count' ? `Sum of ${lines(s.paths)} line(s) of ACS table ${s.table}.` : `100 x (sum of ${lines(s.num)} numerator line(s)) / (sum of ${lines(s.den)} denominator line(s)) of ACS table ${s.table}${s.denFrom ? ' and total population ' + s.denFrom.table : ''}.`;
  return {
    label: acs1 ? s.label + ' (ACS 1-year)' : s.label, domain: 'demographics', subtopic: s.subtopic, subtopic_label: SUBTOPIC[s.subtopic], unit, kind, decimals: s.decimals ?? 1, direction: 'neutral',
    comparableAcrossRaces: false, measureType: s.kind === 'count' ? 'count' : s.kind === 'median' ? 'median' : s.kind === 'ratio' ? 'ratio' : 'descriptive',
    definition: `${s.label}. ${def} Margins of error (90%) are carried; rates with a denominator under 100 are suppressed; medians with a coefficient of variation above 40% are suppressed.`,
    source: SRC[acs1 ? 'acs1' : 'acs5'] + `, table ${s.table}${s.raceGroup ? '' : s.iter ? ' and race iterations ' + s.table + 'A-' + s.table + 'I' : ''}`, vintage: acs1 ? '2010-2025 (ACS 1-year)' : '2009-2024 (ACS 5-year)',
    ...(s.per ? { per: s.per, unitLabel: s.per } : {}), race_basis: basis[0], race_basis_note: basis[1], estimate_type: 'survey estimate with margin of error (90%)',
  };
};
const metadata = {};
const idsPresent = new Set(Object.values(written).flatMap((w) => w.indicator_ids));
for (const s of SPECS) {
  if (idsPresent.has(s.id) && !metadata[s.id]) metadata[s.id] = metaFor(s, false);
  const a1 = s.id.replace(/^acs5_/, 'acs1_');
  if (idsPresent.has(a1) && !metadata[a1]) metadata[a1] = { ...metaFor(s, true), vintage: '2010-2025 (ACS 1-year)' };
}
for (const [id, m] of Object.entries(META_EXTRA)) if (idsPresent.has(id)) metadata[id] = m;
// precision_basis (registry field decided by main, 2026-12-24): what a missing row-level precision means. Row moe/se/counts always win.
//   moe = ACS margin of error carried; counts = rate with exact numerator and denominator; exact_count = complete decennial count or a median computed from it; modeled = PEP estimate, no sampling error published.
for (const [id, m] of Object.entries(metadata)) m.precision_basis = /^acs[15]_/.test(id) ? 'moe' : /^pep_/.test(id) ? 'modeled' : m.unit === 'percent_0_100' ? 'counts' : 'exact_count';
for (const [id, m] of Object.entries(metadata)) { const fs_ = Object.entries(written).filter(([, w]) => w.indicator_ids.includes(id)); const years = fs_.flatMap(([, w]) => w.years); m.files = fs_.map(([f]) => f); if (years.length) m.coverage = { years: [Math.min(...years), Math.max(...years)], geography_levels: [...new Set(fs_.flatMap(([, w]) => Object.keys(w.geography_levels)))].sort(), race_groups: [...new Set(fs_.flatMap(([, w]) => w.race_groups))].sort() }; }
const manifest = {
  domain: 'demographics', topic: 'Population demographics: race and ethnicity composition, age and sex, households and families, marital status, nativity and place of birth, language, ancestry, veterans, residence one year ago, group quarters, decennial census and population estimates',
  pulled_at: new Date().toISOString(), tiers: arg('tiers', 'all cached files'), script: 'scripts/data-pull/demographics (pull_acs.mjs, pull_census.mjs, pull_pep.mjs, build_outputs.mjs)', files: written,
};
if (!DRY) {
  fs.writeFileSync(MAN_FILE, JSON.stringify(manifest, null, 1));
  fs.writeFileSync(path.join(MAN, 'demographics_indicator_metadata.json'), JSON.stringify(metadata, null, 1));
}
console.log(`${Object.keys(written).length} files, ${Object.values(written).reduce((a, w) => a + w.rows, 0)} rows, ${Object.keys(metadata).length} indicators with metadata`);
