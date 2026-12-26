#!/usr/bin/env node
/**
 * scripts/data-quality/analyze.mjs -- reproducible profile of every row-bearing file in public/data.
 *
 *   node scripts/data-quality/analyze.mjs [--only=<substr>] [--out=<dir>]
 *
 * Writes <out>/profile.json (machine-readable) and <out>/profile.md (short human summary).
 * Default out dir: scripts/data-quality/reports/.
 *
 * Statistics are robust only (median / MAD / IQR / percentiles); never mean/SD. Defects are judged
 * on the rows the app actually SERVES (wired file, minus excludeIndicatorIds and the row-level
 * excludes mirrored in scripts/audits/row-level-excludes.mjs); unwired files are still profiled.
 *
 * Defect classes (stable ids, used by validate.mjs and CHANGELOG.md):
 *   SCALE_MIX      one indicator/measure mixes 0-1 fractions, 0-100 percents, and/or counts (subset medians
 *                  differ >= 20x across year/geo-level/race, or a "fraction subset" inside a percent group)
 *   IMPOSSIBLE     rate/percent outside [0,100]; negative where a negative is meaningless
 *   CONTAMINATION  identical (geo,year,race,value) cells shared by two different indicator/measure groups
 *   DUP_KEY        same natural key twice in one file (identical value = harmless dup; differing = conflict)
 *   CROSS_FILE_DUP same natural key present in 2+ wired files (value agrees / disagrees)
 *   ORPHAN_GEO     geography that does not resolve against geo_crosswalk.json or has an unknown level
 *   RACE_UNMAPPED  race label that does not resolve to one of the 9 canonical groups
 *   RACE_MISSING   row with no race information at all
 *   YEAR_BAD       missing/0/non-integer/out-of-range year
 *   LABEL_RAW      no human label, or label is a raw id/code/dotted namespace
 *   SMALL_N        rate with denominator < 100 (where the file ships a denominator)
 *   BOUNDARY       exact 0 or 100 on a rate (small-cell artifact signature)
 *   NULLS          null / non-numeric values
 *   BOM            file starts with a UTF-8 BOM (Node JSON.parse fails; browsers tolerate)
 *   UNWIRED        row file in public/data that no ALL_DATA_FILES entry loads
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  ROOT, DATA_DIR, __dirname, readJson, listJsonFiles, urlOf, rowsOf, normRow, robustSummary, median,
  CANONICAL_RACES, AGGREGATE_RACES, inferUnit, unitFieldKind, fmt,
} from './lib.mjs';
import { extractWiring } from '../audits/extract-wiring.mjs';
import { ROW_LEVEL_EXCLUDES } from '../audits/row-level-excludes.mjs';

import { YEAR_MIN, YEAR_MAX , zeroPctHighMoe, nhLabelOnAlone } from './standard.mjs';
import { levelMismatch } from './geo-level-scan.mjs';
import { createSanity, perOf } from './sanity.mjs';
const PERIOD = /^(FY)?\d{4}[-–]\d{2,4}$/; // pooled/fiscal period tags: legal, parsed as their start year
const MIN_SUBSET_N = 5;
const SUPPRESSION_MARKERS = new Set(['*', 'n/a', 'na', 's', 'd', '-', '--', 'x', 'null', '(x)', '**', 'nan']);
const SCALE_JUMP_RATIO = 20;


/** Runs the full analysis; returns the machine-readable report (see profile.mjs for the writer). */
export function analyze({ only = null, files: onlyFiles = null } = {}) {
  const ONLY = only;
  const t0 = Date.now();
const wiring = extractWiring();
const wiredByUrl = new Map(wiring.map((w) => [w.url, w]));
const REG_UNITS = (() => { try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'indicator_registry.json'), 'utf8')).indicators; } catch { return {}; } })();
const unitOfRow = (r) => { const e = REG_UNITS[r.ind]; return e ? (e.measures?.[r.measure]?.unit ?? e.unit) : undefined; };

