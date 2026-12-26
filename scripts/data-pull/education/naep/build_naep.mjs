// Offline builder: reads the cached NAEP Data Service responses (see plan.mjs) and writes the staged files.
// Run after pull_naep.mjs.  node build_naep.mjs
import fs from 'node:fs';
import path from 'node:path';
import { naepCached, REPO } from './naep_api.mjs';
import { plan } from './plan.mjs';
import { fetchPages, parseNebraska } from './fetch_participation.mjs';

const PUB = path.join(REPO, 'public', 'data');
const ENT = path.join(PUB, 'education_entities');
fs.mkdirSync(ENT, { recursive: true });
const t0 = Date.now();

// ---------- vocab ----------
const STAT = {
  'MN:MN': 'score', 'RP:RP': 'share_students', 'ALC:BB': 'pct_below_basic', 'ALC:AB': 'pct_at_or_above_basic', 'ALC:AP': 'pct_at_or_above_proficient',
  'ALC:AD': 'pct_advanced', 'ALD:BA': 'pct_at_basic', 'ALD:PR': 'pct_at_proficient', 'SD:SD': 'score_sd',
  'PC:P1': 'score_p10', 'PC:P2': 'score_p25', 'PC:P5': 'score_p50', 'PC:P7': 'score_p75', 'PC:P9': 'score_p90',
};
export const STAT_META = {
  score: { label: 'average scale score', unit: 'index', kind: 'score', decimals: 1, direction: 'higher_better', measureType: 'mean', comparable: false },
  share_students: { label: 'share of assessed public school students in the group (weighted, percent)', unit: 'percent_0_100', kind: 'share', decimals: 1, direction: 'neutral', measureType: 'composition', comparable: false },
  pct_below_basic: { label: 'percent of students below Basic', unit: 'percent_0_100', kind: 'share', decimals: 1, direction: 'lower_better', measureType: 'share', comparable: true },
  pct_at_or_above_basic: { label: 'percent of students at or above Basic', unit: 'percent_0_100', kind: 'share', decimals: 1, direction: 'higher_better', measureType: 'share', comparable: true },
  pct_at_or_above_proficient: { label: 'percent of students at or above Proficient', unit: 'percent_0_100', kind: 'share', decimals: 1, direction: 'higher_better', measureType: 'share', comparable: true },
  pct_advanced: { label: 'percent of students at Advanced', unit: 'percent_0_100', kind: 'share', decimals: 1, direction: 'higher_better', measureType: 'share', comparable: true },
  pct_at_basic: { label: 'percent of students at the Basic level only', unit: 'percent_0_100', kind: 'share', decimals: 1, direction: 'neutral', measureType: 'share', comparable: true },
  pct_at_proficient: { label: 'percent of students at the Proficient level only', unit: 'percent_0_100', kind: 'share', decimals: 1, direction: 'neutral', measureType: 'share', comparable: true },
  score_sd: { label: 'standard deviation of scale scores', unit: 'index', kind: 'score', decimals: 1, direction: 'neutral', measureType: 'descriptive', comparable: false },
  score_p10: { label: '10th percentile scale score', unit: 'index', kind: 'score', decimals: 1, direction: 'higher_better', measureType: 'descriptive', comparable: false },
  score_p25: { label: '25th percentile scale score', unit: 'index', kind: 'score', decimals: 1, direction: 'higher_better', measureType: 'descriptive', comparable: false },
  score_p50: { label: '50th percentile (median) scale score', unit: 'index', kind: 'score', decimals: 1, direction: 'higher_better', measureType: 'descriptive', comparable: false },
  score_p75: { label: '75th percentile scale score', unit: 'index', kind: 'score', decimals: 1, direction: 'higher_better', measureType: 'descriptive', comparable: false },
  score_p90: { label: '90th percentile scale score', unit: 'index', kind: 'score', decimals: 1, direction: 'higher_better', measureType: 'descriptive', comparable: false },
};
STAT_META.response_rate = { label: 'weighted student response rate (percent of sampled, eligible students who were assessed)', unit: 'percent_0_100', kind: 'share', decimals: 1, direction: 'higher_better', measureType: 'share', comparable: false };
STAT_META.excl_swd = { label: 'weighted percent of all students who were students with disabilities and excluded from the assessment', unit: 'percent_0_100', kind: 'share', decimals: 2, direction: 'neutral', measureType: 'share', comparable: false };
STAT_META.excl_ell = { label: 'weighted percent of all students who were English learners and excluded from the assessment', unit: 'percent_0_100', kind: 'share', decimals: 2, direction: 'neutral', measureType: 'share', comparable: false };
const TIER1 = new Set(['score', 'pct_at_or_above_proficient']);

