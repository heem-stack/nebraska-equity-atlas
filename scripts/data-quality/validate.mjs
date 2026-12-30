#!/usr/bin/env node
/**
 * npm run data:validate -- the data-standard gate (docs/data-standard.md).
 *
 *   node scripts/data-quality/validate.mjs                      all row files + check-duplicates, vs baseline
 *   node scripts/data-quality/validate.mjs --file public/data/x.json [--file ...]   intake check for new files
 *   node scripts/data-quality/validate.mjs --strict             ignore the baseline (everything must be clean)
 *   node scripts/data-quality/validate.mjs --update-baseline    record current violation counts as the ceiling
 *   node scripts/data-quality/validate.mjs --json out.json      machine-readable result
 *
 * Exit 1 when an 'error'-severity violation EXCEEDS its baseline ceiling (baseline.json). A violation
 * key is  CLASS | file | indicator_id | measure ; the baseline only ever ratchets DOWN: fixing data
 * lowers counts, --update-baseline records the lower ceiling, and any increase or any new key fails.
 * Brand-new files (intake) are always judged with --strict semantics: no baseline entry can exist for them.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, DATA_DIR, __dirname, urlOf, fmt } from './lib.mjs';
import { UNITS, UNIT_NAMES, DIRECTIONS, SEVERITY, STATS, MEASURE_TYPES, NOT_RANKED_TYPES, FORMAT_BY_UNIT } from './standard.mjs';
import { scanUserFacing } from './mojibake.mjs';
import { looksRawLabel, looksTitleCase, labelUnitConflict, unitLabel } from './labels.mjs';
import { analyze } from './analyze.mjs';

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const val = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : null; };
const fileArgs = argv.flatMap((a, i) => (a === '--file' ? [argv[i + 1]] : []));
const BASELINE = path.join(__dirname, 'baseline.json');
const REGISTRY = path.join(DATA_DIR, 'indicator_registry.json');

const registry = fs.existsSync(REGISTRY) ? JSON.parse(fs.readFileSync(REGISTRY, 'utf8')).indicators : {};
const baseline = fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf8')) : { violations: {} };

const SANITY_ALLOW = (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'sanity-allow.json'), 'utf8')); } catch { return {}; } })();
const report = analyze({ files: fileArgs.length ? fileArgs : null });
const wiredIntake = (f) => f.wired || fileArgs.length > 0; // intake files are not wired yet: still judged as if served

const V = []; // {cls, file, ind, measure, count, sample, severity}
function add(cls, file, ind, measure, count, sample) {
  if (!count) return;
  V.push({ cls, file, ind: ind ?? '', measure: measure ?? '', count, sample, severity: SEVERITY[cls] ?? 'warn' });
}

const metaFor = (id, measure) => {
  const e = registry[id];
  if (!e) return null;
  return { ...e, ...(e.measures?.[measure] ?? {}) };
};

// ── file-level ────────────────────────────────────────────────────────────────
for (const f of report.files) {
  if (f.parseError) { add('SCHEMA', f.file, '', '', 1, f.parseError); continue; }
  if (f.bom) add('BOM', f.file, '', '', 1, 'UTF-8 BOM (strip it; Node JSON.parse rejects it)');
  if (f.rowFile && !f.wired && !fileArgs.length) add('UNWIRED', f.file, '', '', 1, 'not loaded by any ALL_DATA_FILES entry');
  const st = f.stat;
  if (!st) continue;
  if (st.noRace) add('RACE_MISSING', f.file, '', '', st.noRace, `of ${st.served} rows`);
  if (st.raceUnmapped) add('RACE_UNMAPPED', f.file, '', '', st.raceUnmapped, Object.entries(st.raceUnmappedLabels).slice(0, 5).map(([k, v]) => `${k}(${v})`).join(', '));
  if (st.yearBad) add('YEAR_BAD', f.file, '', '', st.yearBad, st.yearBadSamples.join(', '));
  if (st.orphanGeo) add('ORPHAN_GEO', f.file, '', '', st.orphanGeo, st.orphanSamples.slice(0, 4).join(', '));
  if (st.dupKeyConflict) add('DUP_KEY_CONFLICT', f.file, '', '', st.dupKeyConflict, st.dupSamples.slice(0, 2).map((d) => `${d.key} ${d.a} vs ${d.b}`).join(' ; '));
  if (st.strataCollapse) add('STRATA_COLLAPSE', f.file, '', '', st.strataCollapse, (st.collapseSamples ?? []).join(' ; '));
  if (st.dupKeyIdentical) add('DUP_KEY_IDENTICAL', f.file, '', '', st.dupKeyIdentical, '');
  if (st.zeroPctHighMoe) add('ZERO_PCT_HIGH_MOE', f.file, '', '', st.zeroPctHighMoe, `percent of exactly 0 with MOE > ${STATS.ZERO_PCT_MAX_MOE_PTS} points must be suppressed (reason high_moe): ${(st.zeroMoeSamples ?? []).join(' ; ')}`);
  if (st.geoLevelMismatch) add('GEO_LEVEL_MISMATCH', f.file, '', '', st.geoLevelMismatch, `row's declared level, name or code disagree: ${(st.geoLevelSamples ?? []).join(' ; ')}`);
  if (st.nhLabelOnAlone) add('RACE_LABEL_BASIS', f.file, '', '', st.nhLabelOnAlone, `race label claims non-Hispanic on a race-alone-any-origin id: ${(st.nhLabelSamples ?? []).join(' ; ')}`);
  if (st.geoMissing) add('GEO_MISSING', f.file, '', '', st.geoMissing, 'row has no geography id');
  if (st.nullValues) add('NULLS', f.file, '', '', st.nullValues, '');
  if (st.nonNumeric) add('VALUE_TYPE', f.file, '', '', st.nonNumeric, Object.keys(st.nonNumericSamples ?? {}).join(' ; '));
  if (st.numericStrings) add('STRING_NUMBERS', f.file, '', '', st.numericStrings, 'numeric values stored as JSON strings (type should be number)');
}

// ── group-level (indicator, measure, file) ────────────────────────────────────
const seenMeta = new Set();
for (const g of report.groups) {
  if (!g.wired && !fileArgs.length) continue;
  if (!g.nServed && !fileArgs.length) continue;
  const meta = metaFor(g.ind, g.measure);
  const key = g.ind;
  if (!seenMeta.has(key)) {
    seenMeta.add(key);
    const base = registry[g.ind];
    if (!base) add('META_MISSING', g.file, g.ind, '', 1, 'indicator_id has no entry in public/data/indicator_registry.json');
    else {
      const miss = [];
      if (!base.label || base.label === g.ind || /^[a-z][a-z0-9]*\.[a-z_]/.test(base.label)) miss.push('label');
      if (!UNIT_NAMES.includes(base.unit)) miss.push('unit');
      if (!DIRECTIONS.includes(base.direction)) miss.push('direction');
      if (!base.domain) miss.push('domain');
      if (typeof base.decimals !== 'number') miss.push('decimals');
      if (typeof base.comparableAcrossRaces !== 'boolean') miss.push('comparableAcrossRaces');
      if (miss.length) add('META_INCOMPLETE', g.file, g.ind, '', miss.length, miss.join(','));
    }
  }
  const s = g.stats;
  if (meta && s && s.n) {
    const U = UNITS[meta.unit];
    if (U) {
      const tol = 1e-6;
      let bad = null;
      if (meta.signed) bad = null;
      else if (Number.isFinite(U.max) && s.max > U.max + tol) bad = `max ${fmt(s.max, 4)} > ${U.max} for unit ${meta.unit}`;
      else if (Number.isFinite(U.min) && s.min < U.min - tol && !meta.signed) bad = `min ${fmt(s.min, 4)} < ${U.min} for unit ${meta.unit}`;
      else if (meta.unit === 'percent_0_100' && s.n >= 20 && s.p99 <= 1 && s.median > 0) bad = `values look like 0-1 proportions (p99 ${fmt(s.p99, 4)}) but unit is percent_0_100`;
      else if (meta.unit === 'proportion' && s.n >= 20 && s.median > 1) bad = `values look like 0-100 (median ${fmt(s.median)}) but unit is proportion`;
      if (bad && !SANITY_ALLOW.unitMismatchIds?.[g.ind]) add('UNIT_MISMATCH', g.file, g.ind, g.measure, g.nServed, bad);
    }
  }
  // a headcount is an integer: a 'count' id whose values are mostly fractional is a rate, score or average typed as a count (stat-datawriter 2026-12-23: NAEP scale scores, wage-gap index, per-10k offices)
  if (meta && meta.unit === 'count' && meta.measureType !== 'mean' && !meta.fractionalOk && !meta.hidden && !SANITY_ALLOW.fractionalCountIds?.[g.ind] && s && s.n >= 20 && (g.nonIntShare ?? 0) > 0.1 && !(meta.composition))
    add('COUNT_NOT_INTEGER', g.file, g.ind, g.measure, g.nServed, `${Math.round((g.nonIntShare ?? 0) * 100)}% of values are fractional (median ${fmt(s.median, 3)}, max ${fmt(s.max, 3)}) but unit is count`);
  if (g.flags?.includes('SCALE_MIX')) {
    const rateLike = meta && ['percent_0_100', 'proportion', 'rate_per_100k'].includes(meta.unit);
    // counts legitimately differ by geography level and race size; only year-over-year jumps matter for them
    const hits = meta?.composition || SANITY_ALLOW.scaleMixIds?.[g.ind] ? [] : (g.detail.scale ?? []).filter((h) => rateLike); // scaleMixIds: genuine sub-1 percents / zero-inflated small-n shares, each with its source-level reason in sanity-allow.json
    if (hits.length) add('SCALE_MIX', g.file, g.ind, g.measure, hits.length, JSON.stringify(hits[0]));
  }
  if (g.detail?.labelAlt?.length) add('LABEL_CONFLICT', g.file, g.ind, g.measure, g.detail.labelAlt.length, `${g.label} || ${g.detail.labelAlt[0]}`);
  if (g.flags?.includes('SMALL_N')) add('SMALL_N', g.file, g.ind, g.measure, g.detail.smallN.n, `denominator < ${STATS.MIN_DENOMINATOR}`);
  if (g.flags?.includes('BOUNDARY') && meta && ['percent_0_100', 'proportion'].includes(meta.unit)) add('BOUNDARY', g.file, g.ind, g.measure, g.detail.boundary, 'exact 0/100');
}
// within one indicator_id, every share-type measure must use ONE scale (percent_0_100 xor proportion): /results groups the measures
// of an indicator into one row, so a 0-1 fraction beside a 0-100 percent there is a 100x display error
{
  const byInd = new Map();
  for (const g of report.groups) {
    if (!g.wired || !g.nServed) continue;
    const meta = metaFor(g.ind, g.measure);
    if (!meta || !['percent_0_100', 'proportion'].includes(meta.unit) || meta.mixedUnitsOk) continue;
    if (!byInd.has(g.ind)) byInd.set(g.ind, new Map());
    const m = byInd.get(g.ind);
    if (!m.has(meta.unit)) m.set(meta.unit, []);
    m.get(meta.unit).push(`${g.measure || '(none)'}@${g.file}`);
  }
  for (const [ind, m] of byInd) if (m.size > 1) add('UNIT_INCONSISTENT', [...m.values()][0][0].split('@')[1], ind, '', m.size, [...m.entries()].map(([u, a]) => `${u}: ${a.slice(0, 2).join(', ')}`).join(' || '));
}
// MEASURE_LABEL_COLLISION: two served measures of one visible id print under one identical reader label (tables, block titles and the
// Grant Builder / CNA cannot tell them apart; the Grant Builder drops such indicators). Every measure needs its own registry label.
{
  const seen = new Map();
  for (const g of report.groups) {
    if (!g.wired || !g.nServed) continue;
    const e = registry[g.ind]; if (!e || e.hidden || e.supersededBy) continue;
    const mm = e.measures?.[g.measure]; if (mm?.hidden) continue;
    if (!(g.stats?.n > 0)) continue; // a measure with no served value (all suppressed) prints nothing, so its label cannot collide
    const label = mm?.label ?? e.label;
    const k = `${g.ind}\u0001${label}`;
    if (!seen.has(k)) seen.set(k, new Set());
    seen.get(k).add(g.measure);
  }
  for (const [k, ms] of seen) if (ms.size > 1) { const [ind, label] = k.split('\u0001'); add('MEASURE_LABEL_COLLISION', '', ind, '', ms.size, `${ms.size} measures share the label '${label}': ${[...ms].slice(0, 3).join(' | ')}`); }
}
// cross-file: same (indicator, measure) with contradicting unit-range class across files
{
  // a group is '0-1 scale' when its values lie in 0-1 and it has some positive median; for an id whose unit IS proportion a zero median (a sparse series, most cells 0) does not make it another scale
  const cls = (g, unit) => (g.stats?.n >= 5 ? (g.stats.max <= 1.0001 && (g.stats.median > 0 || (unit === 'proportion' && g.stats.max > 0)) ? 'frac01' : 'other') : null);
  const by = new Map();
  for (const g of report.groups) {
    if (!g.wired || !g.nServed) continue;
    const k = `${g.ind}\u0001${g.measure}`;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(g);
  }
  for (const [k, gs] of by) {
    const meta = metaFor(gs[0].ind, gs[0].measure);
    const c = new Set(gs.map((g) => cls(g, meta?.unit)).filter(Boolean));
    // only flag when the unit says "0-100" (share/rate) yet one file stores fractions, or the reverse
    if (c.size > 1 && meta && ['percent_0_100', 'proportion'].includes(meta.unit) && !SANITY_ALLOW.scaleMixIds?.[gs[0].ind]) {
      const odd = gs.filter((g) => cls(g, meta.unit) === (meta.unit === 'percent_0_100' ? 'frac01' : 'other')).map((g) => g.file);
      add('SCALE_MIX', odd[0], gs[0].ind, gs[0].measure, odd.length, `cross-file scale mix; offending: ${odd.join(', ')}`);
    }
  }
}
// CONTAMINATION: two DIFFERENT visible indicators that carry the same numbers. Superseded/hidden ids are not shown to readers (a superseded twin is the fix),
// and pairs listed in contamination-explained.json are related measures whose values legitimately coincide (each entry carries its reason and evidence).
const CONTAM_EXPLAINED = (() => { try { return new Set(JSON.parse(fs.readFileSync(path.join(__dirname, 'contamination-explained.json'), 'utf8')).pairs.map((p) => [p.a, p.b].sort().join(' ~ '))); } catch { return new Set(); } })();
for (const c of report.contamination) {
  const ra = registry[c.a.ind], rb = registry[c.b.ind];
  if ((ra && (ra.hidden || ra.supersededBy)) || (rb && (rb.hidden || rb.supersededBy))) continue;
  if (CONTAM_EXPLAINED.has([c.a.ind, c.b.ind].sort().join(' ~ '))) continue;
  if (c.fractionOfSmaller >= 0.9 && c.shared >= 20) add('CONTAMINATION', c.a.file, c.a.ind, c.a.measure, c.shared, `shares ${c.shared} identical cells with ${c.b.ind}/${c.b.measure} [${c.b.file}]`);
}

// ── gap eligibility for EVERY registered id (wired or not): totals/counts/indices/ratios/composition must be explicitly non-comparable ──
for (const [id, e] of Object.entries(registry)) {
  const bad = [];
  if (!MEASURE_TYPES.includes(e.measureType)) bad.push(`measureType '${e.measureType}' invalid`);
  if (NOT_RANKED_TYPES.includes(e.measureType) && e.comparableAcrossRaces !== false) bad.push(`${e.measureType} must have comparableAcrossRaces:false`);
  if (e.unit === 'count' && e.comparableAcrossRaces !== false) bad.push('count unit must be comparableAcrossRaces:false');
  if (e.unit === 'usd' && e.comparableAcrossRaces && !['median', 'mean', 'per_capita'].includes(e.measureType)) bad.push('dollar id that is not a median/mean/per-capita must not be comparable (dollar totals are never ranked)');
  for (const [m, o] of Object.entries(e.measures ?? {})) if (o.unit && ['count', 'ratio', 'index'].includes(o.unit) && o.comparableAcrossRaces !== false) bad.push(`measure ${m}: ${o.unit} must be comparableAcrossRaces:false`);
  if (bad.length) add('GAP_ELIGIBILITY', '', id, '', bad.length, bad.join('; '));
}
// ── SUPERSESSION_CYCLE: an id that names a replacement which is itself superseded by it (or by a chain back to it) hides BOTH ids from every page ──
for (const [id, e] of Object.entries(registry)) {
  if (!e.supersededBy) continue;
  const seen = new Set([id]); let cur = e.supersededBy; let bad = null;
  for (let i = 0; i < 20 && cur; i++) { if (!registry[cur]) { bad = `replacement '${cur}' is not a registered id`; break; } if (seen.has(cur)) { bad = `supersession cycle: ${[...seen, cur].join(' -> ')}`; break; } seen.add(cur); cur = registry[cur].supersededBy; }
  if (bad) add('SUPERSESSION_CYCLE', '', id, '', 1, bad);
}
// ── reader-facing label + format for EVERY registered id (docs/data-standard.md section 11): one source for results, analyze, compare, trends, downloads, SEO ──
{
  const byLabel = new Map();
  // intake mode (--file): the per-id label/format checks judge only the ids the intake files carry; other sessions' still-staged ids are judged when their intake files are validated, not by the full gate (they are hidden from readers until integrated)
  const inIntake = (e) => !fileArgs.length || (e.files ?? []).some((rf) => fileArgs.some((a) => String(a).replace(/\\/g, '/').endsWith('/' + rf) || a === rf));
  for (const [id, e] of Object.entries(registry)) {
    if (!inIntake(e) || (e.staged && !fileArgs.length)) { if (e.hidden || e.supersededBy) continue; const k0 = String(e.label).toLowerCase(); if (!byLabel.has(k0)) byLabel.set(k0, []); byLabel.get(k0).push(id); continue; }
    if (looksRawLabel(e.label)) add('LABEL_RAW', '', id, '', 1, `label '${e.label}' looks like an id/table code`);
    else if (looksTitleCase(e.label)) add('LABEL_CASE', '', id, '', 1, `label '${e.label}' is Title Case (use sentence case)`);
    const lu = labelUnitConflict(e.label, e.unit);
    if (lu) add('LABEL_UNIT', '', id, '', 1, `'${e.label}': ${lu}`);
    if (!e.unitLabel || e.unitLabel !== unitLabel(e)) add('UNITLABEL_MISSING', '', id, '', 1, `unitLabel '${e.unitLabel}' should be '${unitLabel(e)}'`);
    const f = FORMAT_BY_UNIT[e.unit];
    if (f && !(e.unit === 'count' && SANITY_ALLOW.fractionalCountIds?.[id]) && (!Number.isInteger(e.decimals) || e.decimals < f.min || e.decimals > f.max)) add('FORMAT_DECIMALS', '', id, '', 1, `decimals ${e.decimals} outside ${f.min}-${f.max} for ${e.unit}`);
    if (e.hidden || e.supersededBy) continue; // hidden and superseded twins are not shown to readers: only visible ids can make a label ambiguous
    const k = String(e.label).toLowerCase();
    if (!byLabel.has(k)) byLabel.set(k, []);
    byLabel.get(k).push(id);
  }
  for (const [k, ids] of byLabel) if (ids.length > 1) add('LABEL_DUP', '', ids[0], '', ids.length, `'${k}' used by ${ids.join(', ')}`);
  for (const [k, ids] of byLabel) { const doms = new Set(ids.map((i) => registry[i]?.domain)); if (ids.length > 1 && doms.size > 1) add('LABEL_DOMAIN_SPLIT', '', ids[0], '', doms.size, `'${k}' sits in ${[...doms].join(' + ')} (${ids.join(', ')}): one measure, one domain`); }
}
// ── VALUE_TWIN: ids that carry the same numbers under different ids/labels (not seen by LABEL_DUP or the row-level duplicate check) ──
const TWIN_EXPLAINED = (() => { try { return new Set((JSON.parse(fs.readFileSync(path.join(__dirname, 'contamination-explained.json'), 'utf8')).valueTwins ?? []).map((p) => [p.a, p.b].sort().join(' ~ '))); } catch { return new Set(); } })();
if (!fileArgs.length) {
  const { findTwins } = await import('./value-twins.mjs');
  for (const t of findTwins()) {
    if (registry[t.a]?.supersededBy === t.b || registry[t.b]?.supersededBy === t.a) continue; // already resolved in the registry
    if ((registry[t.a] && (registry[t.a].hidden || registry[t.a].supersededBy)) || (registry[t.b] && (registry[t.b].hidden || registry[t.b].supersededBy))) continue; // a superseded/hidden twin is not shown to readers
    if (TWIN_EXPLAINED.has([t.a, t.b].sort().join(' ~ '))) continue; // documented in contamination-explained.json (valueTwins)
    add('VALUE_TWIN', '', t.a, '', t.shared, `${t.a} and ${t.b}: ${(t.fractionOfSmaller * 100).toFixed(0)}% of the smaller id's sampled cells are identical`);
  }
}
// ── SOURCE_MISSING: every served id needs a real source string (publisher + series), not blank / 'Other' ──
{
  const WIRED_IDS = new Set(report.groups.filter((g) => g.wired && g.nServed).map((g) => g.ind));
  for (const [id, e] of Object.entries(registry)) {
    if (!WIRED_IDS.has(id) && !fileArgs.length) continue;
    const src = String(e.source ?? '').trim();
    if (!src || /^other$/i.test(src)) add('SOURCE_MISSING', '', id, '', 1, 'registry entry has no source string (publisher + series); the owning session supplies one in its manifest or registry-overrides.json');
  }
}
// ── RACE_BASIS: every id carries a valid basis code; no copy overclaims non-Hispanic for all groups ──
{
  const CODES = ['acs_iteration', 'nonhispanic_all', 'alone_any_origin', 'mixed', 'not_applicable', 'unverified'];
  let unv = 0;
  for (const [id, e] of Object.entries(registry)) {
    if (!CODES.includes(e.race_basis)) add('RACE_BASIS', '', id, '', 1, `race_basis '${String(e.race_basis).slice(0, 40)}' is not one of ${CODES.join('|')}`);
    else if (e.race_basis === 'unverified') { unv++; if (unv <= 400) add('RACE_BASIS_UNVERIFIED', '', id, '', 1, 'source basis not established'); }
  }
  if (!fileArgs.length) {
    // precision_basis: every VISIBLE id states how its precision is known (moe | se | counts | exact_count | modeled | source_publishes_none); absent = unknown, listed in a report (not an error yet)
    // LABEL_UNDEFINED: no visible id may carry the words undefined / null / NaN in its label or definition (a generator wrote a missing field as text)
    { const reLabel = /\b(undefined|null|NaN)\b/; const reDef = /\b(undefined|NaN)\b/; /* a definition may legitimately say 'null' (suppressed cells are null with a reason); only a generator artifact reads undefined / NaN there */ const off = []; for (const [id, e] of Object.entries(registry)) { if (e.hidden || e.supersededBy) continue; if (reLabel.test(String(e.label ?? '')) || reDef.test(String(e.definition ?? ''))) off.push(id); }
      for (const id of off) add('LABEL_UNDEFINED', '', id, '', 1, `label '${String(registry[id].label).slice(0, 60)}' / definition '${String(registry[id].definition).slice(0, 60)}' contains undefined, null or NaN`);
      try { fs.writeFileSync(path.join(__dirname, 'reports', 'label-undefined.json'), JSON.stringify({ generatedAt: new Date().toISOString(), offenders: off }, null, 1)); } catch { /* report only */ } }
    const PB = ['moe', 'se', 'counts', 'exact_count', 'modeled', 'source_publishes_none'];
    const missing = []; const byDom = {}; const bad = [];
    for (const [id, e] of Object.entries(registry)) { if (e.hidden || e.supersededBy) continue; if (e.precision_basis === undefined) { missing.push(id); byDom[e.domain ?? '?'] = (byDom[e.domain ?? '?'] ?? 0) + 1; } else if (!PB.includes(e.precision_basis)) bad.push(`${id}=${e.precision_basis}`); }
    if (missing.length) add('PRECISION_BASIS_MISSING', '', `(${missing.length} visible ids)`, '', missing.length, `by domain: ${Object.entries(byDom).sort((a, b) => b[1] - a[1]).map(([d, n]) => `${d} ${n}`).join(', ')}; full list scripts/data-quality/reports/precision-basis.json`);
    if (bad.length) add('PRECISION_BASIS_BAD', '', bad[0], '', bad.length, bad.slice(0, 6).join(', '));
    try { fs.mkdirSync(path.join(__dirname, 'reports'), { recursive: true }); fs.writeFileSync(path.join(__dirname, 'reports', 'precision-basis.json'), JSON.stringify({ generatedAt: new Date().toISOString(), vocabulary: PB, visible: Object.values(registry).filter((e) => !e.hidden && !e.supersededBy).length, missing: missing.length, missingByDomain: byDom, missingIds: missing, bad }, null, 1)); } catch { /* report only */ }
    const OVERCLAIM = [/\b(black|asian|aian|nhpi|multiracial|all (race|racial|single-race) (groups|categories))\b[^.\n<]{0,70}\b(mean|means|are|is|=)\s+(all\s+)?non-?hispanic/i];
    const walk = (d) => { for (const en of fs.readdirSync(d, { withFileTypes: true })) { if (['node_modules', '.next'].includes(en.name) || en.name.startsWith('.')) continue; const p = path.join(d, en.name); if (en.isDirectory()) walk(p); else if (/\.(tsx?|md)$/.test(en.name) && en.name !== 'data-standard.md') { const t = fs.readFileSync(p, 'utf8'); for (const re of OVERCLAIM) { const m = re.exec(t); if (m) add('RACE_BASIS_COPY', path.relative(ROOT, p), '', '', 1, m[0].slice(0, 120)); } } } };
    for (const d of ['app', 'components', 'lib', 'docs']) if (fs.existsSync(path.join(ROOT, d))) walk(path.join(ROOT, d));
  }
}