// measures/ids where negative values are legitimate (changes, gaps, growth, differences)
const SIGNED_RE = /(change|growth|gap|diff|delta|trend|net_|_net|rate_diff|dispar)/i;
// ids/measures that are percent-like (0-100) by name
function percentLike(ind, measure, unitField) {
  const uk = unitFieldKind(unitField);
  if (uk === 'percent') return 'declared';
  if (uk) return null; // declared as something else
  const m = measure ?? '';
  const id = (ind ?? '').toLowerCase();
  if (/^p[A-Z0-9]/.test(m) || /^pct[_A-Z]/i.test(m) || /^p_/.test(m) || /^race_p_/i.test(m) || /^p[a-z]+[A-Z]/.test(m)) return 'measure_prefix';
  if (/pct|percent|_share|share_|_rate$|rate_|_rate_/.test(id) && !/per_100k|per100k|mortality|incarcerat|arrest_rate|rate_ratio|rate_diff/.test(id)) return 'id_name';
  return null;
}

function groupKey(file, r) { return `${file}\u0001${r.ind}\u0001${r.measure}`; }

const covPath = path.join(__dirname, 'reports', 'coverage-matrix.json');
const covIds = new Set();
if (fs.existsSync(covPath)) { try { for (const f of JSON.parse(fs.readFileSync(covPath, 'utf8')).families) for (const i of f.ids ?? []) covIds.add(i); } catch { /* matrix not built yet */ } }
const coverageCells = {}; // `${ind}|${level}|${race}|${year}` -> served non-null, non-suppressed cell count (COVERAGE_COMPLETE gate input)
const SANITY_ALLOW = (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'sanity-allow.json'), 'utf8')); } catch { return {}; } })();
const sanity = createSanity({ registry: REG_UNITS, allow: SANITY_ALLOW });
const sanityMeta = new Map(); // `${ind}\u0001${measure}` -> registry entry merged with its per-measure override
const metaOf = (r) => { const k = `${r.ind}\u0001${r.measure}`; let m = sanityMeta.get(k); if (m === undefined) { const e = REG_UNITS[r.ind]; m = e ? { ...e, ...(e.measures?.[r.measure] ?? {}) } : null; sanityMeta.set(k, m); } return m; };
const groups = new Map(); // key -> accumulator
const fileReports = [];
// A JS Map holds at most 2^24 (16.7M) entries; the served set passed that (17.9M rows). Sharded by the integer hash: same get/set interface.
class ShardedMap { constructor(n = 32) { this.n = n; this.m = Array.from({ length: n }, () => new Map()); } get(k) { return this.m[k % this.n].get(k); } set(k, v) { this.m[k % this.n].set(k, v); return this; } *values() { for (const m of this.m) yield* m.values(); } }
const crossFile = new ShardedMap(); // hash53(natural key) -> index into cfFileOf/cfVal (first file that served the key)
const crossFilePairs = new Map(); // "fileA|fileB" -> {same, diff, sampleDiff}
const cellIndex = new ShardedMap(); // hash53(cell) -> group id (number) or small array of group ids once a 2nd group shares the cell
const groupIds = [];