const SUBJ = { // key = subject|scale
  'MAT|MRPCM': ['math', 'mathematics'], 'MAT|MRPS1': ['math_number', 'mathematics number properties and operations subscale'], 'MAT|MRPS2': ['math_measurement', 'mathematics measurement subscale'],
  'MAT|MRPS3': ['math_geometry', 'mathematics geometry subscale'], 'MAT|MRPS4': ['math_data', 'mathematics data analysis, statistics and probability subscale'], 'MAT|MRPS5': ['math_algebra', 'mathematics algebra subscale'],
  'RED|RRPCM': ['reading', 'reading'], 'RED|RRPS1': ['reading_literary', 'reading literary experience subscale'], 'RED|RRPS2': ['reading_info', 'reading gain information subscale'],
  'RED|RRPS3': ['reading_task', 'reading perform a task subscale'], 'RED|RRPS4': ['reading_use_info', 'reading gain and use information subscale'],
  'SCI|SRPCM': ['science', 'science (1990 framework)'], 'SCI|SRPS1': ['science_physical', 'science physical science subscale'], 'SCI|SRPS2': ['science_earth', 'science earth science subscale'], 'SCI|SRPS3': ['science_life', 'science life science subscale'],
  'SCI|SRPUV': ['science2009', 'science (2009 framework)'], 'WRI|WRIRP': ['writing', 'writing'], 'VOC|VOCRP': ['reading_vocab', 'reading meaning vocabulary'],
};
const RACE = { 'White': 'white', 'Black': 'black', 'Hispanic': 'hispanic', 'Asian/Pacific Islander': 'asian', 'Asian': 'asian', 'American Indian/Alaska Native': 'aian',
  'Native Hawaiian/Other Pacific Islander': 'nhpi', 'Two or more races': 'multiracial', 'Unclassified': 'other', 'Other': 'other', 'All students': 'all' };
const NONRACE_VARS = new Set(['GENDER', 'SLUNCH3', 'ECONDIS', 'IEP', 'LEP', 'PARED', 'UTOL4']);
const VARNAME = { GENDER: 'gender', SLUNCH3: 'national_school_lunch_eligibility', ECONDIS: 'economically_disadvantaged', IEP: 'students_with_disabilities', LEP: 'english_learner', PARED: 'parental_education', UTOL4: 'school_location' };

const r4 = (x) => (x === null || x === undefined ? null : Math.round(x * 1e4) / 1e4);
const period = (y) => `${y - 1}-${String(y).slice(2)}`;

function decodeFlag(err) {
  const bits = { 1: 'reporting standards not met', 2: 'extreme p', 4: 'high CV', 8: 'non-accommodated sample', 16: 'exclusion list', 32: 'non-qualified variable', 64: 'no data', 128: 'rounds to zero (#)', 256: 'SE not applicable', 512: 'race note', 2048: 'response rate below 85%', 4096: 'response rate below 50%', 32768: 'zero response rate', 131072: 'jurisdiction note', 4194304: 'race note 2', 8388608: 'race note 3', 16777216: 'IEP note', 33554432: 'IEP2009 note' };
  return Object.entries(bits).filter(([b]) => err & +b).map(([, t]) => t);
}
function reason(err) {
  if (err & 1) return 'reporting standards not met';
  if (err & 4096) return 'response rate below 50% (reporting standards not met)';
  if (err & 32768) return 'zero percent response rate';
  if (err & 16) return 'excluded from reporting (NAEP exclusion list)';
  if (err & 128) return 'rounds to zero (NAEP symbol #); exact value not published';
  return 'not displayable (NAEP isStatDisplayable = 0)';
}