// ── RETIRED_REFERENCED: retire in the registry first, delete in a later wave after a grep proves no references (coordinator protocol 2026-12-20) ──
if (!fileArgs.length) {
  const retired = new Set();
  try { const d = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'data-pull', 'manifests', 'legacy_file_decisions.json'), 'utf8')).files ?? {}; for (const [f, x] of Object.entries(d)) if (/retired|replaced/.test(x.decision)) retired.add(f); } catch { /* none */ }
  try { for (const r of JSON.parse(fs.readFileSync(path.join(__dirname, 'fixes.json'), 'utf8')).rules) if (r.fileDeletedAfter) retired.add(r.file); } catch { /* none */ }
  const scanFiles = [];
  for (const d of ['components', 'lib', 'app', '__tests__']) { const base = path.join(ROOT, d); if (!fs.existsSync(base)) continue; const walk = (dd) => { for (const en of fs.readdirSync(dd, { withFileTypes: true })) { const pp = path.join(dd, en.name); if (en.isDirectory()) walk(pp); else if (/\.(tsx?|json)$/.test(en.name) && !/\.generated\./.test(en.name)) scanFiles.push(pp); } }; walk(base); }
  for (const pp of scanFiles) { const t = fs.readFileSync(pp, 'utf8'); for (const f of retired) if (t.includes(`/data/${f}`)) add('RETIRED_REFERENCED', path.relative(ROOT, pp), f, '', 1, `names retired/missing data file ${f}`); }
}

