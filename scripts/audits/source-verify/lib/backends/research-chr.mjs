// source-verify / lib / backends / research-chr.mjs   (Wave 2B research bulk files: County Health Rankings & Roadmaps, and the Opportunity Atlas county outcomes, Nebraska)
// Origin: the publisher's national analytic files (analytic_data<release>.csv, releases 2010-2025, plus the 2026-03-25 supplemental release) and the trends file chr_trends_csv_2025.csv, re-read in place.
// Rules documented by the publisher and by the generators' headers (vital_deaths/pull_chr_history.py, pull_chr.py):
//   * a measure's column family is `<code>_rawvalue`, `<code>_cilow`, `<code>_cihigh`, `<code>_flag` and, for race rows, `<code>_race_<aian|asian|black|hispanic|white|nhopi|tom>` (+ `_cilow`, `_cihigh`, `_flag`);
//     the second row of a file holds the column codes. A blank cell is not published (no row). Flag 1 = unreliable (value kept), flag 2 = suppressed (no value).
//   * pooled rates are served per DATA WINDOW: the row year is the last year of the window the publisher documents for that release (scripts/data-pull/vital_deaths/chr_windows.json, extracted from the chrdocs codebooks); a
//     window published by two releases keeps the later release; a release whose county median falls outside the plausible range of the measure (units changed) is skipped; child mortality is under 18 through the 2024 release and under 20 from 2025.
//   * all-race premature death and alcohol-impaired driving deaths come from the trends file (rawvalue with thousands commas; alcohol share = numerator / denominator x 100).
//   * the 2025 release also carries race rows of the nea_health_chr_* ids: percent measures are fractions in the file (served x100), the margin of error is half the 95 percent interval width.
//   * Opportunity Atlas county_outcomes_simple.csv: jail_<race>_pooled_p25 (a 0-1 rate), served x100; margin 1.645 x se x 100; a negative estimate or fewer than 100 children is hidden by the generator's documented rule.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { csvSplit, fingerprint } from './wave2b-common.mjs';
import { atomicWrite, ROOT } from '../paths.mjs';
import { localOf, CHR_RELEASES } from './research-files.mjs';

export const CHRV_ID_RX = /^nea_vital_chr_/;
export const CHRH_ID_RX = /^nea_health_chr_/;
export const OA_ID_RX = /^nea_cj_oa_/;
export const CHR_CACHE = process.env.RESEARCH_CACHE_DIR ? path.join(process.env.RESEARCH_CACHE_DIR, 'chr-ne.json') : 'C:/Users/meeha/gate-scratch/source-verify/w2b-research/chr-ne.json';
export const WINDOWS_FILE = path.join(ROOT, 'scripts', 'data-pull', 'vital_deaths', 'chr_windows.json');

// measure code -> [served id (null: by release), plausible range of an all-race county value]
export const HIST = {
  v001: ['nea_vital_chr_premature_death_trend', [500, 40000]], v147: ['nea_vital_chr_life_expectancy', [60, 100]], v127: ['nea_vital_chr_premature_age_adjusted_mortality', [50, 3000]], v128: [null, [0, 4000]],
  v135: ['nea_vital_chr_injury_deaths_rate', [5, 600]], v138: ['nea_vital_chr_drug_overdose_death_rate', [0, 150]], v148: ['nea_vital_chr_firearm_fatality_rate', [0, 150]], v015: ['nea_vital_chr_homicide_rate_pooled', [0, 100]],
  v161: ['nea_vital_chr_suicide_rate_pooled', [0, 150]], v039: ['nea_vital_chr_motor_vehicle_crash_death_rate', [0, 150]],
};
export const RACE_SUFFIX = { black: 'black', white: 'white', hispanic: 'hispanic', aian: 'aian', asian: 'asian', nhpi: 'nhopi', multiracial: 'tom' };
// served id of the 2025 county race rows -> [measure code, factor of the published column]
export const HEALTH = {
  nea_health_chr_ypll_rate: ['v001', 1], nea_health_chr_age_adjusted_mortality: ['v127', 1], nea_health_chr_life_expectancy: ['v147', 1], nea_health_chr_child_mortality_rate: ['v128', 1], nea_health_chr_injury_death_rate: ['v135', 1],
  nea_health_chr_drug_overdose_mortality_rate: ['v138', 1], nea_health_chr_firearm_fatalities_rate: ['v148', 1], nea_health_chr_homicide_rate: ['v015', 1], nea_health_chr_suicide_rate: ['v161', 1], nea_health_chr_mv_mortality_rate: ['v039', 1],
  nea_health_chr_lbw: ['v037', 100], nea_health_chr_vaccinated: ['v155', 100], nea_health_chr_preventable_hosp_rate: ['v005', 1], nea_health_chr_screened: ['v050', 100], nea_health_chr_children_in_poverty: ['v024', 100],
  nea_health_chr_household_income: ['v063', 1], nea_health_chr_infant_mortality_rate: ['v129', 1], nea_health_chr_teen_birth_rate: ['v014', 1], nea_health_chr_drive_alone: ['v067', 100], nea_health_chr_average_grade_performance: ['v159', 1],
};
const KEEP_RX = /^v(001|127|128|135|138|148|015|161|039|147|037|155|005|050|024|063|129|014|067|159)_/;