// ---------- gather ----------
// recs: one per (cell, call, stat record)
const calls = plan();
const recs = [];
let missing = 0;
for (const c of calls) {
  let body = naepCached(c.params);
  if (!body) { missing++; continue; }
  if (!Array.isArray(body.result) && c.stats.includes(',')) {
    // the combined call failed as a whole (e.g. achievement levels do not exist for the vocabulary scale): use the per-statistic calls the puller cached
    const parts = c.stats.split(',').map((st) => naepCached({ ...c.params, stattype: st })).filter((b) => b && Array.isArray(b.result));
    body = { result: parts.flatMap((b) => b.result), serviceVersion: parts[0]?.serviceVersion };
  }
  if (!Array.isArray(body.result)) continue;
  for (const x of body.result) {
    recs.push({ subject: c.c.subject, scale: c.c.scale, grade: c.c.grade, year: c.c.year, ys: c.c.ys, sample: c.c.sample, kind: c.kind,
      stat: x.stattype, jur: x.jurisdiction, variable: x.variable, vv: String(x.varValue), label: x.varValueLabel,
      value: x.value, se: x.stdError, n: x.cellN, cv: x.StatCV, disp: x.isStatDisplayable, err: x.errorFlag, service: body.serviceVersion });
  }
}
console.log('records', recs.length, 'calls not cached', missing);
if (missing) { console.log('WARNING: some planned calls are not cached yet; build is partial'); }

// sample choice per (subject,scale-composite,grade,year): R3 when it has NE data (cells only exist when displayable), else R2
const chosen = new Map(); // key subject|grade|year -> sample
for (const c of calls) { if (c.kind !== 'main') continue; const k = `${c.c.subject}|${c.c.scale}|${c.c.grade}|${c.c.year}`; const cur = chosen.get(k); if (!cur || (c.c.sample === 'R3')) chosen.set(k, c.c.sample); }
const isPrimary = (r) => { const parent = r.scale; return chosen.get(`${r.subject}|${parent}|${r.grade}|${r.year}`) === r.sample || (SUBS_PARENT[r.scale] && chosen.get(`${r.subject}|${SUBS_PARENT[r.scale]}|${r.grade}|${r.year}`) === r.sample); };
const SUBS_PARENT = { MRPS1: 'MRPCM', MRPS2: 'MRPCM', MRPS3: 'MRPCM', MRPS4: 'MRPCM', MRPS5: 'MRPCM', RRPS1: 'RRPCM', RRPS2: 'RRPCM', RRPS3: 'RRPCM', RRPS4: 'RRPCM', SRPS1: 'SRPCM', SRPS2: 'SRPCM', SRPS3: 'SRPCM' };

// total sample n per (cell, jur) for RP denominators
const totalN = new Map();
for (const r of recs) if (r.variable === 'TOTAL' && r.stat === 'MN:MN') totalN.set(`${r.subject}|${r.scale}|${r.grade}|${r.ys}|${r.jur}`, r.n);

const idOf = (r, statSlug, suffix = '') => `nea_edu_naep_${SUBJ[`${r.subject}|${r.scale}`][0]}_g${r.grade}_${statSlug}${suffix}`;
const subjName = (r) => SUBJ[`${r.subject}|${r.scale}`][1];
const labelOf = (r, statSlug, suffix) => `NAEP grade ${r.grade} ${subjName(r)}: ${STAT_META[statSlug].label}${suffix === '_race10' ? ' (2011 race categories)' : ''}`;

const skipped = { noData: 0, nonQualified: 0 };
function mkRow(r, statSlug, extra) {
  const m = STAT_META[statSlug];
  const structural = !r.disp && (r.err & (32 | 64));
  if (structural) { skipped.noData++; return null; }
  const hasVal = r.disp === 1 && r.value !== 999 && !(r.err & 1) && typeof r.value === 'number';
  const se = typeof r.se === 'number' && r.se >= 0 && hasVal ? r.se : null;
  const den = statSlug === 'share_students' ? (totalN.get(`${r.subject}|${r.scale}|${r.grade}|${r.ys}|${r.jur}`) ?? null) : (r.n > 0 ? r.n : null);
  const row = {
    indicator_id: extra.id, indicator: extra.label, domain: 'education',
    geography_id: r.jur === 'NE' ? '31' : 'NP', geography_level: r.jur === 'NE' ? 'state' : 'nation', geography_name: r.jur === 'NE' ? 'Nebraska' : 'United States (national public schools)',
    race_group: extra.race_group, raceth_label: extra.raceth_label, year: r.year, period: period(r.year),
    value: hasVal ? r4(r.value) : null, unit: m.unit,
    se: se === null ? null : r4(se), moe: se === null ? null : r4(1.96 * se), moe_level: se === null ? null : 0.95,
    denominator: den, suppressed: !hasVal,
    source: 'NCES, National Assessment of Educational Progress (NAEP), NAEP Data Service API', vintage: String(r.year),
    quality_flag: `errorFlag=${r.err}; isStatDisplayable=${r.disp}; sample=${r.sample}${decodeFlag(r.err).length ? ' [' + decodeFlag(r.err).join(', ') + ']' : ''}`,
    sample: r.sample,
  };
  if (!hasVal) row.suppression_reason = reason(r.err);
  if (extra.group_var) { row.student_group_variable = extra.group_var; row.student_group = extra.group; row.student_group_code = extra.code; }
  return row;
}