// ── MOJIBAKE: garbled text in any user-facing string (registry, labels, downloads catalog, shard index, page copy) ──
if (!fileArgs.length) for (const f of scanUserFacing()) add('MOJIBAKE', f.source, '', '', 1, `${f.path} ${f.ctx}`);

// ── PLACE_CLASS: every geo_crosswalk.json place entry carries place_class (city | village | CDP | null), generated by
// scripts/data-pull/wiring/build-place-class.mjs from the Census suffix of the place files; lib/analyze-places.ts geoKind reads it.
// A missing/invalid field, a non-place entry carrying one, or an "_cdp" id / "CDP" name that is not class CDP is a violation.
if (!fileArgs.length) {
  const xwFile = path.join(DATA_DIR, 'geo_crosswalk.json');
  if (fs.existsSync(xwFile)) {
    const xw = JSON.parse(fs.readFileSync(xwFile, 'utf8').replace(/^\uFEFF/, ''));
    const bad = { missing: [], invalid: [], stray: [], cdp: [] };
    for (const r of xw) {
      if (r.geography_type !== 'place') { if ('place_class' in r) bad.stray.push(r.geography_id); continue; }
      if (!('place_class' in r)) { bad.missing.push(r.geography_id); continue; }
      if (r.place_class !== null && !['city', 'village', 'CDP'].includes(r.place_class)) { bad.invalid.push(`${r.geography_id}=${JSON.stringify(r.place_class)}`); continue; }
      if ((/_cdp$/.test(r.geography_id) || /\bCDP\b/.test(r.name ?? '')) && r.place_class !== 'CDP') bad.cdp.push(r.geography_id);
    }
    const f = 'geo_crosswalk.json';
    add('PLACE_CLASS', f, '', 'missing', bad.missing.length, `place entries without place_class (run build-place-class.mjs): ${bad.missing.slice(0, 5).join(', ')}`);
    add('PLACE_CLASS', f, '', 'invalid', bad.invalid.length, `place_class is not city/village/CDP/null: ${bad.invalid.slice(0, 5).join(', ')}`);
    add('PLACE_CLASS', f, '', 'stray', bad.stray.length, `non-place entries carrying place_class: ${bad.stray.slice(0, 5).join(', ')}`);
    add('PLACE_CLASS', f, '', 'cdp', bad.cdp.length, `an "_cdp" id or a "CDP" name whose class is not CDP: ${bad.cdp.slice(0, 5).join(', ')}`);
  }
}