function getGroup(file, r) {
  const key = groupKey(file, r);
  let g = groups.get(key);
  if (!g) {
    g = {
      id: groupIds.length, file, ind: r.ind, measure: r.measure, n: 0, nServed: 0, label: undefined, labelAlt: new Set(),
      values: [], bySubset: { year: new Map(), geo: new Map(), race: new Map() },
      units: new Map(), vintages: new Set(), domains: new Set(), years: new Map(), races: new Map(), geos: new Map(),
      neg: 0, nonInt: 0, over100: 0, nulls: 0, boundary: 0, smallN: 0, hasDen: 0, pctKind: null, pctVals: [],
      negSamples: [], over100Samples: [], cells: 0,
    };
    groups.set(key, g);
    groupIds.push(g);
  }
  return g;
}
function bump(map, k, n = 1) {
  if (map instanceof Map) map.set(k, (map.get(k) ?? 0) + n);
  else map[k] = (map[k] ?? 0) + n;
}
// 53-bit string hash (two FNV-1a lanes). The cross-file and contamination indexes hold one entry per served row
// (12M+), so they are keyed by number, not by the ~80-char natural-key string (strings OOM'd at 10 GB on wave 15).
// Collisions (~1 expected per 10^15 key pairs squared) can add at most one spurious sample; the contamination
// gate needs shared>=5 and >=30% overlap, so a collision cannot trip it.
function hash53(str) {
  let h1 = 0x811c9dc5 | 0, h2 = 0x01000193 ^ 0x9747b28c;
  for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 0x01000193); h2 = Math.imul(h2 ^ c, 0x85ebca6b) ^ (h2 >>> 13); }
  return (h1 >>> 0) * 2097152 + ((h2 >>> 0) & 0x1fffff);
}
const cfFiles = []; const cfFileIdx = new Map(); const cfFileOf = []; const cfVal = [];
function pushSubset(map, k, v) { let a = map.get(k); if (!a) { a = []; map.set(k, a); } a.push(v); }

const wanted = onlyFiles ? new Set(onlyFiles.map((f) => path.resolve(f))) : null;
  const files = listJsonFiles().filter((f) => (!ONLY || f.includes(ONLY)) && (!wanted || wanted.has(path.resolve(f))));