const out = { t1: [], t2: [], sub: [], nat: [], r2: [] };
for (const r of recs) {
  const stat = STAT[r.stat]; if (!stat) continue;
  if (!SUBJ[`${r.subject}|${r.scale}`]) continue;
  const prim = isPrimary(r);
  const isSub = !!SUBS_PARENT[r.scale];
  if (isSub && stat !== 'score') continue;
  const isRaceVar = r.variable === 'SDRACE' || r.variable === 'TOTAL';
  const isRace10 = r.variable === 'SRACE10';
  const isCross = r.variable.includes('+');
  const isNon = NONRACE_VARS.has(r.variable);
  let row = null, bucket = null;
  if (isRaceVar || isRace10) {
    const suffix = isRace10 ? '_race10' : '';
    const rg = RACE[r.label] ?? 'other';
    const id = idOf(r, stat, suffix);
    const labl = r.variable === 'SDRACE' && r.label === 'Asian/Pacific Islander' ? 'Asian and Pacific Islander' : (r.label === 'Native Hawaiian/Other Pacific Islander' ? 'Native Hawaiian or Other Pacific Islander' : r.label);
    if (r.variable === 'TOTAL' && stat === 'share_students') continue; // 100% by construction
    if (isRace10 && !TIER1.has(stat) && stat !== 'pct_at_or_above_basic' && stat !== 'share_students') continue; // keep the 2011-categories family small
    row = mkRow(r, stat, { id, label: labelOf(r, stat, suffix), race_group: rg, raceth_label: labl });
    if (!row) continue;
    row.race_basis_variable = isRace10 ? 'SRACE10' : (r.variable === 'TOTAL' ? 'TOTAL' : 'SDRACE');
    if (r.jur === 'NP') bucket = 'nat'; else if (!prim) bucket = 'r2'; else bucket = (TIER1.has(stat) && !isRace10 && !isSub) ? 't1' : 't2';
  } else if (isNon || isCross) {
    if (!['score', 'pct_at_or_above_basic', 'pct_at_or_above_proficient', 'share_students', 'pct_below_basic', 'pct_advanced'].includes(stat)) { if (r.jur !== 'NP') continue; }
    if (isSub) continue;
    const parts = r.variable.split('+');
    const codes = r.vv.split('+');
    const labs = r.label.split('+');
    const varslug = isCross ? 'race_by_' + VARNAME[parts[1]] : VARNAME[r.variable];
    const id = idOf(r, stat, '_by_' + varslug);
    let rg = 'all';
    if (isCross) rg = RACE[labs[0]] ?? 'other';
    row = mkRow(r, stat, { id, label: labelOf(r, stat, '').replace(': ', ` by ${varslug.replace(/_/g, ' ')}: `), race_group: rg, raceth_label: isCross ? labs[0] : 'All students', group_var: r.variable, group: isCross ? labs[1] : r.label, code: r.vv });
    if (!row) continue;
    bucket = r.jur === 'NP' ? 'nat' : (prim ? 'sub' : 'r2');
  } else continue;
  out[bucket].push(row);
}
console.log({ skipped });
for (const k of Object.keys(out)) console.log(k, out[k].length);
if (missing && !process.argv.includes('--partial-ok')) { console.log('Plan not fully cached: stop (use --partial-ok to inspect)'); process.exit(missing ? 2 : 0); }