// ── COVERAGE_COMPLETE: re-count served cells against the committed independent snapshot (reports/coverage-matrix.json, built from Census-published denominators) ──
// (a) regression: served non-null cells for (id, level, race, year) may never drop below the snapshot
// (b) open gaps (source publishes the cell, we do not carry it, universe >= MIN_DENOMINATOR) must not exceed the acknowledged allowance in coverage-allow.json
//     ({ "<id>|<level>": { maxOpen, owner, reason } }); a gap with no allowance entry is an error. Fixing a gap lowers openNow; shrink the allowance when you do.
if (!fileArgs.length) {
  const covPath = path.join(__dirname, 'reports', 'coverage-matrix.json');
  const allowPath = path.join(__dirname, 'coverage-allow.json');
  if (fs.existsSync(covPath) && report.coverageCells) {
    const snap = JSON.parse(fs.readFileSync(covPath, 'utf8'));
    const allow = fs.existsSync(allowPath) ? JSON.parse(fs.readFileSync(allowPath, 'utf8')).allow ?? {} : {};
    const reg = {}; const openNow = {}; const dropped = {};
    for (const f of snap.families) for (const c of f.cells ?? []) {
      if (c.published == null) continue;
      const now = report.coverageCells[`${c.id}|${c.level}|${c.race}|${c.year}`] ?? 0;
      const k = `${c.id}|${c.level}`;
      // STRICT: any drop below the snapshot fails. (A 1-cell/2% tolerance was added 2026-12-20 right after the gate fired on econ's drop and has been reverted:
      //  a tolerance needs a reason independent of one event plus coordinator review. Legitimate removals go in coverage-allow.json `explained` with evidence.)
      if (now < c.served - (allow[`${c.id}|${c.level}`]?.explained?.[`${c.race}|${c.year}`] ?? 0)) { (dropped[k] ??= { n: 0, ex: [] }).n++; if (dropped[k].ex.length < 2) dropped[k].ex.push(`${c.race} ${c.year}: ${now} < ${c.served}`); }
      if (c.info) continue; // legacy-only series are INFORMATIONAL in the matrix (not part of the coverage claim); the served-regression check above still applies
      openNow[k] = (openNow[k] ?? 0) + Math.max(0, c.open - Math.max(0, now - c.served));
    }
    for (const [k, pnd] of Object.entries(JSON.parse(fs.readFileSync(allowPath, 'utf8')).pending ?? {})) { const [id, level] = k.split('|'); add('COVERAGE_COMPLETE', '', id, level, pnd.cells, `UNEXPLAINED served-cell drop awaiting restoration/evidence (${pnd.owner}, since ${pnd.since}): ${pnd.note}`); }
    for (const [k, d] of Object.entries(dropped)) { const [id, level] = k.split('|'); add('COVERAGE_COMPLETE', '', id, level, d.n, `served cells dropped below the snapshot (${d.ex.join('; ')})`); }
    for (const [k, n] of Object.entries(openNow)) {
      const max = allow[k]?.maxOpen ?? 0;
      if (n > max) { const [id, level] = k.split('|'); add('COVERAGE_COMPLETE', '', id, level, n - max, `${n} open gap cells (allowance ${max}): source publishes them, we do not carry them`); }
    }
  }
}
// ── STATISTICAL SANITY (sanity.mjs, fed by analyze.mjs): sentinels, ranges, num/den, vintage, subgroup/partition/additivity, year gaps; outliers go to the review file ──
if (report.sanity) {
  for (const v of report.sanity.violations) add(v.cls, v.file, v.ind, v.measure, v.count, v.sample);
  if (!fileArgs.length) { try { fs.writeFileSync(path.join(__dirname, 'reports', 'sanity-review.json'), JSON.stringify({ generatedBy: 'validate.mjs (sanity.mjs)', note: 'OUTLIER_REVIEW: robust modified-z (|z|>=8) AND outside 3 x IQR fences, cross-sectional per (indicator, measure, level, year, race); a prompt for a human check against the source, never an auto-delete. yearGaps lists interior missing years per annual series.', stats: report.sanity.stats, ...report.sanity.review }, null, 1) + '\n'); } catch { /* reports dir missing */ } }
  if (report.sanity.review.outlierTotal) add('OUTLIER_REVIEW', '', '', '', report.sanity.review.outlierTotal, 'see scripts/data-quality/reports/sanity-review.json');
}
// R-2 (p2-integrate): a rate with an explicit 'per N' label (registry unit 'rate' or 'rate_per_100k', e.g. CHR preventable hospital stays per 100,000 Medicare enrollees) reaches thousands by definition and a source that rounds it publishes whole numbers: it is not count-like. Detector false positive, first hit when the 93 CHR cells of that id outgrew the n >= 20 threshold (the 18 earlier cells were below it).
const RATE_PER_N = (m) => (m.unit === 'rate' || m.unit === 'rate_per_100k') && /\bper\s+[\d,]+/i.test(String(m.unitLabel ?? m.per ?? ''));
// data evidence: integer-valued, count-sized numbers under a comparable non-dollar unit
for (const g of report.groups) {
  if (!g.wired || !g.nServed) continue;
  const meta = metaFor(g.ind, g.measure);
  if (meta?.comparableAcrossRaces && meta.unit !== 'usd' && meta.unit !== 'years' && g.stats?.n >= 20 && (g.nonIntShare ?? 1) < 0.02 && g.stats.median >= 1000 && !meta.signed && !RATE_PER_N(meta))
    add('GAP_ELIGIBILITY', g.file, g.ind, g.measure, g.nServed, `integer values with median ${fmt(g.stats.median)} look like counts but the id is comparableAcrossRaces`);
}

