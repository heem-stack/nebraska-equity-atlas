// Writes the coverage ledger CSV (fix-reports/coverage-ledger-education-naep.csv) from the build summary and the probe matrix.
import fs from 'node:fs';
import { cells, SUBSCALES } from './plan.mjs';
const F = 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports';
const SC = 'C:/Users/meeha/gate-scratch/stat-verify/topic-education/naep';
const summ = JSON.parse(fs.readFileSync(`${SC}/summary_by_id.json`, 'utf8'));
const matrix = JSON.parse(fs.readFileSync(`${SC}/matrix_total.json`, 'utf8'));
const SRC = 'NCES NAEP Data Service API';
const EP = 'https://www.nationsreportcard.gov/DataService/GetAdhocData.aspx?type=data&jurisdiction=NE,NP&QCData=true';
const csv = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const COLS = ['measure', 'indicator_id', 'geography_level', 'race_group', 'first_year', 'last_year', 'years_missing', 'status', 'n_cells', 'n_suppressed', 'source', 'endpoint_or_file', 'note'];
const rows = [];
const add = (o) => rows.push(COLS.map((c) => csv(o[c])));

// assessment years of the NE cells per subject/scale/grade (primary sample)
const cellYears = {};
const SCALE_BY_SLUG = { math: 'MAT|MRPCM', math_number: 'MAT|MRPS1', math_measurement: 'MAT|MRPS2', math_geometry: 'MAT|MRPS3', math_data: 'MAT|MRPS4', math_algebra: 'MAT|MRPS5', reading: 'RED|RRPCM', reading_literary: 'RED|RRPS1', reading_info: 'RED|RRPS2', reading_task: 'RED|RRPS3', reading_use_info: 'RED|RRPS4', science: 'SCI|SRPCM', science_physical: 'SCI|SRPS1', science_earth: 'SCI|SRPS2', science_life: 'SCI|SRPS3', science2009: 'SCI|SRPUV', writing: 'WRI|WRIRP', reading_vocab: 'VOC|VOCRP' };
const PARENT = { 'MAT|MRPS': 'MAT|MRPCM', 'RED|RRPS': 'RED|RRPCM', 'SCI|SRPS': 'SCI|SRPCM' };
for (const c of cells()) { const parent = `${c.subject}|${c.scale}`; (cellYears[`${parent}|${c.grade}`] ??= new Set()).add(c.year); }
function expectedYears(slug, grade) {
  const k = SCALE_BY_SLUG[slug]; if (!k) return null;
  const p = Object.entries(PARENT).find(([pre]) => k.startsWith(pre)); const parent = p ? p[1] : k;
  return [...(cellYears[`${parent}|${grade}`] ?? [])].sort((a, b) => a - b);
}
const NOTE_BUCKET = { t1: 'Tier 1 (score / percent at or above Proficient by race): geo_indicators_education_naep_t1_state_*.json', t2: 'Tier 2: geo_indicators_education_naep_t2_state_*.json', part: 'geo_indicators_education_naep_participation_state_*.json' };
const geoRows = summ.filter((s) => ['t1', 't2', 'part'].includes(s.bucket));
for (const s of geoRows.sort((a, b) => (a.id + a.race).localeCompare(b.id + b.race))) {
  const m = s.id.match(/^nea_edu_naep_(.+?)_g(\d+)_/); const exp = expectedYears(m[1], +m[2]);
  const miss = exp ? exp.filter((y) => !s.years.includes(y)) : [];
  const allSup = s.nsup === s.n;
  const status = allSup ? 'suppressed' : (s.nsup > 0 || miss.length ? 'partially loaded' : 'loaded');
  const why = [];
  if (s.nsup) why.push(`${s.nsup} cell(s) not published by NAEP (reporting standards not met: fewer than 62 assessed students, or other error flag): value null`);
  if (miss.length) why.push(`years with no row: ${miss.join(' ')} (NAEP category not defined in those years, e.g. Two or more races before 2011, or no Nebraska sample)`);
  add({ measure: s.id, indicator_id: s.id, geography_level: s.level, race_group: s.race, first_year: s.years[0], last_year: s.years[s.years.length - 1], years_missing: (miss.length ? miss : (exp ? [] : [])).join(' '), status, n_cells: s.n, n_suppressed: s.nsup, source: s.bucket === 'part' ? 'NCES NAEP Technical Documentation (sample design tables)' : SRC, endpoint_or_file: NOTE_BUCKET[s.bucket], note: why.join('; ') || `${NOTE_BUCKET[s.bucket]}; se and 95% moe carried` });
}
// entity files, grouped
const grp = {};
for (const s of summ.filter((x) => ['sub', 'nat', 'r2'].includes(x.bucket))) {
  const k = `${s.bucket}|${s.gv || 'race'}`; const g = (grp[k] ??= { bucket: s.bucket, gv: s.gv || 'race', ids: new Set(), n: 0, nsup: 0, y: new Set(), races: new Set() });
  g.ids.add(s.id); g.n += s.n; g.nsup += s.nsup; s.years.forEach((y) => g.y.add(y)); g.races.add(s.race);
}
const BN = { sub: ['education_entities/naep_state_subgroups_*.json', 'Nebraska, non-race student groups and race x lunch/economic status (lookup file, not a geography shard)'], nat: ['education_entities/naep_nation_public_comparator_*.json', 'National public comparator (jurisdiction NP, geography_level nation, id NP): every statistic and variable, for gap comparison'], r2: ['education_entities/naep_state_r2_sample_*.json', 'Nebraska R2 sample (accommodations not permitted) where it duplicates an R3 year (2000) '] };
for (const g of Object.values(grp).sort((a, b) => (a.bucket + a.gv).localeCompare(b.bucket + b.gv))) {
  const y = [...g.y].sort((a, b) => a - b);
  add({ measure: `${BN[g.bucket][1]}: variable ${g.gv}`, indicator_id: `${g.ids.size} ids (e.g. ${[...g.ids][0]})`, geography_level: g.bucket === 'nat' ? 'nation' : 'state', race_group: [...g.races].sort().join(' '), first_year: y[0], last_year: y[y.length - 1], years_missing: '', status: g.nsup ? 'partially loaded' : 'loaded', n_cells: g.n, n_suppressed: g.nsup, source: SRC, endpoint_or_file: BN[g.bucket][0], note: 'staged as an entity/lookup file because a non-race student group cannot be keyed by race_group in the geography shards; years are the assessment years where NAEP publishes the variable for that subject and grade' });
}
// not published / out of scope (evidence from the probe matrix)
const nd = {};
for (const [k, v] of Object.entries(matrix)) { if (!Array.isArray(v)) continue; const ne = v.find((x) => x.j === 'NE'); if (!ne || ne.d) continue; const [s, sc, g, y] = k.split('|'); (nd[`${s}|${sc}|${g}`] ??= []).push(y); }
const SN = { MAT: 'mathematics', RED: 'reading', SCI: 'science', WRI: 'writing', CIV: 'civics', HIS: 'U.S. history', GEO: 'geography', TEL: 'technology and engineering literacy', ECN: 'economics', MUS: 'music', VIS: 'visual arts', VOC: 'reading vocabulary' };
for (const [k, ys] of Object.entries(nd).sort()) {
  const [s, sc, g] = k.split('|'); const nsample = [...new Set(ys.map((y) => parseInt(y)))].sort((a, b) => a - b);
  add({ measure: `NAEP ${SN[s]} (${sc}) ${g}`, indicator_id: '', geography_level: 'state', race_group: 'all', first_year: nsample[0], last_year: nsample[nsample.length - 1], years_missing: ys.join(' '), status: 'not publicly published', n_cells: 0, n_suppressed: ys.length, source: SRC, endpoint_or_file: EP + `&subject=${s}&grade=${g.slice(1)}&subscale=${sc}&variable=TOTAL&stattype=MN:MN`, note: 'API returns the Nebraska row with value 999 and isStatDisplayable 0 (no Nebraska state sample/results published for these years; national public NP data exist but the state is not reported)' });
}
const fixed = [
  ['NAEP results below state level (county, school district, school, ZIP, place)', 'county/place/zcta/school_district/school', 'NAEP samples schools for state, national and Trial Urban District reporting only; no sub-state geography is published for any state. The jurisdiction list in the API documentation has no Nebraska district code and Nebraska is not a Trial Urban District. Evidence: https://www.nationsreportcard.gov/api_documentation.aspx (Jurisdiction list: NE state only; TUDA list X*/Y* has no Nebraska city).'],
  ['Pooled multi-year NAEP', 'state', 'NAEP does not publish pooled multi-year estimates (assessment cycles are 2-4 years apart); for small race groups (Asian, NHPI, AIAN in some years) the only remedy is the SDRACE combined Asian/Pacific Islander category and the national public comparator. No pooled series is staged.'],
  ['NAEP grade 12 Nebraska', 'state', 'Nebraska did not participate in state-level grade 12 assessments: Nebraska rows return value 999 / isStatDisplayable 0 for 1990-2024 mathematics, reading, science (see not publicly published rows).'],
  ['NAEP participation and exclusion rates 2003-2011', 'state', 'The NCES technical documentation pages for 2003-2011 are not at the URL pattern used for 2013-2024 (HTTP 200 only for 2013+; older pages not located); the Data Service API has no response-rate statistic. Years 2013-2024 are staged (geo_indicators_education_naep_participation_state_*.json). Not yet pulled for 2003-2011.'],
  ['NAEP school lunch (NSLP) eligibility 2024', 'state', 'NAEP 2024 replaced National School Lunch Program eligibility (SLUNCH3, last published 2022) with economically disadvantaged status (ECONDIS); the two are not one series. SLUNCH3 query for 2024 returns an empty result.'],
  ['NAEP Hispanic-origin-inclusive race categories', 'state', 'Not published: NAEP race categories exclude Hispanic origin; no race alone or in combination series exists.'],
  ['NAEP race group Native Hawaiian/Pacific Islander (SDRACE)', 'state', 'Not separate in the trend variable SDRACE (combined with Asian); separate only in SRACE10 from 2011 (staged as _race10 ids; Nebraska NHPI cell is below the 62 reporting standard in every year probed).'],
];
for (const [m, lvl, note] of fixed) add({ measure: m, indicator_id: '', geography_level: lvl, race_group: 'all', first_year: '', last_year: '', years_missing: '', status: 'not publicly published', n_cells: 0, n_suppressed: 0, source: SRC, endpoint_or_file: 'https://www.nationsreportcard.gov/api_documentation.aspx', note });
const out = COLS.join(',') + '\n' + rows.map((r) => r.join(',')).join('\n') + '\n';
const f = `${F}/coverage-ledger-education-naep.csv`; fs.writeFileSync(f + '.tmp', out); fs.renameSync(f + '.tmp', f);
console.log('ledger rows', rows.length);