for (const file of files) {
  const url = urlOf(file);
  const rel = path.relative(DATA_DIR, file).split(path.sep).join('/');
  // unwired data files are not parsed in a full run (they are judged by `validate.mjs --file` at intake); reported as UNWIRED only
  if (!wiredByUrl.has(url) && !wanted && /(^|\/)geo_indicators_/.test(rel)) {
    fileReports.push({ file: rel, url, rowFile: true, wired: false, rows: null, skippedUnwired: true });
    continue;
  }
  let parsed;
  try {
    parsed = readJson(file);
  } catch (e) {
    if (e.code === 'ENOENT') continue; // another session renamed/removed a file mid-run
    fileReports.push({ file: rel, url, parseError: e.message.slice(0, 120) });
    continue;
  }
  const rows = rowsOf(parsed.json);
  const first = rows && rows[0];
  const isRowFile = rows && first && typeof first === 'object' &&
    ('indicator_id' in first || 'indicator' in first) && ('value' in first);
  const entry = wiredByUrl.get(url);
  const rep = {
    file: rel, url, bytes: parsed.bytes, bom: parsed.hadBom, rows: rows ? rows.length : 0,
    rowFile: !!isRowFile, wired: !!entry, wiredDomain: entry?.domain ?? null,
  };
  if (!isRowFile) { fileReports.push(rep); continue; }

  const rowExcl = ROW_LEVEL_EXCLUDES.get(url)?.excludeRow;
  const excludeIds = new Set(entry?.excludeIndicatorIds ?? []);
  rep.excludedIndicatorIds = [...excludeIds];
  rep.rowLevelExclude = !!rowExcl;
  const stat = {
    served: 0, excluded: 0, nullValues: 0, noRace: 0, raceUnmapped: 0, yearBad: 0, orphanGeo: 0, dupKeyIdentical: 0, dupKeyConflict: 0,
    geoLevels: {}, raceLabels: {}, raceUnmappedLabels: {}, years: {}, orphanSamples: [], dupSamples: [], geoSchemes: {},
    yearBadSamples: [],
  };
  const keyMap = new Map();
  const collapseMap = new Map();

  for (const raw of rows) {
    const r = normRow(raw);
    const excluded = !!entry && (excludeIds.has(r.ind) || (rowExcl && rowExcl(raw)));
    const served = !!entry && !excluded;
    const g = getGroup(rel, r);
    g.n++;
    if (r.label) { if (!g.label) g.label = r.label; else if (g.label !== r.label) g.labelAlt.add(r.label); }
    if (r.vintage != null) g.vintages.add(String(r.vintage));
    if (r.domain) g.domains.add(r.domain);
    if (r.unitField != null) bump(g.units, String(r.unitField));
    if (excluded) stat.excluded++;
    if (!served) continue;
    stat.served++;
    g.nServed++;
    bump(stat.geoLevels, r.geo.level ?? `?${r.geo.rawLevel}`);
    if (r.geo.scheme) bump(stat.geoSchemes, `${r.geo.level}:${r.geo.scheme}`);
    bump(g.geos, r.geo.level ?? '?');
    if (covIds.has(r.ind) && r.value != null && !r.suppressedFlag && r.geo.level && r.race.race && r.year != null) bump(coverageCells, `${r.ind}|${r.geo.level}|${r.race.race}|${r.year}`);
    const raceKey = r.race.race ?? `UNMAPPED:${r.race.raw}`;
    bump(stat.raceLabels, `${r.race.raw || '(none)'} -> ${r.race.race ?? 'UNMAPPED'}`);
    bump(g.races, r.race.race ?? (r.race.raw ? 'UNMAPPED' : 'NONE'));
    if (!r.race.raw) stat.noRace++;
    else if (!r.race.race) { stat.raceUnmapped++; bump(stat.raceUnmappedLabels, r.race.raw); }

    // year
    const yok = (/^\d{4}$/.test(String(r.yearRaw ?? '').trim()) && r.year >= YEAR_MIN && r.year <= YEAR_MAX) || PERIOD.test(String(r.yearRaw ?? ''));
    if (!yok) {
      stat.yearBad++;
      if (stat.yearBadSamples.length < 3) stat.yearBadSamples.push(String(r.yearRaw));
    }
    bump(g.years, r.year ?? 'null');
    bump(stat.years, r.year ?? 'null');

    // race label vs registry basis: a label that claims non-Hispanic ('NH', 'non-Hispanic') on a group of a race-alone-any-origin id (only White is non-Hispanic there)
    { const lab = String(raw.raceth_label ?? raw.race_label ?? ''); const basis = REG_UNITS[r.ind]?.race_basis;
      if (r.value !== null && !r.suppressedFlag && nhLabelOnAlone(lab, basis, r.race.race)) { stat.nhLabelOnAlone = (stat.nhLabelOnAlone ?? 0) + 1; if (!stat.nhLabelSamples) stat.nhLabelSamples = []; if (stat.nhLabelSamples.length < 3) stat.nhLabelSamples.push(`${r.ind} "${lab}" (${basis})`); } }
    // no usable geography id at all (GEO_MISSING)
    if (r.geo.id === undefined || r.geo.id === null || String(r.geo.id).trim() === '' || String(r.geo.id) === 'undefined') { stat.geoMissing = (stat.geoMissing ?? 0) + 1; }
    // geography level declared vs name vs code (GEO_LEVEL_MISMATCH)
    { const lm = levelMismatch(raw); if (lm) { stat.geoLevelMismatch = (stat.geoLevelMismatch ?? 0) + 1; if (!stat.geoLevelSamples) stat.geoLevelSamples = []; if (stat.geoLevelSamples.length < 2) stat.geoLevelSamples.push(`${r.ind} ${r.geo.id}: ${lm}`); } }
    // geography
    if (r.geo.resolves === false) {
      stat.orphanGeo++;
      if (stat.orphanSamples.length < 5) stat.orphanSamples.push(`${r.geo.rawLevel}:${r.geo.rawId}`);
    }

    // value
    if (typeof r.valueRaw === 'string') {
      const t = r.valueRaw.trim().toLowerCase();
      if (t !== '' && Number.isNaN(Number(t)) && !SUPPRESSION_MARKERS.has(t)) { stat.nonNumeric = (stat.nonNumeric ?? 0) + 1; if (!stat.nonNumericSamples) stat.nonNumericSamples = {}; if (Object.keys(stat.nonNumericSamples).length < 5) stat.nonNumericSamples[`${r.ind}/${r.measure}: ${r.valueRaw}`] = 1; }
      else if (t !== '' && !Number.isNaN(Number(t))) stat.numericStrings = (stat.numericStrings ?? 0) + 1;
    }
    if (r.value === null) { g.nulls++; stat.nullValues++; }
    else {
      const v = r.value;
      if (!r.suppressedFlag && zeroPctHighMoe(v, r.moe, unitOfRow(r))) { stat.zeroPctHighMoe = (stat.zeroPctHighMoe ?? 0) + 1; if (!stat.zeroMoeSamples) stat.zeroMoeSamples = []; if (stat.zeroMoeSamples.length < 3) stat.zeroMoeSamples.push(`${r.ind} ${r.geo.id} ${r.race.race} ${r.year} moe ${r.moe}`); }
      if (!r.suppressedFlag) {
        g.values.push(v);
        pushSubset(g.bySubset.year, `${r.yearRaw ?? r.year}\u0001${r.geo.level ?? '?'}`, v);
        pushSubset(g.bySubset.geo, r.geo.level ?? '?', v);
        pushSubset(g.bySubset.race, r.race.race ?? 'NONE', v);
      }
      if (!Number.isInteger(v)) g.nonInt++;
      if (v < 0) { g.neg++; if (g.negSamples.length < 3) g.negSamples.push({ geo: r.geo.id, year: r.year, race: r.race.race, v }); }
      const pk = percentLike(r.ind, r.measure, r.unitField);
      if (pk) { g.pctKind = g.pctKind ?? pk; if (v > 100) { g.over100++; if (g.over100Samples.length < 3) g.over100Samples.push({ geo: r.geo.id, year: r.year, race: r.race.race, v }); } if (v === 0 || v === 100) g.boundary++; }
      if (r.den !== undefined) { g.hasDen++; if (r.den < 100 && (pk || v !== 0)) g.smallN++; }
    }

    // statistical sanity (sanity.mjs): sentinels, ranges, num/den, vintage, subgroup/partition/additivity per file
    { const sm = metaOf(r); const su = sm?.unit; sanity.row({ file: rel, r, raw, unit: su, per: sm?.per && !sm.unbounded ? perOf(sm.per) : null, signed: !!sm?.signed || SIGNED_RE.test(r.ind + ' ' + r.measure), meta: sm }); }

    // duplicate keys (within file)
    const nk = `${r.ind}|${r.measure}|${r.geo.level}:${r.geo.id}|${r.year}|${raceKey}|${r.dims}`;
    const prev = keyMap.get(nk);
    if (prev === undefined) keyMap.set(nk, r.value);
    else {
      if (prev === r.value) stat.dupKeyIdentical++;
      else { stat.dupKeyConflict++; if (stat.dupSamples.length < 5) stat.dupSamples.push({ key: nk, a: prev, b: r.value }); }
    }

    // app-level collapse: the same key WITHOUT the extra dimensions (the app ignores them) but different values
    if (r.dims) {
      const ck = `${r.ind}|${r.measure}|${r.geo.level}:${r.geo.id}|${r.year}|${raceKey}`;
      const prevC = collapseMap.get(ck);
      if (prevC === undefined) collapseMap.set(ck, { v: r.value, dims: r.dims });
      else if (prevC.dims !== r.dims && prevC.v !== r.value) { stat.strataCollapse = (stat.strataCollapse ?? 0) + 1; if (!stat.collapseSamples) stat.collapseSamples = []; if (stat.collapseSamples.length < 3) stat.collapseSamples.push(`${ck} [${prevC.dims}]=${prevC.v} vs [${r.dims}]=${r.value}`); }
    }
    // cross-file
    const nkh = hash53(nk);
    const cfi = crossFile.get(nkh);
    let fidx = cfFileIdx.get(rel);
    if (fidx === undefined) { fidx = cfFiles.length; cfFiles.push(rel); cfFileIdx.set(rel, fidx); }
    if (cfi === undefined) { crossFile.set(nkh, cfVal.length); cfFileOf.push(fidx); cfVal.push(r.value === null || r.value === undefined ? NaN : r.value); }
    else if (cfFileOf[cfi] !== fidx) {
      const cfv = cfVal[cfi]; const cff = cfFiles[cfFileOf[cfi]];
      const pk2 = `${cff}\u0001${rel}`;
      let p = crossFilePairs.get(pk2);
      if (!p) { p = { same: 0, diff: 0, sample: [] }; crossFilePairs.set(pk2, p); }
      const rv = r.value === null || r.value === undefined ? NaN : r.value;
      if (cfv === rv || (Number.isNaN(cfv) && Number.isNaN(rv)) || Math.abs(cfv - rv) < 1e-9) p.same++;
      else { p.diff++; if (p.sample.length < 3) p.sample.push({ key: nk, a: Number.isNaN(cfv) ? null : cfv, b: r.value }); }
    }

    // contamination cells (served, numeric, non-trivial)
    if (r.value !== null && r.value !== 0 && r.value !== 1 && r.value !== 100 && !r.suppressedFlag) {
      const cell = `${r.geo.level}:${r.geo.id}|${r.year}|${raceKey}|${r.dims}|${r.value}`;
      const ch = hash53(cell);
      const cur = cellIndex.get(ch);
      if (cur === undefined) cellIndex.set(ch, g.id);
      else if (typeof cur === 'number') { if (cur !== g.id) cellIndex.set(ch, [cur, g.id]); }
      else if (cur.length < 8 && cur[cur.length - 1] !== g.id) cur.push(g.id);
      g.cells++;
    }
  }
  rep.stat = stat;
  sanity.endFile(rel);
  fileReports.push(rep);
}