// ── fold in the existing duplicate gate ───────────────────────────────────────
let dupGate = null;
if (!fileArgs.length) {
  const r = spawnSync(process.execPath, ['--max-old-space-size=6000', path.join(ROOT, 'scripts', 'audits', 'check-duplicate-data.mjs')], { cwd: ROOT, encoding: 'utf8', timeout: 1200000 });
  dupGate = { status: r.status, tail: (r.stdout + r.stderr).trim().split('\n').slice(-6).join('\n') };
}

// results_file_geo_index.json must be current: a file missing from it may never load on county/ZIP pages
let indexGate = null;
if (!fileArgs.length) {
  const r = spawnSync(process.execPath, ['--max-old-space-size=6000', path.join(ROOT, 'scripts', 'build-results-file-index.mjs'), '--check'], { cwd: ROOT, encoding: 'utf8', timeout: 600000 });
  indexGate = { status: r.status, tail: (r.stdout + r.stderr).trim().split('\n').slice(-3).join('\n') };
}
// geo shards must match their sources (data-gap-wiring: verify-shards fails on stale shards / registry-vs-shard drift)
let shardGate = null;
if (!fileArgs.length && fs.existsSync(path.join(ROOT, 'scripts', 'data-pull', 'wiring', 'verify-shards.mjs'))) {
  const r = spawnSync(process.execPath, ['--max-old-space-size=6000', path.join(ROOT, 'scripts', 'data-pull', 'wiring', 'verify-shards.mjs'), '--quick'], { cwd: ROOT, encoding: 'utf8', timeout: 900000 });
  shardGate = { status: r.status, tail: (r.stdout + r.stderr).trim().split('\n').slice(-3).join('\n') };
}
// registry entries that still need a unit rescale must not be wired
for (const [id, e] of Object.entries(registry)) if (/must be rescaled/.test(e.note ?? '') && report.groups.some((g) => g.ind === id && g.nServed)) add('META_INCOMPLETE', '', id, '', 1, e.note);