/** chr number parse (the generator's num()): blank / NA / text -> null; commas dropped; -999 and below -> null */
export function chrNum(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (['', 'NA', 'N/A', 'null', 'None', '.', '-', '*', '**', 'Suppressed', 'Unreliable'].includes(s)) return null;
  const f = Number(s.replace(/,/g, ''));
  return Number.isFinite(f) && !/^[+-]?(inf|nan)/i.test(s) && f > -999 ? f : null;
}

/** analytic csv text -> { names, rows } with the Nebraska rows only and the wanted columns (names = the column codes of the second row, header names where the file has no code row) */
export function parseAnalytic(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const hdr = csvSplit(lines[0]).map((h) => h.trim()); const second = csvSplit(lines[1] ?? '').map((h) => h.trim());
  const hasCodes = second.some((x) => /^v\d/.test(x));
  const names = hdr.map((h, i) => (hasCodes && second[i] ? second[i] : h));
  const sc = names.findIndex((h) => h.toLowerCase() === 'statecode' || h.toLowerCase() === 'state fips code');
  const cc = names.findIndex((h) => h.toLowerCase() === 'countycode' || h.toLowerCase() === 'county fips code');
  if (sc < 0 || cc < 0) throw new Error('CHR analytic file: state / county code column not found');
  const keepIx = []; const keepNames = [];
  names.forEach((n, i) => { if (i === sc || i === cc || KEEP_RX.test(n)) { keepIx.push(i); keepNames.push(i === sc ? 'statecode' : i === cc ? 'countycode' : n); } });
  const rows = [];
  for (let i = 2; i < lines.length; i++) {   // the second line is a code row or the national row: dropped either way (as the generator does)
    const l = lines[i]; if (!l) continue;
    const f = csvSplit(l); if (f.length <= 3 || f[sc].trim().replace(/^0+/, '') !== '31') continue;
    rows.push(keepIx.map((j) => f[j]));
  }
  return { names: keepNames, rows };
}

async function scanTrends(file) {
  const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  const out = []; let head = null;
  for await (const line of rl) {
    if (!head) { head = csvSplit(line.replace(/^\uFEFF/, '')).map((h) => h.trim()); continue; }
    if (line.indexOf(',31,') < 0) continue;
    const f = csvSplit(line); const o = Object.fromEntries(head.map((h, i) => [h, f[i]]));
    if (o.statecode === '31' && (o.measurename === 'Premature death' || o.measurename === 'Alcohol-impaired driving deaths')) out.push([o.yearspan, o.measurename, o.countycode, o.numerator, o.denominator, o.rawvalue, o.cilow, o.cihigh, o.trendbreak]);
  }
  return out;
}