// ─── group-level analysis ───────────────────────────────────────────────────────
const groupReports = [];
for (const g of groupIds) {
  if (!g.nServed) {
    // still list, but without analysis
    groupReports.push({ file: g.file, ind: g.ind, measure: g.measure, n: g.n, nServed: 0, label: g.label ?? null, wired: false });
    continue;
  }
  const s = robustSummary(g.values);
  const flags = [];
  const detail = {};
  const unitInferred = inferUnit(g.measure, g.ind);
  const pct = g.pctKind;
  // SCALE_MIX: subset medians
  const scaleHits = [];
  for (const dim of ['year', 'geo']) {
    const byLevel = new Map(); // year slices are only comparable within one geography level (counts differ 100x between county and state)
    for (const [k, vals] of g.bySubset[dim]) if (vals.length >= (dim === 'year' ? 15 : MIN_SUBSET_N)) {
      // zero-inflated shares/rates (many counties report 0 events): compare the medians of the NON-ZERO cells, otherwise a county median of 0.02 vs a state value of 0.52 reads as a 26x scale jump
      const nzv = vals.filter((v) => v !== 0); const m = median(nzv.length >= 5 ? nzv : vals); if (!(m > 0)) continue;
      const [kk, lvl] = dim === 'year' ? k.split('\u0001') : [k, ''];
      if (!byLevel.has(lvl)) byLevel.set(lvl, []);
      byLevel.get(lvl).push([kk, m, vals.length]);
    }
    for (const meds of byLevel.values()) {
    if (meds.length >= 2) {
      meds.sort((a, b) => a[1] - b[1]);
      const lo = meds[0], hi = meds[meds.length - 1];
      if (hi[1] / lo[1] >= (dim === 'year' ? 50 : SCALE_JUMP_RATIO)) scaleHits.push({ dim, lo: `${lo[0]}(n=${lo[2]}, med=${fmt(lo[1], 4)})`, hi: `${hi[0]}(n=${hi[2]}, med=${fmt(hi[1], 4)})`, ratio: Math.round(hi[1] / lo[1]) });
    }
    }
  }
  // fraction subset inside a percent-like group: a year/race slice whose values are ALL in [0,1] (>= 5 nonzero)
  // while another slice of the same group clearly lives on a 0-100 scale (its p99 > 5)
  if (pct || /rate|pct|percent|share|prevalence/i.test(g.ind + g.measure)) {
    for (const dim of ['year', 'geo']) {
      const subs = [...g.bySubset[dim].entries()].filter(([, v]) => v.length >= MIN_SUBSET_N);
      const big = subs.some(([, v]) => robustSummary(v).p99 > 5);
      if (!big) continue;
      for (const [k, vals] of subs) {
        let mx = 0, nz = 0; for (const v of vals) { if (v > mx) mx = v; if (v > 0) nz++; }
        if (mx <= 1 && nz >= MIN_SUBSET_N) scaleHits.push({ dim, fractionSubset: `${k}(n=${vals.length}, max=${mx})` });
      }
    }
  }
  if (scaleHits.length) { flags.push('SCALE_MIX'); detail.scale = scaleHits.slice(0, 4); }
  if (g.over100 > 0 && pct) { flags.push('IMPOSSIBLE'); detail.over100 = { n: g.over100, samples: g.over100Samples, p99: s.p99, max: s.max, how: pct }; }
  if (g.neg > 0 && !SIGNED_RE.test(g.ind + ' ' + g.measure)) { if (!flags.includes('IMPOSSIBLE')) flags.push('IMPOSSIBLE'); detail.negative = { n: g.neg, samples: g.negSamples, min: s.min }; }
  if (g.boundary > 0 && pct) { flags.push('BOUNDARY'); detail.boundary = g.boundary; }
  if (g.smallN > 0) { flags.push('SMALL_N'); detail.smallN = { n: g.smallN, ofRowsWithDen: g.hasDen }; }
  if (g.nulls > 0) flags.push('NULLS');
  const lbl = g.label;
  if (!lbl || lbl === g.ind || /^[A-Z]{1,4}\d{2,4}$/.test(lbl) || /^[a-z][a-z0-9]*\.[a-z_]/.test(lbl) || /^nea_/.test(lbl)) { flags.push('LABEL_RAW'); detail.label = lbl ?? null; }
  if (g.labelAlt.size) detail.labelAlt = [...g.labelAlt].slice(0, 3);
  if (g.vintages.size > 1) detail.vintages = [...g.vintages].slice(0, 6);
  groupReports.push({
    file: g.file, ind: g.ind, measure: g.measure, n: g.n, nServed: g.nServed, wired: true, label: lbl ?? null,
    unitField: [...g.units.keys()].slice(0, 3), unitInferred, percentLike: pct, stats: s,
    geoLevels: Object.fromEntries(g.geos), races: Object.fromEntries(g.races),
    yearMin: Math.min(...[...g.years.keys()].filter((y) => y !== 'null').map(Number)), yearMax: Math.max(...[...g.years.keys()].filter((y) => y !== 'null').map(Number)),
    nonIntShare: g.values.length ? +(g.nonInt / g.values.length).toFixed(3) : 0, flags, detail,
  });
}