// ---------- participation / exclusion (NCES Technical Documentation, state level) ----------
await fetchPages();
out.part = [];
for (const p of parseNebraska()) {
  const sj = p.subject === 'mathematics' ? ['math', 'mathematics'] : ['reading', 'reading'];
  for (const stat of ['response_rate', 'excl_swd', 'excl_ell']) {
    out.part.push({ indicator_id: `nea_edu_naep_${sj[0]}_g${p.grade}_${stat}`, indicator: `NAEP grade ${p.grade} ${sj[1]}: ${STAT_META[stat].label}`, domain: 'education',
      geography_id: '31', geography_level: 'state', geography_name: 'Nebraska', race_group: 'all', raceth_label: 'All students', year: p.year, period: period(p.year),
      value: p[stat], unit: 'percent_0_100', suppressed: false, source: 'NCES, NAEP Technical Documentation (sample design): weighted student response and exclusion rates, state assessments', vintage: String(p.year),
      quality_flag: 'published to 2 decimals; no standard error or counts published (reliability unknown); ' + (p.year >= 2017 ? 'denominator described as all eligible students' : 'denominator described as all students'), source_url: p.url });
  }
}
console.log('part', out.part.length);
// ---------- write ----------
if (process.argv.includes('--partial-ok')) { console.log('partial run: not writing files'); process.exit(0); }
const MAXB = 20 * 1024 * 1024;
const written = [];
function atomicWrite(file, text) { const tmp = file + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, text); fs.renameSync(tmp, file); }
function writeChunks(dir, base, rows, sortKey) {
  rows.sort((a, b) => (a.indicator_id + a.year + a.race_group + (a.student_group ?? '') + a.geography_id).localeCompare(b.indicator_id + b.year + b.race_group + (b.student_group ?? '') + b.geography_id));
  const parts = []; let cur = [], size = 0;
  for (const r of rows) { const js = JSON.stringify(r); if (size + js.length > MAXB && cur.length) { parts.push(cur); cur = []; size = 0; } cur.push(js); size += js.length + 1; }
  if (cur.length) parts.push(cur);
  parts.forEach((p, i) => {
    const name = parts.length > 1 ? `${base}_p${i + 1}.json` : `${base}.json`;
    const text = '[' + p.join(',') + ']';
    atomicWrite(path.join(dir, name), text);
    written.push({ file: path.relative(PUB, path.join(dir, name)).replace(/\\/g, '/'), rows: p.length, mb: +(text.length / 1048576).toFixed(2) });
  });
}
const yrs = (rows) => { const y = rows.map((r) => r.year); return `${Math.min(...y)}_${Math.max(...y)}`; };
writeChunks(PUB, `geo_indicators_education_naep_t1_state_${yrs(out.t1)}`, out.t1);
writeChunks(PUB, `geo_indicators_education_naep_t2_state_${yrs(out.t2)}`, out.t2);
writeChunks(PUB, `geo_indicators_education_naep_participation_state_${yrs(out.part)}`, out.part);
writeChunks(ENT, `naep_state_subgroups_${yrs(out.sub)}`, out.sub);
writeChunks(ENT, `naep_nation_public_comparator_${yrs(out.nat)}`, out.nat);
writeChunks(ENT, `naep_state_r2_sample_${yrs(out.r2)}`, out.r2);
console.log(written);
atomicWrite(path.join('C:/Users/meeha/gate-scratch/stat-verify/topic-education/naep', 'written_files.json'), JSON.stringify(written, null, 1));
console.log('elapsed s', Math.round((Date.now() - t0) / 1000));