/** Nebraska cache of the CHR originals: { sources, releases: { rel: { names, rows } }, trends: [...] }; null when an original is missing */
export async function loadChrCache({ log = () => {}, rebuild = false } = {}) {
  const keys = [...CHR_RELEASES.map((r) => `chr/${r}`), 'chr/trends'];
  const files = keys.map((k) => ({ k, f: localOf(k) }));
  if (files.some((x) => !x.f)) return null;
  const sources = files.map(({ k, f }) => ({ key: k, ...fingerprint(f) }));
  if (!rebuild) {
    try { const c = JSON.parse(fs.readFileSync(CHR_CACHE, 'utf8')); if (JSON.stringify(c.sources) === JSON.stringify(sources)) return c; log('chr cache stale: rebuilding'); } catch { /* build */ }
  }
  const t0 = Date.now(); const releases = {};
  for (const r of CHR_RELEASES) { releases[r] = parseAnalytic(fs.readFileSync(localOf(`chr/${r}`), 'utf8')); log(`chr ${r}: ${releases[r].rows.length} Nebraska rows`); }
  const trends = await scanTrends(localOf('chr/trends'));
  const cache = { version: 1, built_utc: new Date().toISOString(), sources, releases, trends };
  atomicWrite(CHR_CACHE, JSON.stringify(cache));
  log(`chr cache built in ${Math.round((Date.now() - t0) / 1000)}s (trends rows ${trends.length})`);
  return cache;
}

const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const idxOf = (names) => Object.fromEntries(names.map((n, i) => [n, i]));
const childId = (rel) => (rel === 2025 || rel === 'supp2026' ? 'nea_vital_chr_child_mortality_under20_rate' : 'nea_vital_chr_child_mortality_under18_rate');

/**
 * the origin cells of the pooled-window series: Map(`${id}|${gid}|${windowEndYear}|${race}`) -> { val, lo, hi, flag, rel }, built release by release (a later release replaces an earlier one for the same window);
 * `skipped` lists the (release, measure) pairs left out and why.
 */
export function buildHistory(releases, windows, skipped = []) {
  const out = new Map();
  for (const rel of CHR_RELEASES) {
    const t = releases[rel]; if (!t) continue;
    const ix = idxOf(t.names);
    for (const [mid, [fixedId, rng]] of Object.entries(HIST)) {
      const win = windows[String(rel)]?.[mid];
      if (!win) { skipped.push(`${rel}:${mid}:no_window_documented_or_measure_not_in_release`); continue; }
      if (!(`${mid}_rawvalue` in ix)) { skipped.push(`${rel}:${mid}:column_missing`); continue; }
      const [w0, w1] = win.split('-').map(Number);
      if (w1 < 2010) { skipped.push(`${rel}:${mid}:window_ends_before_2010`); continue; }
      const counties = t.rows.filter((r) => r[ix.countycode].trim().padStart(3, '0') !== '000').map((r) => chrNum(r[ix[`${mid}_rawvalue`]])).filter((x) => x !== null);
      if (counties.length && !(rng[0] <= median(counties) && median(counties) <= rng[1])) { skipped.push(`${rel}:${mid}:scale_guard`); continue; }
      const id = mid === 'v128' ? childId(rel) : fixedId;
      for (const r of t.rows) {
        const cc = r[ix.countycode].trim().padStart(3, '0'); const gid = cc === '000' ? '31' : '31' + cc;
        const cell = (race, col, flagCol) => {
          if (!(col in ix)) return;
          const val = chrNum(r[ix[col]]); const f = flagCol in ix ? String(r[ix[flagCol]] ?? '').trim() : '';
          if (val === null && f !== '2') return;
          if (mid === 'v001' && race === 'all') return;   // all-race premature death comes from the trends file
          out.set(`${id}|${gid}|${w1}|${race}`, { val, flag: f, rel, w0, w1 });
        };
        cell('all', `${mid}_rawvalue`, `${mid}_flag`);
        for (const [rg, suf] of Object.entries(RACE_SUFFIX)) cell(rg, `${mid}_race_${suf}`, `${mid}_race_${suf}_flag`);
      }
    }
  }
  return out;
}