// contamination: shared cells between groups
const pairCount = new Map();
for (const arr of cellIndex.values()) {
  if (typeof arr === 'number' || arr.length < 2) continue;
  for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) {
    const a = arr[i], b = arr[j];
    if (a === b) continue;
    const ga = groupIds[a], gb = groupIds[b];
    if (ga.ind === gb.ind && ga.measure === gb.measure) continue; // same group via other file => cross-file dup, not contamination
    const k = a < b ? `${a}|${b}` : `${b}|${a}`;
    pairCount.set(k, (pairCount.get(k) ?? 0) + 1);
  }
}
const contamination = [];
for (const [k, shared] of pairCount) {
  const [a, b] = k.split('|').map(Number);
  const ga = groupIds[a], gb = groupIds[b];
  const denom = Math.min(ga.cells, gb.cells);
  const frac = shared / denom;
  // same indicator id, different measure in the same file is common (e.g. count+pct) but identical values are not
  if (shared >= 5 && frac >= 0.3) {
    contamination.push({
      a: { file: ga.file, ind: ga.ind, measure: ga.measure, cells: ga.cells },
      b: { file: gb.file, ind: gb.ind, measure: gb.measure, cells: gb.cells },
      shared, fractionOfSmaller: +frac.toFixed(3), sameIndicator: ga.ind === gb.ind,
    });
  }
}
contamination.sort((x, y) => y.shared - x.shared);

