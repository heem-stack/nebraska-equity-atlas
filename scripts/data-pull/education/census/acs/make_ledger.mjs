// Coverage ledger for scope A + C (+ scope B rows from ec_ledger.csv): coverage-ledger-education-census.csv
import fs from 'node:fs';
import path from 'node:path';
import { CATALOG, CATALOG_1YR, CATALOG_SD } from './catalog.mjs';
import { ROOT } from '../census_client.mjs';

const SCR = 'C:/Users/meeha/gate-scratch/stat-verify/topic-education/census';
const F = 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports';
const S = JSON.parse(fs.readFileSync(`${SCR}/build_stats_all.json`, 'utf8'));
const labelOf = {}, tableOf = {}, surveyOf = {}, firstTable = {};
for (const [cat, survey] of [[CATALOG, 'acs5'], [CATALOG_1YR, 'acs1'], [CATALOG_SD, 'acs5']]) for (const spec of cat) for (const ind of spec.indicators) {
  labelOf[ind.id] = ind.label; tableOf[ind.id] = spec.variants.map((v) => v.table + (spec.race ? 'A-I' : '')).join('/'); surveyOf[ind.id] = survey; firstTable[ind.id] = spec;
}
const q = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
const HDR = ['measure', 'indicator_id', 'geography_level', 'race_group', 'first_year', 'last_year', 'years_missing', 'status', 'n_cells', 'n_suppressed', 'source', 'endpoint_or_file', 'note'];
const rows = [];
const baseId = (id) => id.replace(/_rural_pool$/, '');
const geoParam = { state: 'for=state:31', county: 'for=county:*&in=state:31', place: 'for=place:*&in=state:31', tract: 'for=tract:*&in=state:31&in=county:*', zcta: 'for=zip code tabulation area:*', school_district: 'for=school district (unified):*&in=state:31', region: 'aggregated from county rows over the pools in geo_rural_classification.json' };
const fileOf = {}; for (const o of S.outputs) for (const id of o.indicator_ids) (fileOf[id] ??= new Set()).add(o.file);
const levelsPlanned = {};
for (const [k, years] of Object.entries(S.planned)) { const [id, lvl] = k.split('|'); (levelsPlanned[id] ??= {})[lvl] = years; }
const seen = new Set();
for (const [k, st] of Object.entries(S.stats).sort()) {
  const [id, lvl, race] = k.split('|'); seen.add(`${id}|${lvl}`);
  const plan = (S.planned[`${id}|${lvl}`] ?? []);
  const have = new Set(st.years); const missing = plan.filter((y) => !have.has(y));
  const unw = S.unwritten?.[k]; const fine = ['place', 'tract', 'zcta', 'school_district'].includes(lvl);
  const nonsup = st.rows - st.sup;
  let status = nonsup > 0 ? (missing.length ? 'partially loaded' : 'loaded') : 'suppressed';
  const notes = [];
  if (fine) notes.push(lvl === 'zcta' ? 'anchor vintages 2015, 2019, 2024 only (volume)' : 'anchor vintages 2010, 2014, 2019, 2024 only (volume; intermediate overlapping 5-year windows not staged)');
  if (fine && nonsup > 0) status = missing.length ? 'partially loaded' : 'partially loaded';
  if (missing.length) notes.push(`no row in vintages ${missing.join(',')} (zero population in the group or no estimate; see absent counts)`);
  if (unw) notes.push(`${unw.n} suppressed small-area race cells (${Object.entries(unw.reasons).map(([a, b]) => a + ':' + b).join(',')}) counted but NOT written at this level (volume)`);
  if (Object.keys(st.reasons).length) notes.push('suppressed rows: ' + Object.entries(st.reasons).map(([a, b]) => `${a}:${b}`).join(','));
  const survey = surveyOf[baseId(id)] ?? 'acs5';
  rows.push([labelOf[baseId(id)] + (id.endsWith('_rural_pool') ? ' (pooled area)' : ''), id, lvl, race, st.years[0], st.years[st.years.length - 1], missing.join(';'), status, st.rows, st.sup, `Census ACS ${survey === 'acs1' ? '1-year' : '5-year'} ${tableOf[baseId(id)] ?? 'B14007/B15002 backfill'}`, `https://api.census.gov/data/<year>/acs/${survey}?get=NAME,group(${(tableOf[baseId(id)] ?? '').split('/')[0].replace('A-I', '')}[A-I])&${geoParam[lvl]}`, notes.join(' | ')]);
}
// race groups / levels with only suppressed or zero cells (never a row) : list per id x level x race that has unwritten cells but no rows
for (const [k, u] of Object.entries(S.unwritten ?? {})) {
  if (S.stats[k]) continue; const [id, lvl, race] = k.split('|');
  rows.push([labelOf[baseId(id)], id, lvl, race, '', '', (S.planned[`${id}|${lvl}`] ?? []).join(';'), 'suppressed', 0, u.n, `Census ACS 5-year ${tableOf[baseId(id)]}`, `https://api.census.gov/data/<year>/acs/acs5?get=NAME,group(...)&${geoParam[lvl]}`, `every cell suppressed (${Object.entries(u.reasons).map(([a, b]) => a + ':' + b).join(',')}); ${u.n} cells counted, no row written at this small-area level`]);
}
// zero population / no estimate (never a row) per id x level
for (const [k, a] of Object.entries(S.absent)) { const [id, lvl] = k.split('|'); if (!a.zero_den && !a.no_estimate) continue;
  rows.push([labelOf[baseId(id)] ?? id, id, lvl, 'all races (aggregate of the absent cells)', '', '', '', 'not publicly published', a.zero_den + a.no_estimate, 0, 'Census ACS', '', `cells with no row: ${a.zero_den} zero-population denominators (group has no residents in the universe, so a rate is undefined), ${a.no_estimate} with no estimate in the API`]); }