/** trends rows -> { premature: Map(`${gid}|${endYear}`) -> {val}, alcohol: Map(`${gid}|${year}`) -> {val, how} } (the last row of a repeated key wins; duplicates counted in `dups`) */
export function buildTrends(rows) {
  const premature = new Map(), alcohol = new Map(); let dups = 0;
  for (const [span, measure, county, numer, denom, raw] of rows) {
    const gid = county === '000' ? '31' : '31' + county;
    if (measure === 'Premature death') { const yr = Number(span.split('-').pop()); const k = `${gid}|${yr}`; if (premature.has(k)) dups++; premature.set(k, { val: chrNum(raw) }); }
    else {
      const n = chrNum(numer), d = chrNum(denom), rv = chrNum(raw); const k = `${gid}|${Number(span)}`; if (alcohol.has(k)) dups++;
      alcohol.set(k, n !== null && d ? { val: n / d * 100, how: 'numerator_over_denominator_x100' } : { val: rv !== null ? rv * 100 : null, how: 'rawvalue_x100' });
    }
  }
  return { premature, alcohol, dups };
}

/** origin of a pooled-window cell: { origin, request, note } */
export function vitalOrigin(r, hist, trends) {
  let e, request;
  if (r.id === 'nea_vital_chr_alcohol_impaired_driving_deaths_pct') {
    const t = trends.alcohol.get(`${r.gid}|${r.year}`); request = `chr_trends_csv_2025.csv Alcohol-impaired driving deaths county=${r.gid} year=${r.year}`;
    if (!t) return { origin: { found: false, value: null }, request, note: 'no_row_in_trends_file' };
    return { origin: { found: t.val !== null, value: t.val, directlyPublished: false, transform: t.how, suppressByRule: null }, request };
  }
  if (r.id === 'nea_vital_chr_premature_death_trend' && r.race === 'all') {
    const t = trends.premature.get(`${r.gid}|${r.year}`); request = `chr_trends_csv_2025.csv Premature death county=${r.gid} span ending ${r.year}`;
    if (!t) return { origin: { found: false, value: null }, request, note: 'no_row_in_trends_file' };
    return { origin: { found: t.val !== null, value: t.val, directlyPublished: true, transform: null, suppressByRule: null }, request };
  }
  e = hist.get(`${r.id}|${r.gid}|${r.year}|${r.race}`); request = `CHR analytic_data (window ending ${r.year}) ${r.id} county=${r.gid} race=${r.race}`;
  if (!e) return { origin: { found: false, value: null }, request, note: 'no_cell_in_any_release_for_this_window' };
  request = `CHR analytic_data${e.rel === 'supp2026' ? '_supplement_20260325' : e.rel} window ${e.w0}-${e.w1} ${r.id} county=${r.gid} race=${r.race}`;
  if (e.flag === '2') return { origin: e.val === null ? { found: false, value: null } : { found: true, value: e.val, directlyPublished: true, transform: null, suppressByRule: 'chr_flag_2_suppressed_by_source' }, request, note: 'flag_2' };
  return { origin: { found: e.val !== null, value: e.val, directlyPublished: true, transform: null, suppressByRule: null }, request };
}

/** origin of a 2025 health_chr cell (county race rows): { origin, request, note } */
export function healthOrigin(r, t25) {
  const rule = HEALTH[r.id]; const suf = RACE_SUFFIX[r.race];
  if (!rule || !suf) return { unver: 'no_origin_rule_for_cell' };
  const [code, F] = rule; const col = `${code}_race_${suf}`; const request = `analytic_data2025_v3.csv ${col} county=${r.gid}`;
  if (r.level === 'place') return { origin: { found: false, value: null }, request: 'CHR publishes no place-level data (county estimate not repeated at place)', note: 'chr_publishes_no_place_data' };
  if (r.level !== 'county') return { unver: 'no_origin_rule_for_cell' };
  const ix = t25.ix; const row = t25.byFips.get(r.gid);
  if (!row || !(col in ix)) return { origin: { found: false, value: null }, request, note: row ? 'column_missing' : 'county_not_in_file' };
  const v = chrNum(row[ix[col]]); const flag = (row[ix[col + '_flag']] ?? '').trim();
  if (v === null || flag === '2') return { origin: { found: false, value: null }, request, note: 'blank_or_suppressed' };
  const lo = chrNum(row[ix[col + '_cilow']]), hi = chrNum(row[ix[col + '_cihigh']]);
  return { origin: { found: true, value: v * F, moe: lo !== null && hi !== null ? (hi - lo) / 2 * F : null, directlyPublished: F === 1, transform: F === 1 ? null : 'fraction_x100', suppressByRule: null }, request };
}