const crossFileOut = [...crossFilePairs.entries()].map(([k, v]) => {
  const [a, b] = k.split('\u0001');
  return { a, b, same: v.same, diff: v.diff, sampleDiff: v.sample };
}).sort((x, y) => (y.diff + y.same) - (x.diff + x.same));

// ─── per-indicator rollup (across files) ────────────────────────────────────────
const byInd = new Map();
for (const gr of groupReports) {
  if (!gr.wired) continue;
  let e = byInd.get(gr.ind);
  if (!e) { e = { ind: gr.ind, files: new Set(), measures: new Set(), labels: new Set(), units: new Set(), n: 0, flags: new Set() }; byInd.set(gr.ind, e); }
  e.files.add(gr.file); e.measures.add(gr.measure); if (gr.label) e.labels.add(gr.label);
  e.units.add(gr.unitInferred); (gr.unitField ?? []).forEach((u) => e.units.add('field:' + u)); e.n += gr.nServed;
  gr.flags.forEach((f) => e.flags.add(f));
}
const indicators = [...byInd.values()].map((e) => ({
  ind: e.ind, files: [...e.files], measures: [...e.measures].slice(0, 12), nMeasures: e.measures.size, labels: [...e.labels].slice(0, 4),
  unitKinds: [...e.units].slice(0, 8), n: e.n, flags: [...e.flags],
}));