// ── baseline comparison ───────────────────────────────────────────────────────
const keyOf = (v) => `${v.cls}|${v.file}|${v.ind}|${v.measure}`;
const mine = {};
for (const v of V) mine[keyOf(v)] = (mine[keyOf(v)] ?? 0) + v.count;
const strict = flag('strict') || fileArgs.length > 0;
const failing = [];
for (const v of V) {
  if (v.severity !== 'error') continue;
  const allowed = strict ? 0 : (baseline.violations[keyOf(v)]?.count ?? 0);
  if (v.count > allowed) failing.push({ ...v, allowed });
}
if (flag('update-baseline')) {
  const next = { generatedAt: new Date().toISOString(), note: 'ceiling per violation key; only ratchets down. See CHANGELOG.md.', violations: {} };
  for (const v of V) if (v.severity === 'error') next.violations[keyOf(v)] = { count: v.count, sample: String(v.sample ?? '').slice(0, 160), reason: baseline.violations[keyOf(v)]?.reason ?? 'unresolved: see CHANGELOG.md/Phase 3' };
  fs.writeFileSync(BASELINE, JSON.stringify(next, null, 1) + '\n');
  console.log(`baseline.json updated: ${Object.keys(next.violations).length} violation keys`);
}

// ── output ────────────────────────────────────────────────────────────────────
const byCls = {};
for (const v of V) { byCls[v.cls] = byCls[v.cls] ?? { keys: 0, count: 0, severity: v.severity }; byCls[v.cls].keys++; byCls[v.cls].count += v.count; }
console.log(`data:validate  ${fileArgs.length ? `intake (${fileArgs.length} file${fileArgs.length > 1 ? 's' : ''}, strict)` : strict ? 'strict' : 'vs baseline'}   rows served ${report.totals.rowsServed.toLocaleString()}   registry ${Object.keys(registry).length} indicators`);
console.log('class'.padEnd(18) + 'severity'.padEnd(10) + 'keys'.padEnd(8) + 'count');
for (const [c, o] of Object.entries(byCls).sort((a, b) => (a[1].severity === 'error' ? 0 : 1) - (b[1].severity === 'error' ? 0 : 1) || b[1].count - a[1].count))
  console.log(c.padEnd(18) + o.severity.padEnd(10) + String(o.keys).padEnd(8) + o.count);