export function health2025(cache) {
  const t = cache.releases[2025]; const ix = idxOf(t.names);
  const byFips = new Map(); for (const r of t.rows) byFips.set('31' + r[ix.countycode].trim().padStart(3, '0'), r);
  return { ix, byFips };
}

export function loadWindows() { return JSON.parse(fs.readFileSync(WINDOWS_FILE, 'utf8').replace(/^\uFEFF/, '')); }

export async function verifyChr(rows, env) {
  const { sink, log, used } = env;
  const cache = await loadChrCache({ log });
  if (!cache) { for (const r of rows) sink.unver(r, 'origin_not_published'); return; }
  for (const r of CHR_RELEASES) used.add(`chr/${r}`); used.add('chr/trends');
  const skipped = []; const hist = buildHistory(cache.releases, loadWindows(), skipped); const trends = buildTrends(cache.trends); const t25 = health2025(cache);
  log(`chr origin: ${hist.size} window cells; skipped release-measures: ${skipped.length}; trends premature ${trends.premature.size} alcohol ${trends.alcohol.size} duplicates ${trends.dups}`);
  env.chrSkipped = skipped;
  for (const r of rows) {
    const d = CHRV_ID_RX.test(r.id) ? vitalOrigin(r, hist, trends) : healthOrigin(r, t25);
    if (d.unver) { sink.unver(r, d.unver); continue; }
    sink.cell(r, d.origin, d.request, d.note || '');
  }
}

// ---------- Opportunity Atlas (Opportunity Insights) ----------
const OA_RACE = { black: ['black', 'black_pooled_count'], hispanic: ['hisp', 'hisp_pooled_count'], white: ['white', 'white_pooled_count'], all: ['pooled', 'pooled_pooled_count'] };
/** county_outcomes_simple.csv text -> Map('31ccc' -> {col: text}) for Nebraska */
export function parseOa(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/); const h = csvSplit(lines[0]).map((x) => x.trim()); const ix = Object.fromEntries(h.map((c, i) => [c, i]));
  const m = new Map();
  for (let i = 1; i < lines.length; i++) { if (!lines[i]) continue; const f = csvSplit(lines[i]); if (f[ix.state] !== '31' && f[ix.state] !== '31.0') continue; m.set('31' + String(f[ix.county]).trim().replace(/\.0$/, '').padStart(3, '0'), Object.fromEntries(h.map((c, j) => [c, f[j]]))); }
  return m;
}
/** origin of an Opportunity Atlas cell (the generator's documented rule: a negative estimate is hidden as high_moe, fewer than 100 children as low_n) */
export function oaOrigin(r, oa) {
  const spec = OA_RACE[r.race]; if (!spec || r.level !== 'county' || r.id !== 'nea_cj_oa_incarceration_rate_p25_pct') return { unver: 'no_origin_rule_for_cell' };
  const request = `county_outcomes_simple.csv county=${r.gid} jail_${spec[0]}_pooled_p25`;
  const row = oa.get(r.gid); const n = (s) => { const t = String(s ?? '').trim(); if (t === '') return null; const x = Number(t); return Number.isFinite(x) ? x : null; };
  const v = row ? n(row[`jail_${spec[0]}_pooled_p25`]) : null;
  if (v === null) return { origin: { found: false, value: null }, request, note: 'api_no_estimate' };
  const se = n(row[`jail_${spec[0]}_pooled_p25_se`]); const cnt = n(row[spec[1]]);
  const rule = v < 0 ? 'high_moe' : (cnt !== null && cnt < 100 ? 'low_n' : null);
  return { origin: { found: true, value: v * 100, moe: se !== null ? 1.645 * se * 100 : null, directlyPublished: false, transform: 'scale_x100_of_published_rate', suppressByRule: rule }, request };
}
export function verifyOa(rows, env) {
  const { sink, used } = env; const f = localOf('oa/county_outcomes');
  if (!f) { for (const r of rows) sink.unver(r, 'origin_not_published'); return; }
  used.add('oa/county_outcomes'); const oa = parseOa(fs.readFileSync(f, 'utf8'));
  for (const r of rows) { const d = oaOrigin(r, oa); if (d.unver) { sink.unver(r, d.unver); continue; } sink.cell(r, d.origin, d.request, d.note || ''); }
}