const classCounts = {};
for (const gr of groupReports) for (const f of gr.flags ?? []) classCounts[f] = (classCounts[f] ?? 0) + 1;
const fileClassCounts = { BOM: 0, UNWIRED: 0, RACE_UNMAPPED: 0, RACE_MISSING: 0, YEAR_BAD: 0, ORPHAN_GEO: 0, DUP_KEY_CONFLICT: 0, DUP_KEY_IDENTICAL: 0 };
for (const f of fileReports) {
  if (f.bom) fileClassCounts.BOM++;
  if (f.rowFile && !f.wired) fileClassCounts.UNWIRED++;
  if (!f.stat) continue;
  fileClassCounts.RACE_UNMAPPED += f.stat.raceUnmapped; fileClassCounts.RACE_MISSING += f.stat.noRace;
  fileClassCounts.YEAR_BAD += f.stat.yearBad; fileClassCounts.ORPHAN_GEO += f.stat.orphanGeo;
  fileClassCounts.DUP_KEY_CONFLICT += f.stat.dupKeyConflict; fileClassCounts.DUP_KEY_IDENTICAL += f.stat.dupKeyIdentical;
}
const report = {
  generatedAt: new Date().toISOString(),
  params: { YEAR_MIN, YEAR_MAX, MIN_SUBSET_N, SCALE_JUMP_RATIO },
  totals: {
    files: fileReports.length, rowFiles: fileReports.filter((f) => f.rowFile).length,
    wiredRowFiles: fileReports.filter((f) => f.rowFile && f.wired).length,
    rowsServed: fileReports.reduce((a, f) => a + (f.stat?.served ?? 0), 0),
    groups: groupReports.length, indicators: indicators.length,
  },
  groupClassCounts: classCounts,
  rowClassCounts: fileClassCounts,
  contamination, crossFile: crossFileOut, files: fileReports, groups: groupReports, indicators, coverageCells, sanity: sanity.finish(),
};
  report.tookMs = Date.now() - t0;
  return report;
}