// scope-level negative / limitation rows
const NEG = [
  ['ACS 5-year 2025 vintage (2021-2025)', 'all acs5 ids', 'all', 'all', '', '', '2025', 'not publicly published', 0, 0, 'Census Data API', 'https://api.census.gov/data/2025/acs/acs5/groups.json', 'HTTP 404 / no groups listed as of 2026-12-24 (probe_groups.log); latest 5-year vintage is 2024'],
  ['ACS 1-year 2020', 'all acs1 ids', 'all', 'all', '', '', '2020', 'not publicly published', 0, 0, 'Census Data API', 'https://api.census.gov/data/2020/acs/acs1/groups.json', 'the 2020 1-year standard release was cancelled (experimental tables only); no row for 2020'],
  ['ACS 1-year B15002A-I below 65,000 population', 'nea_edu_acs1_b15002_*', 'county/place', 'all', '', '', '', 'not publicly published', 0, 0, 'Census Data API', '', 'ACS 1-year is published only for geographies of 65,000+ people; smaller counties and places appear in the 5-year ids instead; no 1-year ZCTA or tract exists'],
  ['Educational attainment detail by race for 2010-2011 5-year (B15003 does not exist before 2012; B15002A-I exist only in the 1-year product)', 'nea_edu_acs1_b15002_*', 'county/place/zcta/tract', 'race groups', '', '', '', 'not publicly published', 0, 0, 'Census Data API', '', 'no 5-year race iteration of GED / regular diploma / associate / bachelor detail exists; the 5-year race tables C15002A-I collapse attainment to four levels (loaded as ids nea_edu_acs_c15002_*)'],
  ['2010 Census / 2020 Census educational attainment (decennial SF3, DHC)', 'none', 'all', 'all', '', '', '2010;2020', 'not publicly published', 0, 0, 'Census Bureau', 'https://api.census.gov/data/2010/dec/sf1/variables.json; https://api.census.gov/data/2020/dec/dhc/variables.json', 'the 2010 and 2020 decennial censuses carried no educational attainment or school enrollment question (SF3 was discontinued after 2000); ACS is the only Census source for these measures'],
  ['NCES EDGE ACS-ED school-district tabulations (bulk file)', 'none', 'school_district', 'all', '', '', '', 'not publicly published', 0, 0, 'NCES EDGE', 'https://nces.ed.gov/programs/edge/Demographic/ACS (robots.txt does not disallow /programs/edge)', 'EDGE ACS-ED data is served only through an interactive Table Viewer (POST /TableViewer/...), no bulk file; replaced by the same ACS tables pulled directly from the Census API school-district geographies (loaded as nea_edu_acs_sd_* in education_entities)'],
  ['ACS school-district geography: elementary and secondary districts', 'nea_edu_acs_sd_*', 'school_district', 'all', '', '', '', 'not publicly published', 0, 0, 'Census Data API', 'https://api.census.gov/data/<year>/acs/acs5?get=NAME,B01001_001E&for=school district (elementary):*&in=state:31', `probe results (vintage: districts): ${JSON.stringify(S.probe ?? 'see acs_pull_log.json')}; Nebraska has unified districts only in the API (its elementary-only and high-school-only districts are served inside the unified geography)`],
  ['Tract/ZCTA/place intermediate vintages (overlapping 5-year windows) for new ids', 'all new acs5 ids', 'place/tract/zcta/school_district', 'all', '', '', 'non-anchor vintages', 'not yet pulled', 0, 0, 'Census Data API', '', 'staged: place/tract/school district 2010, 2014, 2019, 2024; ZCTA 2015, 2019, 2024 (ZCTA user scope starts 2015). Other vintages overlap by 4 of 5 years; they can be pulled with pull.mjs by widening FINE_ANCHORS in lib.mjs'],
  ['C15010 field of degree before 2013; B28006 before 2017', 'nea_edu_acs_c15010_*; nea_edu_acs_b28006_*', 'all', 'all', '', '', '2010-2012; 2010-2016', 'not publicly published', 0, 0, 'Census Data API', '', 'C15010A-I and B28006 do not exist in earlier ACS 5-year vintages (groups.json inventory)'],
  ['B14007 detail (kindergarten, grades 1-12 separately) before 2012', 'nea_edu_acs_b14007_preschool_kindergarten_students etc.', 'all', 'race groups', '', '', '2010-2011', 'partially loaded', 0, 0, 'Census Data API', '', '2010-2011 use C14007A-I (preschool+kindergarten, grades 1-8, grades 9-12): the loaded series are defined on those combined levels so they are comparable across the switch; existing id acs5_b14007_preschool_students and acs5_b14007_k12_students cannot be backfilled (preschool is not separable from kindergarten, K-12 is not separable from preschool in C14007)'],
];
for (const r of NEG) rows.push(r);
const out = [HDR.join(','), ...rows.map((r) => r.map(q).join(','))];
// scope B rows (early childhood) from the earlier ledger, if present
const ec = `${SCR}/ec_ledger.csv`;
let ecN = 0;
if (fs.existsSync(ec)) { const lines = fs.readFileSync(ec, 'utf8').split(/\r?\n/).filter(Boolean); if (lines[0].startsWith('measure,')) for (const l of lines.slice(1)) { out.push(l); ecN++; } }
fs.writeFileSync(path.join(F, 'coverage-ledger-education-census.csv'), out.join('\n') + '\n');
console.log('ledger rows', rows.length, 'ec rows', ecN);