// ---------- metadata + manifest ----------
const SC = 'C:/Users/meeha/gate-scratch/stat-verify/topic-education/naep';
const MAN = path.join(REPO, 'scripts', 'data-pull', 'manifests');
const geoRows = [...out.t1, ...out.t2, ...out.part];
const byId = new Map();
for (const r of geoRows) { if (!byId.has(r.indicator_id)) byId.set(r.indicator_id, []); byId.get(r.indicator_id).push(r); }
const tierOf = (id) => (out.t1.some((r) => r.indicator_id === id) ? 1 : 2);
const RACE_BASIS = 'NAEP school-reported race/ethnicity. SDRACE ("used to report trends"): White, Black, Hispanic, Asian/Pacific Islander (Asian and Native Hawaiian/Pacific Islander combined, stored as asian and labelled "Asian and Pacific Islander" (source label Asian/Pacific Islander)), American Indian/Alaska Native, Two or more races (defined from 2011; before 2011 such students were "unclassified", NAEP note), All students. White, Black, Asian and AIAN exclude Hispanic origin (Hispanic is its own category); groups are mutually exclusive and sum to all students. The _race10 ids use SRACE10 (2011 federal guidelines, 2011 onward): Asian alone and Native Hawaiian/Other Pacific Islander (nhpi) are separate. Never sum across the SDRACE and SRACE10 families.';
const RELI = 'NAEP is a sample survey of public school students (schools and students sampled, weighted). Each row carries the NAEP standard error (se, from QCData stdError), moe = 1.96*se at moe_level 0.95, and denominator = the unweighted number of assessed students in the group (cellN). Source flags verbatim in quality_flag (errorFlag, isStatDisplayable). Groups with fewer than 62 assessed students (NCES reporting standard) or other flags are not published: value null, suppressed true, reason "reporting standards not met". Statistics are estimates with sampling error: differences between groups or years are significant only when they exceed the standard error of the difference (NAEP publishes significance tests; not carried).';
const meta = {};
for (const [id, rows] of byId) {
  const m = id.match(/^nea_edu_naep_(.+?)_g(\d+)_(score_p\d+|score_sd|score|share_students|response_rate|excl_swd|excl_ell|pct_[a-z_]+?)(_race10)?$/);
  const statSlug = m[3]; const sm = STAT_META[statSlug];
  const years = [...new Set(rows.map((r) => r.year))].sort((a, b) => a - b);
  const races = [...new Set(rows.map((r) => r.race_group))].sort();
  const sample = rows[0];
  const subjLabel = Object.values(SUBJ).find((v) => v[0] === m[1])?.[1];
  const isPart = ['response_rate', 'excl_swd', 'excl_ell'].includes(m[3]);
  const suffix = m[4] ? ' (2011 race categories)' : '';
  meta[id] = {
    label: sample.indicator, domain: 'education', unit: sm.unit, kind: sm.kind, measureType: sm.measureType, decimals: sm.decimals, direction: sm.direction, comparableAcrossRaces: sm.comparable,
    definition: `NAEP grade ${m[2]} ${subjLabel}${suffix}, Nebraska public schools: ${sm.label}. State level only (NAEP publishes Nebraska results for the state; there is no county, district or school result and no Trial Urban District in Nebraska). Years ${years[0]}-${years[years.length - 1]} (${years.length} assessment years: ${years.join(', ')}); race groups ${races.join(', ')}. Scale scores run 0-500; achievement levels (Basic, Proficient, Advanced) are NAEP trial achievement levels.`,
    source: 'NCES, National Assessment of Educational Progress (NAEP), NAEP Data Service API (https://www.nationsreportcard.gov/DataService/GetAdhocData.aspx)',
    vintage: `NAEP assessment years ${years[0]}-${years[years.length - 1]}; Data Service version ${[...new Set(recs.map((r) => r.service))].filter(Boolean).join(', ')}; retrieved 2026-12-24`,
    race_basis: RACE_BASIS,
    reliability_note: RELI,
    pooled: false,
    pool_definition: null,
    sub_topic: 'education_naep',
    tier: tierOf(id),
    year_convention: 'year = NAEP assessment year (spring of the school year that ends in that year); period = school year, e.g. 2024 = 2023-24 (same as legacy education.naep_* ids; CRDC end-year convention).',
    per_denominator: m[3] === 'share_students' ? 'denominator = unweighted assessed students in the whole Nebraska sample for that subject, grade and year (the share is a weighted percent of all assessed students)' : 'denominator = unweighted assessed students in the race group (NAEP cellN); the statistic is a weighted estimate, not numerator/denominator',
    trend_notes: 'Sample: R3 = accommodations permitted (default, used from 2000 where available); R2 = accommodations not permitted (the only Nebraska sample for 1990-1996 math, 1992-1994 reading and 1996 science; flagged in quality_flag and the sample field); 2000 R2 duplicates are in education_entities/naep_state_r2_sample_*.json. 2011: race categories changed (Two or more races separate from "unclassified"; SRACE10 splits Asian and NHPI). 2017 onward: digitally based assessment (mode change). 2024: NAEP replaced NSLP eligibility with economic-disadvantage status (no race-by-NSLP series continues across 2022-2024).',
    first_year: years[0], last_year: years[years.length - 1], years,
  };
}
for (const [id, mm] of Object.entries(meta)) if (/_(response_rate|excl_swd|excl_ell)$/.test(id)) {
  mm.source = 'NCES, NAEP Technical Documentation, Sample Design: weighted student response and exclusion rates, state assessments (https://nces.ed.gov/nationsreportcard/tdw/sample_design/)';
  mm.race_basis = 'All students only: NAEP does not publish response or exclusion rates by race.';
  mm.reliability_note = 'Published to two decimals in the NCES technical documentation table; no standard error, count or sample size is published with it, so reliability is unknown. Excluded students (students with disabilities or English learners whose school judged they could not take the test) are not part of the response-rate denominator. Years 2013-2024 only: the same tables for 2003-2011 use different, older page addresses and are not pulled.';
  mm.per_denominator = 'rates are weighted percentages of sampled students; no counts published';
  mm.definition = mm.definition.replace(/Scale scores run 0-500.*$/, 'Sampling-frame statistic describing who was and was not assessed, not an outcome measure.');
}
atomicWrite(path.join(MAN, 'education_naep_indicator_metadata.json'), JSON.stringify(meta, null, 1));
const manifest = {
  domain: 'education_naep', pulled_at: new Date().toISOString(), owner: 'topic-education/naep',
  note: 'Staged only; integration (registry, shards) is done by stat-datawriter. Tier 1 = score and percent at or above Proficient by race (SDRACE); tier 2 = every other published statistic and the SRACE10 and subscale ids; education_entities files are lookups (non-race subgroups, national public comparator, R2 sample), not geography shards.',
  file: Object.fromEntries(written.map((w) => [w.file, { rows: w.rows, size_mb: w.mb, source: 'https://www.nationsreportcard.gov/DataService/GetAdhocData.aspx (NAEP Data Service API, open, no key)', script: 'scripts/data-pull/education/naep/build_naep.mjs' }])),
  indicator_ids: Object.keys(meta).length,
};
atomicWrite(path.join(MAN, 'education_naep.json'), JSON.stringify(manifest, null, 1));