if (dupGate) console.log(`\ncheck-duplicates: ${dupGate.status === 0 ? 'PASS' : 'FAIL'}${dupGate.status === 0 ? '' : '\n' + dupGate.tail}`);
if (failing.length) {
  console.log(`\n${failing.length} violation key(s) exceed ${strict ? 'zero' : 'their baseline'}:`);
  for (const v of failing.slice(0, fileArgs.length ? 200 : 40)) console.log(`  ${v.cls} ${v.file} ${v.ind}${v.measure ? '/' + v.measure : ''}: ${v.count}${v.allowed ? ` (allowed ${v.allowed})` : ''}  ${String(v.sample ?? '').slice(0, 200)}`);
  if (failing.length > 40 && !fileArgs.length) console.log(`  ... ${failing.length - 40} more (use --json)`);
}
const dupFail = dupGate && dupGate.status !== 0;
const indexFail = indexGate && indexGate.status !== 0;
if (indexGate) console.log(`results-file-index: ${indexFail ? 'FAIL\n' + indexGate.tail : 'current'}`);
if (shardGate) console.log(`verify-shards: ${shardGate.status === 0 ? 'OK' : 'FAIL\n' + shardGate.tail}`);
const ok = failing.length === 0 && !dupFail && !indexFail && !(shardGate && shardGate.status !== 0);
console.log(`\n${ok ? 'PASS' : 'FAIL'}`);
if (val('json')) fs.writeFileSync(val('json'), JSON.stringify({ ok, byCls, failing, violations: V, dupGate }, null, 1));
process.exit(ok ? 0 : 1);