// ---------- summaries for ledger and report ----------
const summ = {};
for (const [bucket, rows] of Object.entries(out)) for (const r of rows) {
  const k = [bucket, r.indicator_id.replace(/_by_.*$/, (s) => s), r.geography_level, r.race_group, r.student_group_variable ?? ''].join('|');
  const s = (summ[k] ??= { bucket, id: r.indicator_id, level: r.geography_level, race: r.race_group, gv: r.student_group_variable ?? '', years: new Set(), n: 0, nsup: 0 });
  s.years.add(r.year); s.n++; if (r.suppressed) s.nsup++;
}
const summOut = Object.values(summ).map((s) => ({ ...s, years: [...s.years].sort((a, b) => a - b) }));
atomicWrite(path.join(SC, 'summary_by_id.json'), JSON.stringify(summOut));

// ---------- legacy comparison ----------
const LEG = { 'education.naep_grade4_math_race': 'nea_edu_naep_math_g4_score', 'education.naep_grade4_reading_race': 'nea_edu_naep_reading_g4_score', 'education.naep_grade8_math_race': 'nea_edu_naep_math_g8_score', 'education.naep_grade8_reading_race': 'nea_edu_naep_reading_g8_score' };
const legacy = JSON.parse(fs.readFileSync(path.join(PUB, 'geo_indicators_fold_education.json'), 'utf8')).filter((r) => LEG[r.indicator_id]);
const cmp = legacy.map((l) => {
  const n = out.t1.find((r) => r.indicator_id === LEG[l.indicator_id] && r.race_group === l.race_group && r.year === l.year);
  return { legacy_id: l.indicator_id, race: l.race_group, year: l.year, legacy: l.value, new_value: n ? n.value : 'MISSING', diff: n && n.value !== null ? +(l.value - n.value).toFixed(6) : null, new_suppressed: n?.suppressed ?? null };
});
atomicWrite(path.join(SC, 'legacy_compare.json'), JSON.stringify(cmp, null, 1));
console.log('legacy rows', cmp.length, 'max |diff|', Math.max(...cmp.map((c) => Math.abs(c.diff ?? 0))), 'missing', cmp.filter((c) => c.new_value === 'MISSING').length);
console.log('ids', Object.keys(meta).length, 'elapsed s', Math.round((Date.now() - t0) / 1000));
