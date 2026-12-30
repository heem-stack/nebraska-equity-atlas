#!/usr/bin/env node
/**
 * Builds / refreshes public/data/indicator_registry.json -- the single source of indicator metadata
 * (label, unit, decimals, kind, direction, domain, definition, source, comparability).
 *
 *   node scripts/data-quality/build-registry.mjs [--cached]     (--cached reuses reports/profile.json)
 *
 * Behaviour:
 *  - one entry per indicator_id found in a row file; per-measure overrides under `measures`
 *  - an entry with "reviewed": true is NEVER overwritten (hand edits win); everything else is
 *    re-derived from (a) lib/indicator-directions.ts, (b) lib/indicator-labels.ts curated overrides,
 *    (c) the row's own label/unit/source, (d) value-range evidence from the profile
 *  - ambiguous derivations are recorded in `review: [reasons]` so a human can close them
 * Output is deterministic (sorted keys) so diffs are reviewable.
 */
import { cleanLabel, unitLabel } from './labels.mjs';
import { classifyRaceBasis } from './race-basis.mjs';
import { canonDomain } from './domain-rules.mjs';
import { deriveSource } from './source-rules.mjs';
import { manifestFiles } from './coverage-lib.mjs';
import { tableOf } from './coverage-lib.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA_DIR, __dirname, inferUnitFull, unitFieldKind } from './lib.mjs';
import { UNITS, KINDS, DIRECTIONS } from './standard.mjs';
import { analyze } from './analyze.mjs';

const REG_PATH = path.join(DATA_DIR, 'indicator_registry.json');
const args = new Set(process.argv.slice(2));

// ── inputs ────────────────────────────────────────────────────────────────────
function loadReport() {
  const cache = path.join(__dirname, 'reports', 'profile.json');
  if (args.has('--cached') && fs.existsSync(cache)) return JSON.parse(fs.readFileSync(cache, 'utf8'));
  return analyze();
}

function parseDirections() {
  const src = fs.readFileSync(path.join(ROOT, 'lib', 'indicator-directions.ts'), 'utf8');
  const map = {};
  for (const m of src.matchAll(/^\s*'([^']+)':\s*'(higher_better|lower_better|neutral)'/gm)) map[m[1]] = m[2];
  return map;
}
const metricKey = (raw) => { const d = raw.indexOf('.'); return d !== -1 ? raw.slice(d + 1) : raw.replace(/_\d{8}$/, ''); };

function parseLabelOverrides() {
  const src = fs.readFileSync(path.join(ROOT, 'lib', 'indicator-labels.ts'), 'utf8');
  const out = {};
  const re = /^\s*'([^']+)':\s*\{\s*name:\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"),\s*description:\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"),\s*vintage:\s*'([^']*)',\s*source:\s*'([^']*)'/gm;
  for (const m of src.matchAll(re)) out[m[1]] = { name: (m[2] ?? m[3]).replace(/\\'/g, "'"), description: (m[4] ?? m[5]).replace(/\\'/g, "'"), vintage: m[6], source: m[7] };
  return out;
}

const dirMap = parseDirections();
const dirByMetric = {};
for (const [k, v] of Object.entries(dirMap)) { const mk = metricKey(k); if (!(mk in dirByMetric)) dirByMetric[mk] = v; }
const overrides = parseLabelOverrides();
const dirOf = (id) => dirMap[id] ?? dirByMetric[metricKey(id)] ?? null;

// ── helpers ───────────────────────────────────────────────────────────────────
const DOMAIN_CANON = {
  social_justice: 'social_justice', criminal_justice: 'criminal_justice', demographic: 'demographics', demographics: 'demographics',
  economics: 'economics', economic: 'economics', education: 'education', health: 'health', housing: 'housing',
  workforce: 'workforce', civic: 'civic', civic_engagement: 'civic', infrastructure: 'infrastructure', environmental_health: 'environmental_health',
  social_services: 'social_services', geographic: 'geographic', other: 'other', zcta: 'zcta', all: 'other',
  housing_infrastructure: 'housing',
};
const DECIMALS = { percent_change: 1, rate: 1, percent_0_100: 1, proportion: 1, usd: 0, rate_per_100k: 1, count: 0, index: 1, zscore: 2, quintile: 0, percentile: 0, ratio: 2, years: 1 };
const KIND_OF = { percent_change: 'share', rate: 'rate', percent_0_100: 'share', proportion: 'share', usd: 'amount', rate_per_100k: 'rate', count: 'count', index: 'index', zscore: 'score', quintile: 'score', percentile: 'score', ratio: 'ratio', years: 'duration' };

const ACRONYMS = { eeo1: 'EEO-1', ipeds: 'IPEDS', abs: 'ABS', nibrs: 'NIBRS', pep: 'PEP', qwi: 'QWI', lila: 'LILA', acs: 'ACS', cps: 'CPS', hmda: 'HMDA', pit: 'PIT', ne: 'Nebraska', pct: '%', rr: 'Rate Ratio', cna: 'CNA', ypll: 'YPLL', snap: 'SNAP', ssi: 'SSI', hud: 'HUD', cdc: 'CDC', brfss: 'BRFSS', coi30: 'COI 3.0', zcta: '(ZIP)', cbp: 'CBP', jj: 'Juvenile Justice', ojjdp: 'OJJDP', vera: 'Vera', neoc: 'NEOC', mv: 'Motor Vehicle', hosp: 'Hospital', mhi: 'Median Household Income', id: 'ID' };
function titleFromId(id) {
  let s = id.replace(/^[a-z][a-z0-9_]*\./, '').replace(/^nea_/, '').replace(/_\d{8}$/, '').replace(/^acs5?_\d{0,4}_?/, '');
  s = s.replace(/_(race|by_race)$/, '').replace(/^(?:race|racial)_/, '');
  return s.split(/_+/).filter(Boolean).map((w) => ACRONYMS[w] ?? w.replace(/^\w/, (c) => c.toUpperCase())).join(' ').trim();
}
function humanLabel(raw) {
  if (!raw) return null;
  let s = String(raw).trim();
  if (s.length > 110) return null; // long survey question text: keep as definition, not label
  if (/^[A-Z]{1,4}\d{2,4}$/.test(s) || /^[a-z][a-z0-9]*\.[a-z_]/.test(s) || /^nea_/.test(s) || /^[A-Z][A-Za-z]+( [A-Z][A-Za-z]+)*\.[A-Z]/.test(s)) return null;
  return s;
}

function decideUnit({ id, measure: measureFull, g }) {
  const measure = measureFull.split('__')[0]; // apply-fixes folds strata into the measure as '<base>__<field>_<value>'; unit rules key off the base name
  const reasons = [];
  const declared = (g.unitField ?? []).map(unitFieldKind).filter(Boolean)[0] ?? null;
  const suffix = measureFull.includes('__') ? measureFull.slice(measureFull.indexOf('__')) : '';
  const name = (() => { const u = inferUnitFull(measure, id); return u === 'fraction' ? 'proportion' : u; })();
  let unit = name;
  const s = g.stats ?? {};
  const idl = id.toLowerCase();
  if (declared === 'percent') unit = 'percent_0_100';
  else if (declared === 'usd') unit = 'usd';
  else if (declared === 'rate_per_100k') unit = 'rate_per_100k';
  else if (declared === 'count') unit = 'count';
  else if (declared === 'ratio') unit = 'ratio';
  else if (declared === 'years') unit = 'years';
  else if (declared === 'index') unit = 'index';
  // measure-name patterns the TS guesser misses (verified against the data): z-scores / quintiles / percentile ranks, and
  // IPUMS n-prefixed headcounts + U_ universe counts that the 'wage' id-substring rule wrongly sends to usd
  if (/data_format_percent$/i.test(suffix)) unit = 'percent_0_100';
  else if (/data_format_number$/i.test(suffix)) unit = 'count';
  else if (/z_?score/i.test(measure)) unit = 'zscore';
  else if (/quintile/i.test(measure)) unit = 'quintile';
  else if (/(pctile|percentile)_?(rank)?$/i.test(measure)) unit = 'percentile';
  else if (/^U_/.test(measure) || (/_ipums$/i.test(measure) && /^n[A-Z0-9]/.test(measure))) unit = 'count';
  // evidence checks
  if (s.n) {
    const rateLike = /(rate|pct|percent|share|prevalence|ratio_pct|proportion|_pc$)/.test(idl + ' ' + measure.toLowerCase());
    if (unit === 'percent_0_100') {
      if (s.max <= 1 && s.median > 0 && s.median <= 1 && s.n >= 5) { unit = 'proportion'; reasons.push('range_0_1_but_named_percent'); }
      else if (s.max > 100.0001) {
        if (/(per_?100k|per100k|100,?000|mortality|incarcera|arrest|jail|prison|placement|suspension|expulsion|referral|ypll|hosp|death)/.test(idl + ' ' + measure.toLowerCase())) { unit = 'rate_per_100k'; reasons.push('max>100_treated_as_rate_per_100k'); }
        else reasons.push('max>100_for_percent_UNRESOLVED');
      }
    } else if (unit === 'count') {
      const frac = g.nonIntShare ?? 0;
      if (frac >= 0.2 && s.min >= 0 && s.max <= 100.0001 && s.p99 > 1.0001) { unit = 'percent_0_100'; reasons.push('default_count_but_fractional_range_0_100'); }
      else if (frac >= 0.2 && s.min >= 0 && s.max <= 1.0001) { unit = 'proportion'; reasons.push('default_count_but_fractional_range_0_1'); }
      else if (rateLike && s.max <= 100.0001 && s.median >= 1 && s.p99 <= 100) { unit = 'percent_0_100'; reasons.push('named_rate_range_0_100_count_default_overridden'); }
      else if (rateLike && s.max <= 1.0001 && s.median > 0) { unit = 'proportion'; reasons.push('named_rate_range_0_1'); }
      else if (rateLike) reasons.push('named_rate_but_count_range');
    } else if (unit === 'proportion' && s.max > 1.0001) {
      if (s.max <= 100.0001) { unit = 'percent_0_100'; reasons.push('named_proportion_but_range_0_100'); }
      else reasons.push('proportion_exceeds_1');
    }
  }
  if (name !== unit && !reasons.length) reasons.push(`declared_${declared}_vs_name_${name}`);
  return { unit, reasons, declared, nameUnit: name };
}

function hiddenMeasure(measureFull) {
  const measure = measureFull.split('__')[0];
  return /^U_/.test(measure) || /(^|_)(denominator|universe|sample_size|n_obs|moe|margin_of_error|se)$/i.test(measure);
}

// ── build ─────────────────────────────────────────────────────────────────────
/** temp file + rename, retrying while Windows has the target locked (indexer / scanner / an open viewer make a truncating write fail with UNKNOWN) */
function writeFileRetry(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  for (let i = 0; ; i++) {
    try { fs.writeFileSync(tmp, text); fs.renameSync(tmp, file); return; }
    catch (e) { if (i >= 30 || !['EPERM', 'EBUSY', 'EACCES', 'UNKNOWN'].includes(e.code)) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500); }
  }
}
const report = loadReport();
const existing = fs.existsSync(REG_PATH) ? JSON.parse(fs.readFileSync(REG_PATH, 'utf8')) : { indicators: {} };
const out = {};

// group evidence by indicator -> measure (merge files)
const byInd = new Map();
for (const g of report.groups) {
  if (!g.wired || !g.ind) continue;
  let e = byInd.get(g.ind);
  if (!e) { e = { measures: new Map(), files: new Set(), domains: new Set(), labels: [], sources: new Set() }; byInd.set(g.ind, e); }
  e.files.add(g.file);
  const wf = report.files.find((f) => f.file === g.file);
  if (wf?.wiredDomain) e.domains.add(wf.wiredDomain);
  if (g.label) e.labels.push([g.nServed, g.label]);
  let m = e.measures.get(g.measure);
  if (!m) { m = { groups: [], n: 0 }; e.measures.set(g.measure, m); }
  m.groups.push(g); m.n += g.nServed;
}
const yearsOf = (e) => { let lo = 9999, hi = 0; for (const m of e.measures.values()) for (const g of m.groups) { if (Number.isFinite(g.yearMin)) lo = Math.min(lo, g.yearMin); if (Number.isFinite(g.yearMax)) hi = Math.max(hi, g.yearMax); } return hi ? (lo === hi ? `${lo}` : `${lo}-${hi}`) : undefined; };

for (const [id, e] of [...byInd.entries()].sort(([a], [b]) => a.localeCompare(b))) {
  const prev = existing.indicators?.[id];
  if (prev?.reviewed && prev.reviewedBy !== 'registry-overrides.json') { out[id] = prev; continue; }
  // dominant measure = most rows. Ties (an id with n_ and p_ measures of equal size) used to be broken by the order the files are listed, so
  // moving rows between files (Release 2 fold) flipped an id's headline unit. Now: keep the unit the registry already has, then the measure name.
  const topG = (info) => info.groups.slice().sort((a, b) => b.nServed - a.nServed)[0];
  const prevUnit = prev?.unit;
  const keepsPrev = ([m, info]) => (prevUnit && decideUnit({ id, measure: m, g: topG(info) }).unit === prevUnit ? 0 : 1);
  const ms = [...e.measures.entries()].sort((a, b) => b[1].n - a[1].n || keepsPrev(a) - keepsPrev(b) || a[0].localeCompare(b[0]));
  const [domMeasure, dom] = ms[0];
  const domG = topG(dom);
  const ov = overrides[id] ?? overrides[Object.keys(overrides).find((k) => metricKey(k) === metricKey(id))];
  // label evidence: most rows first; ties keep the label the registry already carries (rows moving between files must not rename an id), then text order
  const prevLong = prev?.definition;
  e.labels.sort((a, b) => b[0] - a[0] || ((a[1] === prevLong ? 0 : 1) - (b[1] === prevLong ? 0 : 1)) || String(a[1]).localeCompare(String(b[1])));
  const lbl = ov?.name ?? humanLabel(e.labels[0]?.[1]) ?? titleFromId(id);
  const labelAuto = !ov && !humanLabel(e.labels[0]?.[1]);
  const long = e.labels[0]?.[1];
  const { unit, reasons } = decideUnit({ id, measure: domMeasure, g: domG });
  const dir = dirOf(id);
  const review = [...reasons];
  if (!dir) review.push('direction_unmapped_defaults_neutral');
  if (labelAuto) review.push('label_auto_from_id');
  const domainRaw = [...e.domains].find((d) => d && DOMAIN_CANON[d] && d !== 'all' && d !== 'zcta') ?? [...e.domains][0] ?? 'other';
  const entry = {
    label: lbl,
    domain: DOMAIN_CANON[domainRaw] ?? domainRaw,
    unit,
    decimals: DECIMALS[unit],
    kind: KIND_OF[unit],
    direction: dir ?? 'neutral',
    comparableAcrossRaces: UNITS[unit].comparable,
    definition: ov?.description ?? (long && long !== lbl ? long : lbl),
    source: ov?.source ?? (domG ? undefined : undefined),
    vintage: ov?.vintage ?? yearsOf(e),
    files: [...e.files].sort(),
    // 'source_total': a real all-race (statewide/total) row ships in the data; 'none': it does not, so the display must NOT invent one by
    // averaging group rates (an unweighted mean of per-race rates is not a population rate) -- show gaps vs the reference group only
    baseline: [...e.measures.values()].some((m) => m.groups.some((g) => (g.races?.all ?? 0) > 0)) ? 'source_total' : 'none',
  };
  if (!entry.source) delete entry.source;
  // per-measure overrides where they differ from the base
  const mo = {};
  for (const [m, info] of ms) {
    if (m === domMeasure && ms.length === 1) continue;
    const g = info.groups.sort((a, b) => b.nServed - a.nServed)[0];
    const u = decideUnit({ id, measure: m, g });
    const o = {};
    if (u.unit !== unit) { o.unit = u.unit; o.decimals = DECIMALS[u.unit]; o.kind = KIND_OF[u.unit]; o.comparableAcrossRaces = UNITS[u.unit].comparable; }
    if (hiddenMeasure(m)) { o.hidden = true; o.comparableAcrossRaces = false; }
    if (g.label && g.label !== long && humanLabel(g.label) && g.label !== lbl) o.label = humanLabel(g.label);
    u.reasons.forEach((r) => review.push(`${m}:${r}`));
    if (Object.keys(o).length) mo[m] = o;
  }
  // measures that would print under one identical reader label (same base label, no per-measure label): each gets its own label derived from its
  // OWN key, so tables, block titles and the Grant Builder / CNA can tell them apart (stat-coverage-harness: 21 ids / ~150 measures collided and the
  // Grant Builder dropped those indicators). The text is the source's own key, humanized (never a guessed codebook meaning); flagged for owner review.
  {
    const keyText = (k) => String(k).split('__').filter((s, i) => !(i > 0 && /^data_format_(percent|number)$/.test(s))).map((s) => s.replace(/^[a-z]+_ipums_*/i, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean).join(', ');
    const eff = new Map();
    for (const [m] of ms) { if (mo[m]?.hidden) continue; const l = mo[m]?.label ?? lbl; if (!eff.has(l)) eff.set(l, []); eff.get(l).push(m); }
    for (let [l, keys] of eff) {
      keys = keys.filter((m) => m !== ''); // a blank measure is a duplicate row family, never labelled
      if (keys.length < 2) continue;
      const marker = (m) => (/data_format_percent|^p[A-Z_]|^p_/.test(m) ? ' (percent)' : /data_format_number|^n[A-Z_]|^n_/.test(m) ? ' (count)' : '');
      for (const m of keys) { const t = keyText(m) || m; mo[m] = { ...(mo[m] ?? {}), label: `${l}: ${t}${marker(m)}` }; review.push(`${m}:measure_label_from_key`); }
    }
  }
  if (Object.keys(mo).length) entry.measures = mo;
  if (review.length) entry.review = [...new Set(review)];
  if (prev?.reviewed === false) entry.reviewed = false;
  out[id] = entry;
}

// ── apply hand-reviewed overrides (win over derivation; mark reviewed) ──────────
const OV_PATH = path.join(__dirname, 'registry-overrides.json');
if (fs.existsSync(OV_PATH)) {
  const ov = JSON.parse(fs.readFileSync(OV_PATH, 'utf8')).indicators;
  for (const [id, o] of Object.entries(ov)) {
    const base = out[id];
    if (!base) continue; // ids supplied by provider manifests are handled by the final direction pass
    if (base.reviewed === true && base.reviewedBy !== 'registry-overrides.json') continue; // hand-edited registry entry wins
    const { why, measures, ...fields } = o;
    Object.assign(base, fields);
    if (fields.supersededBy === null) delete base.supersededBy; // an override of null LIFTS a supersession (the pair review found it lossy or cyclic)
    if (fields.unit) {
      base.decimals = fields.decimals ?? DECIMALS[fields.unit];
      base.kind = fields.kind ?? KIND_OF[fields.unit];
      base.comparableAcrossRaces = fields.comparableAcrossRaces ?? UNITS[fields.unit].comparable;
      // a base-level unit decision applies to every measure unless that measure is overridden below
      if (base.measures) for (const m of Object.keys(base.measures)) { if (!measures?.[m]) delete base.measures[m].unit; }
    }
    if (measures) {
      base.measures = base.measures ?? {};
      for (const [m, mo] of Object.entries(measures)) {
        const u = mo.unit;
        base.measures[m] = { ...(base.measures[m] ?? {}), ...mo, ...(u ? { decimals: mo.decimals ?? DECIMALS[u], kind: mo.kind ?? KIND_OF[u], comparableAcrossRaces: mo.comparableAcrossRaces ?? UNITS[u].comparable } : {}) };
      }
    }
    for (const [m, mo] of Object.entries(base.measures ?? {})) if (!Object.keys(mo).length) delete base.measures[m];
    if (base.measures && !Object.keys(base.measures).length) delete base.measures;
    base.review = (base.review ?? []).filter((r) => /direction_unmapped|label_auto/.test(r));
    if (!base.review.length) delete base.review;
    base.reviewed = true;
    base.reviewedBy = 'registry-overrides.json';
    base.reviewNote = why;
  }
}


// ── reader names for measures that only had a label built from their source key (fix-p12-labels) ───────────
// measure-label-sources.json lists, per (indicator, measure), the name the SOURCE's own documentation gives it (label column of the source table, or a project
// report that reads the source) with the evidence; this pass writes the label, an optional per-measure direction (a measure can read the opposite way round from
// its indicator: unemployment inside "Employment rate") and the provenance string, and drops the stale "label built from the key" review tag.
// A measure that cannot be named is NOT listed: it keeps its key-derived label and the display numbers it. Remove the file and re-run to undo.
{
  const MLS_PATH = path.join(__dirname, 'measure-label-sources.json');
  if (fs.existsSync(MLS_PATH)) {
    const mls = JSON.parse(fs.readFileSync(MLS_PATH, 'utf8'));
    for (const en of mls.entries ?? []) {
      const e = out[en.indicator_id];
      const mo = e?.measures?.[en.measure];
      if (!mo) { console.warn(`measure-label-sources: ${en.indicator_id} / ${en.measure} is not a registry measure; skipped`); continue; }
      mo.label = en.label;
      if (en.direction) mo.direction = en.direction;
      const ev = en.evidence ?? {};
      mo.labelSource = ev.table ? `${ev.table}.${ev.variable} = ${ev.code} (${ev.source_label})` : `${ev.ref}`;
      if (e.review) { e.review = e.review.filter((r) => r !== `${en.measure}:measure_label_from_key`); if (!e.review.length) delete e.review; }
    }
  }
}

// ── semantic rules applied after derivation (composition shares, ratios, direction) ─────────────────────────
// Composition = a group's SHARE OF A TOTAL across groups (race share of arrests, of employees, of population): it tracks population
// size, not outcome, so a ratio of two groups' shares is meaningless -> comparableAcrossRaces false. Ratios (representation/disparity
// ratio) are already a comparison: unit 'ratio', never compared again.
const COMPOSITION_RE = /(race_share|share_race|racial_composition|population_share|eeo1_share|ipeds_\w*share|firms?_share|enrollee_race_share|lila_black_share|booking_race_share|placement_race_share|arrestees_share|offenders_share|victims_share|arrests_share|arrest_share|probation_share|^qwi_employment_share|employment_share_by_race|childcare_black_share|^DEM001$|racial_composition|occupational_employment_share|pct_seats)/i;
const RATIO_RE = /(_rr_|representation_ratio|disparity_ratio|rate_ratio|_ratio_black|representation_ratio)/i;
const LOWER = /(poverty|unemploy|uninsured|arrest_given|search_rate|incarcer|jail|prison|mortality|death|suicide|homicide|burden|eviction|suspension|expulsion|referral|retention|homeless|disconnected|overcrowd|no_personal|no_physical|cost_barrier|fair_poor|smoking|obesity|diabetes|asthma|cancer|heart_disease|stroke|denial|working_poor|gini|low_birth|ypll|preventable|lead_exposure|pollution|flood_risk|heat_island|food_insecur|without_|no_internet|no_vehicle|juvenile_placement|revocation|recidiv)/i;
const HIGHER = /(income|earnings|graduation|bachelor|graduate_degree|associates|college_continuation|proficien|enrollment(?!_rate_3)|homeownership|broadband|internet_access|life_expectancy|sat_act|tree_canopy|voter|turnout|registration|volunteer|labor_force_participation|employment_population|employment_rate|home_value|insured_rate|health_insurance_coverage|business_owner|wage(?!_gap)|net_worth|savings|preschool_enrollment|enrolled_rate)/i;
function inferDirection(id, label) {
  const t = `${id} ${label ?? ''}`.toLowerCase();
  const lo = LOWER.test(t), hi = HIGHER.test(t);
  if (lo && !hi) return 'lower_better';
  if (hi && !lo) return 'higher_better';
  return null;
}
for (const [id, e] of Object.entries(out)) {
  if (e.reviewedBy && e.reviewedBy !== 'registry-overrides.json') continue; // provider/hand entries keep their own values
  const idl = id;
  if (RATIO_RE.test(idl)) { e.unit = 'ratio'; e.decimals = 2; e.kind = 'ratio'; e.comparableAcrossRaces = false; e.note = 'already a ratio of two groups: never compared again'; delete e.measures; }
  else if (COMPOSITION_RE.test(idl)) { e.comparableAcrossRaces = false; e.composition = true; e.note = 'composition: a group\'s share of a total, tracks population size, not an outcome'; if (e.measures) for (const m of Object.values(e.measures)) if (m.comparableAcrossRaces) m.comparableAcrossRaces = false; }
  if ((e.review ?? []).includes('direction_unmapped_defaults_neutral') && e.comparableAcrossRaces) {
    const d = inferDirection(idl, e.label);
    if (d) { e.direction = d; e.review = e.review.filter((r) => r !== 'direction_unmapped_defaults_neutral'); e.review.push('direction_inferred_from_name'); }
  }
  if (e.review && !e.review.length) delete e.review;
}

// ── metadata supplied by the data-pull sessions for files not wired yet (verified at pull time) ──────────────
// Provider files: scripts/data-pull/manifests/*_registry.json ({indicators:{id:{...}}}) and *_indicator_metadata.json ({id:{...}}).
// Normalised to the registry shape; the provider's label/definition/direction/source/unit win, domain is read from the rows.
const MANIFEST_DIR = path.join(ROOT, 'scripts', 'data-pull', 'manifests');
const UNIT_ALIAS = { 'percent (0-100)': 'percent_0_100', percent: 'percent_0_100', 'per 100k': 'rate_per_100k', per_100k: 'rate_per_100k', dollars: 'usd', persons_per_household: 'ratio', usd_thousands: 'usd' };
const DIR_ALIAS = { higher_is_better: 'higher_better', lower_is_better: 'lower_better' };
// An id defined by SEVERAL provider manifests keeps the definition of the OLDEST manifest (the established, already-served series) unless
// registry-overrides.json providerPrecedence names the manifest that wins ({ id: 'file_indicator_metadata.json' }): a later topic session must not
// silently re-define a verified series (comparableAcrossRaces, vintage, race basis ...).
// registry-overrides.json indicators[id].signed:true also declares a PROVIDER id signed (a provider manifest that forgot to; each entry carries its why)
const OVERRIDE_SIGNED = (() => { try { const o = JSON.parse(fs.readFileSync(path.join(__dirname, 'registry-overrides.json'), 'utf8')).indicators ?? {}; return new Set(Object.entries(o).filter(([, v]) => v?.signed === true).map(([k]) => k)); } catch { return new Set(); } })();
const PROVIDER_PRECEDENCE = (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'registry-overrides.json'), 'utf8')).providerPrecedence?.ids ?? {}; } catch { return {}; } })();
const PROVIDER_DUPLICATES = [];
// precision_basis (main's decision 2026-12-24): moe | se | counts | exact_count | modeled | source_publishes_none; topic sessions' own words are mapped, anything else is kept as written and the gate warns
const PRECISION_BASIS_MAP = { published_moe: 'moe', complete_count_no_sampling_error: 'exact_count', counts_carried: 'counts', source_publishes_no_precision: 'source_publishes_none' };
const MANIFEST_PB = new Set(); // ids whose provider manifest states precision_basis (the only values kept besides the evidence file)
function loadProviders() {
  const res = {}; const mtOf = {};
  if (!fs.existsSync(MANIFEST_DIR)) return res;
  for (const f of fs.readdirSync(MANIFEST_DIR)) {
    if (!/(_registry|_indicator_metadata)\.json$/.test(f) && f !== 'health_social_infra.json') continue;
    let j; try { j = JSON.parse(fs.readFileSync(path.join(MANIFEST_DIR, f), 'utf8')); } catch { continue; }
    const mt = fs.statSync(path.join(MANIFEST_DIR, f)).mtimeMs;
    const tbl = j.indicators && typeof j.indicators === 'object' ? j.indicators : j;
    for (const [id, m] of Object.entries(tbl)) {
      if (!m || typeof m !== 'object') continue;
      const unit0 = m.unit ?? 'count';
      const unit = UNIT_ALIAS[unit0] ?? unit0;
      if (!UNITS[unit]) { console.warn(`provider ${f}: ${id} has unknown unit ${unit0}, skipped`); continue; }
      const e = {
        label: m.label ?? m.indicator, domain: m.domain, unit, decimals: m.decimals ?? DECIMALS[unit], kind: m.kind ?? KIND_OF[unit],
        direction: DIR_ALIAS[m.direction] ?? m.direction ?? (UNITS[unit].comparable ? inferDirection(id, m.label ?? m.indicator) : null) ?? 'neutral', comparableAcrossRaces: m.comparableAcrossRaces ?? UNITS[unit].comparable,
        definition: m.definition, source: m.source ?? (m.source_tables ? 'U.S. Census Bureau ACS 5-year, tables ' + m.source_tables.join(', ') : undefined), vintage: m.vintage ?? (m.years ? `${m.years[0]}-${m.years[m.years.length - 1]}` : undefined), files: m.files, race_basis: m.race_basis, source_table: m.source_table, signed: m.signed,
        provider: f,
        ...(m.precision_basis ? (MANIFEST_PB.add(id), { precision_basis: PRECISION_BASIS_MAP[m.precision_basis] ?? m.precision_basis }) : {}),
        ...(m.pooled === true && /rural_pool/.test(id) ? { pooled_area: true } : {}), // a POOLED AREA id (rural_pool_*): excluded from rankings, REI, ratios (stat-disparity keys on this; `pooled` alone also marks series pooled over TIME)
        ...(m.pooled === true ? { pooled: true } : {}), // pooled rural/urban areas (region level): excluded from rankings, REI and cross-geography ratios
        ...(m.signed === true || OVERRIDE_SIGNED.has(id) ? { signed: true } : {}), // a provider that declares negative values legitimate (CMS net of rebates)
        // a provider that explicitly declares direction 'neutral' says the id describes the population (housing stock, age, commute mode,
        // occupation mix ...), not an outcome: it has no 'worse' end, so it is never ranked as a gap
        ...(m.direction === 'neutral' && ['percent_0_100', 'proportion', 'rate', 'rate_per_100k', 'usd', 'years'].includes(unit) ? { measureType: 'descriptive' } : {}),
      };
      if (unit0 === 'usd_thousands') e.note = 'provider unit usd_thousands: values are in thousands of dollars -> must be rescaled to dollars before wiring';
      for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
      if (res[id]) { const pref = PROVIDER_PRECEDENCE[id]; const keepPrior = pref ? pref === res[id].provider : mtOf[id] <= mt; PROVIDER_DUPLICATES.push(`${id}: ${res[id].provider} vs ${f} -> ${keepPrior ? res[id].provider : f}`); if (keepPrior) continue; }
      mtOf[id] = mt; res[id] = e;
    }
  }
  return res;
}
const providers = loadProviders();
if (PROVIDER_DUPLICATES.length) console.log(`${PROVIDER_DUPLICATES.length} ids defined in several provider manifests (oldest wins unless providerPrecedence):\n  ` + PROVIDER_DUPLICATES.join('\n  '));
// domain per id from the rows of the (unwired) data files that carry it; cached by file mtime
function idDomains(ids) {
  const cachePath = path.join(__dirname, 'reports', 'ext-id-domains.json');
  const cache = fs.existsSync(cachePath) ? JSON.parse(fs.readFileSync(cachePath, 'utf8')) : { files: {}, ids: {} };
  const want = new Set(ids.filter((i) => !cache.ids[i]));
  for (const f of fs.readdirSync(DATA_DIR)) {
    if (!/^geo_indicators_.*\.json$/.test(f)) continue;
    let st; try { st = fs.statSync(path.join(DATA_DIR, f)); } catch { continue; } // a producer may rename/replace a file mid-scan
    if (cache.files[f] === st.mtimeMs) continue;
    let rows; try { rows = JSON.parse(fs.readFileSync(path.join(DATA_DIR, f), 'utf8').replace(/^\uFEFF/, '')); } catch { continue; }
    if (!Array.isArray(rows)) continue;
    const seen = new Set();
    for (const r of rows) { const id = r.indicator_id; if (id && !seen.has(id)) { seen.add(id); if (r.domain && !cache.ids[id]) cache.ids[id] = r.domain; } }
    cache.files[f] = st.mtimeMs;
  }
  fs.mkdirSync(path.dirname(cachePath), { recursive: true });
  fs.writeFileSync(cachePath, JSON.stringify(cache));
  return cache.ids;
}
const KEEP_VISIBLE_PROVIDER = new Set((() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'registry-overrides.json'), 'utf8')).keepVisibleProviderIds?.ids ?? []; } catch { return []; } })());
if (Object.keys(providers).length) {
  const doms = idDomains(Object.keys(providers));
  for (const [id, p] of Object.entries(providers)) {
    const prev = out[id];
    const dom = DOMAIN_CANON[p.domain ?? doms[id] ?? ''] ?? p.domain ?? doms[id] ?? 'other';
    const entry = { ...(prev ?? {}), ...p, domain: dom };
    if (!p.measureType) delete entry.measureType; // recomputed below: a provider that no longer says neutral clears an earlier 'descriptive'
    if (!entry.label) entry.label = prev?.label ?? titleFromId(id);
    if (!entry.definition) entry.definition = entry.label;
    entry.reviewed = true; entry.reviewedBy = 'data-pull provider manifest'; entry.reviewNote = `metadata supplied and verified by the data-pull session (${p.provider})`;
    if (COMPOSITION_RE.test(id)) { entry.comparableAcrossRaces = false; entry.composition = true; entry.note = 'composition: a group\'s share of a total, tracks population size, not an outcome'; }
    delete entry.provider; if (!prev) entry.files = entry.files ?? [];
    // a provider id with no served rows yet (not in the profile of wired files) is STAGED: kept in the registry so the intake gate can judge its files, but hidden from every count and list (home totals, Downloads, Compare, search) until the batch is integrated and the profile sees its rows
    if (!prev && !KEEP_VISIBLE_PROVIDER.has(id)) { entry.hidden = true; entry.staged = true; entry.stagedNote = 'staged by a topic session; not integrated: no rows are served yet'; } else { delete entry.staged; delete entry.stagedNote; if (!p.hidden) delete entry.hidden; } // integrated (rows served now): a staged id becomes visible
    delete entry.review;
    out[id] = entry;
  }
}

// ── measureType + gap eligibility (every id): what KIND of number this is, and whether a ratio between race groups is meaningful ──
// rate/share/proportion/median/mean/per_capita are comparable; total (dollar totals, payroll, receipts), count, index, ratio, composition, gap are never ranked.
const USD_TOTAL_RE = /(payroll|receipts|sales|gross_domestic|gdp|total_(income|wages|earnings)|aggregate|revenue(?!_per))/i;
const USD_TYPICAL_RE = /(median|per_?capita|average|avg|mean|earnings|wage|income|rent|home_?value|per_?firm|_p\d{2}\b)/i;
function measureTypeOf(id, e) {
  if (e.measureType) return e.measureType;
  if (e.composition) return 'composition';
  switch (e.unit) {
    case 'ratio': return 'ratio';
    case 'index': case 'zscore': case 'quintile': case 'percentile': return 'index';
    case 'count': return 'count';
    case 'percent_change': return 'gap';
    case 'years': return 'mean';
    case 'usd': {
      const t = `${id} ${e.label ?? ''}`;
      if (/gap/i.test(id) && /gdp|equity_gap/i.test(id)) return 'gap';
      if (USD_TOTAL_RE.test(t) && !/per_?firm|per_?capita|median|average|avg|mean/i.test(t)) return 'total';
      return USD_TYPICAL_RE.test(t) ? (/median/i.test(t) ? 'median' : /per_?capita|per_?firm/i.test(t) ? 'per_capita' : 'mean') : 'total';
    }
    case 'rate_per_100k': case 'rate': return 'rate';
    default: return e.kind === 'share' ? 'share' : 'rate';
  }
}
const NOT_RANKED = new Set(['total', 'count', 'index', 'ratio', 'composition', 'gap', 'descriptive']);
for (const [id, e] of Object.entries(out)) {
  e.measureType = measureTypeOf(id, e);
  if (NOT_RANKED.has(e.measureType)) {
    e.comparableAcrossRaces = false;
    if (e.measureType === 'total' && !/total/.test(e.note ?? '')) e.note = ((e.note ?? '') + ' dollar/firm total: tracks group size, never ranked').trim();
  }
  for (const [m, o] of Object.entries(e.measures ?? {})) {
    if (o.unit === 'count' || o.unit === 'ratio' || o.unit === 'index') { o.comparableAcrossRaces = false; o.measureType = o.unit === 'count' ? 'count' : o.unit; }
  }
}

// hand-reviewed directions win over provider/inferred values (applied last)
if (fs.existsSync(OV_PATH)) {
  const ov2 = JSON.parse(fs.readFileSync(OV_PATH, 'utf8')).indicators;
  // provider-manifest ids are skipped by the main override pass (they do not exist yet at that point): their hand decisions land here
  for (const [id, o] of Object.entries(ov2)) if (out[id]) for (const k of ['definition', 'supersededBy', 'source', 'label', 'vintage', 'files']) if (o[k] === null && k === 'supersededBy') { delete out[id][k]; } else if (o[k] !== undefined && out[id][k] !== o[k]) { out[id][k] = o[k]; if (k === 'label' || k === 'source') out[id][k + 'Override'] = true; }
  for (const [id, o] of Object.entries(ov2)) if (o.direction && out[id]) { out[id].direction = o.direction; if (out[id].measureType === 'descriptive' && o.direction !== 'neutral' && !o.measureType) { out[id].measureType = out[id].unit === 'rate' || out[id].unit === 'rate_per_100k' ? 'rate' : 'share'; out[id].comparableAcrossRaces = true; } /* a hand-set direction means it IS an outcome */ if (out[id].review) out[id].review = out[id].review.filter((r) => !/direction_/.test(r)); }
}

// ── precision_basis for legacy/shard series: scripts/audits/reliability/precision-basis.generated.json (id -> moe|se|counts|exact_count|modeled|source_publishes_none; EVIDENCE-backed by topic-reliability, replaces the retracted scripts/data-quality/precision-basis.json); a provider manifest value wins ──
{
  let pb = {}; try { pb = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'audits', 'reliability', 'precision-basis.generated.json'), 'utf8')); } catch { /* optional */ }
  // retraction: a value that is neither stated by a provider manifest nor backed by the evidence file does not survive a rebuild (earlier heuristic files / builds)
  let dropped = 0; for (const [id, e] of Object.entries(out)) { if (e.precision_basis && !MANIFEST_PB.has(id) && pb[id] === undefined) { delete e.precision_basis; dropped++; } }
  let n = 0; for (const [id, v] of Object.entries(pb)) { if (out[id] && !MANIFEST_PB.has(id)) { if (out[id].precision_basis !== v) n++; out[id].precision_basis = v; } else if (out[id] && !out[id].precision_basis) { out[id].precision_basis = v; n++; } }
  console.log(`precision_basis: ${dropped} unsupported values retracted`);
  console.log(`precision_basis: ${n} ids set from precision-basis.generated.json`);
}
// ── R-2 (p2-integrate): precision_basis decisions and the FBI lower-bound caveat from registry-overrides.json (precisionBasis.ids / definitionAppend.ids); applied after the generated file, a provider manifest value still wins ──
{
  let o = {}; try { o = JSON.parse(fs.readFileSync(path.join(__dirname, 'registry-overrides.json'), 'utf8')); } catch { /* optional */ }
  let nb = 0, nm = 0; for (const [id, v] of Object.entries(o.precisionBasis?.ids ?? {})) if (out[id] && out[id].precision_basis !== v) { out[id].precision_basis = v; nb++; if (MANIFEST_PB.has(id)) nm++; } /* a hand decision in registry-overrides.json wins over the generated file AND over a provider manifest (the 15 ACS controlled-count ids of demographics_indicator_metadata.json state moe: the Census fixes state and county totals to its population estimates, so no margin exists; evidence in fix-reports/p2-pulls.md section 7) */
  let nd = 0; for (const [id, s] of Object.entries(o.definitionAppend?.ids ?? {})) if (out[id] && typeof out[id].definition === 'string' && !out[id].definition.includes(s)) { out[id].definition = `${out[id].definition.replace(/\s+$/, '')}${/[.!?]$/.test(out[id].definition.trim()) ? '' : '.'} ${s}`; nd++; }
  console.log(`precision_basis: ${nb} ids set from registry-overrides.json precisionBasis (${nm} of them over a provider manifest value); ${nd} definitions extended (definitionAppend)`);
}
// ── files: shard-served producer files are not in ALL_DATA_FILES, so analysis leaves `files` empty for their ids; fill it from the provider manifests ──
{
  const mf = manifestFiles();
  for (const [id, e] of Object.entries(out)) if (!(e.files?.length) && mf.has(id)) e.files = [...mf.get(id)].sort();
}

// ── file families: an id family extended by additive files (CRDC years) lists only its first file in the producer manifest ──
{
  const fg = JSON.parse(fs.readFileSync(OV_PATH, 'utf8')).filesGlob ?? {};
  const onDisk = fs.readdirSync(DATA_DIR);
  for (const [prefix, glob] of Object.entries(fg)) {
    if (prefix === '_doc') continue;
    const re = new RegExp('^' + String(glob).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
    const match = onDisk.filter((f) => re.test(f));
    for (const [id, e] of Object.entries(out)) if (id.startsWith(prefix)) e.files = [...new Set([...(e.files ?? []), ...match])].sort();
  }
}

// ── canonical domain: one list (domain-rules.mjs); `justice` -> criminal_justice; other/zcta/geographic resolved by id/label rules ──
{
  const ovDom = JSON.parse(fs.readFileSync(OV_PATH, 'utf8')).indicators;
  for (const [id, e] of Object.entries(out)) e.domain = canonDomain(id, e, ovDom[id]?.domain);
}

// ── source backfill: a registry `source` is required (SOURCE_MISSING); derived from id / files / row-level source tokens by source-rules.mjs, never guessed ──
{
  const rsPath = path.join(__dirname, '.row-sources.json');
  const rowSrc = fs.existsSync(rsPath) ? JSON.parse(fs.readFileSync(rsPath, 'utf8')) : {};
  for (const [id, e] of Object.entries(out)) {
    if (e.source && !/^other$/i.test(String(e.source).trim())) continue;
    const d = deriveSource(id, Object.keys(rowSrc[id]?.sources ?? {}), e.files ?? []);
    if (d) { e.source = d; e.sourceDerived = true; }
  }
}

// ── race_basis: a CODE (race-basis.mjs) + the provider's wording kept as race_basis_note; evidence = rule id ──
{
  let famRaces = {};
  try { const snap = JSON.parse(fs.readFileSync(path.join(__dirname, 'reports', 'coverage-matrix.json'), 'utf8')); for (const f of snap.families) for (const i of f.ids ?? []) famRaces[i] = f.races ?? null; } catch { /* no snapshot yet */ }
  // races actually served per id (profile of the wired files): only 'all' => no race dimension
  try { const prof = JSON.parse(fs.readFileSync(path.join(__dirname, 'reports', 'profile.json'), 'utf8')); const rs = {}; for (const g of prof.groups ?? []) { if (!g.wired) continue; const o = (rs[g.ind] ??= new Set()); for (const r of Object.keys(g.races ?? {})) o.add(r); } for (const [i, set] of Object.entries(rs)) if (!famRaces[i]) famRaces[i] = [...set]; } catch { /* no profile */ }
  const raceOv = fs.existsSync(path.join(__dirname, 'race-basis-overrides.json')) ? JSON.parse(fs.readFileSync(path.join(__dirname, 'race-basis-overrides.json'), 'utf8')).ids ?? {} : {};
  for (const [id, e] of Object.entries(out)) {
    if (typeof e.race_basis === 'string' && !/^(acs_iteration|nonhispanic_all|alone_any_origin|mixed|not_applicable|unverified)$/.test(e.race_basis)) { e.race_basis_note = e.race_basis_note ?? e.race_basis; }
    const c = raceOv[id] ? { code: raceOv[id].code, rule: 'override', evidence: raceOv[id].why } : classifyRaceBasis(id, e, famRaces[id] ?? null, !!tableOf(id, e));
    e.race_basis = c.code; e.race_basis_rule = c.rule; if (raceOv[id]?.verified) e.race_basis_verified = true; else delete e.race_basis_verified; if (c.rule !== 'R00' && !e.race_basis_note) e.race_basis_note = c.evidence;
  }
}

// ── reader-facing labels + unit text: the ONE normaliser (labels.mjs) runs on every entry, last, so nothing upstream can reintroduce a raw/Title Case label ──
for (const [id, e] of Object.entries(out)) {
  const c = cleanLabel(e.label, id);
  if (c.label && c.label !== e.label) { if (!e.labelRaw) e.labelRaw = e.label; e.label = c.label; }
  if (e.definition && (e.definition === e.labelRaw || cleanLabel(e.definition, '').label === e.label)) e.definition = e.label;
  e.unitLabel = unitLabel(e);
  if (e.review) { e.review = e.review.filter((r) => r !== 'label_auto_from_id' || c.raw); if (!e.review.length) delete e.review; }
}

// lib/indicator-directions.ts falls back to this generated map for every registered id without a hand-written direction,
// so no hand-maintained list can drift from the registry (only directional ids are emitted; neutral stays the default)
{
  const dir = Object.entries(out).filter(([, e]) => e.direction === 'higher_better' || e.direction === 'lower_better').sort(([a], [b]) => a.localeCompare(b));
  const body = dir.map(([id, e]) => `  ${JSON.stringify(id)}: '${e.direction}',`).join('\n');
  writeFileRetry(path.join(ROOT, 'lib', 'indicator-directions.generated.ts'), `/* GENERATED by scripts/data-quality/build-registry.mjs from public/data/indicator_registry.json -- do not edit */\nexport const GENERATED_DIRECTIONS: Record<string, 'higher_better' | 'lower_better'> = {\n${body}\n};\n`);
}

// ── final label-collision pass over EVERY id, including provider-manifest entries the derivation loop never rewrites: measures that would print
// under one identical reader label get their own label from their own key (same rule as the derivation loop above) ──
{
  const keyText = (k) => String(k).split('__').filter((s, i) => !(i > 0 && /^data_format_(percent|number)$/.test(s))).map((s) => s.replace(/^[a-z]+_ipums_*/i, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean).join(', ');
  const marker = (m) => (/data_format_percent|^p[A-Z_]|^p_/.test(m) ? ' (percent)' : /data_format_number|^n[A-Z_]|^n_/.test(m) ? ' (count)' : '');
  for (const [id, e] of Object.entries(out)) {
    const info = byInd.get(id); if (!info || e.hidden || e.supersededBy) continue;
    // a measure label built on a placeholder base label ("Undefined: December": the 21 rural_fcc_* row files carry their text in `label`, not `indicator`, so the first pass saw none) names nothing:
    // drop it so the pass below rebuilds it on the entry's final label
    if (e.measures) for (const [m, mo] of Object.entries(e.measures)) if (typeof mo?.label === 'string' && /^undefined\b/i.test(mo.label)) { delete mo.label; if (!Object.keys(mo).length) delete e.measures[m]; }
    let keys = [...info.measures.keys()].filter((m) => !e.measures?.[m]?.hidden);
    if (keys.length < 2) continue;
    const eff = new Map();
    for (const m of keys) { const l = e.measures?.[m]?.label ?? e.label; if (!eff.has(l)) eff.set(l, []); eff.get(l).push(m); }
    for (let [l, ms2] of eff) {
      ms2 = ms2.filter((m) => m !== ''); // a blank measure beside named ones is a duplicate row family (F270/F272 suppress it), never labelled
      if (ms2.length < 2) continue;
      e.measures = e.measures ?? {};
      for (const m of ms2) { if (!m) continue; e.measures[m] = { ...(e.measures[m] ?? {}), label: `${l}: ${keyText(m) || m}${marker(m)}` }; }
    }
  }
}

const doc = {
  schemaVersion: 1,
  generatedBy: 'scripts/data-quality/build-registry.mjs',
  note: 'Authoritative indicator metadata. Entries with "reviewed": true are hand-maintained and never regenerated; others are derived and carry a "review" list when a human decision is still open.',
  indicators: out,
};
writeFileRetry(REG_PATH, JSON.stringify(doc, null, 1) + '\n');
// compact label/format map for pages that do not need the full registry (downloads, SEO, sitemap, exports): { id: { l: label, u: unitLabel, x: unit, d: decimals, m: measureType, c: comparable } }
{
  const labels = {};
  for (const [id, e] of Object.entries(out)) labels[id] = { l: e.label, u: e.unitLabel, x: e.unit, d: e.decimals, m: e.measureType, c: e.comparableAcrossRaces === true, b: e.race_basis, ...(e.per ? { p: e.per } : {}), ...(e.hidden ? { h: true } : {}) };
  writeFileRetry(path.join(path.dirname(REG_PATH), 'indicator_labels.json'), JSON.stringify({ schemaVersion: 1, generatedBy: 'scripts/data-quality/build-registry.mjs', note: 'Reader-facing label + unit text + decimals per indicator id. Single source with indicator_registry.json (label/unitLabel/unit/decimals are copied from it). Do not edit.', labels }) + '\n');
}
const n = Object.keys(out).length;
const reviewN = Object.values(out).filter((x) => x.review?.length).length;
const unitCounts = {};
for (const x of Object.values(out)) unitCounts[x.unit] = (unitCounts[x.unit] ?? 0) + 1;
console.log(`indicator_registry.json: ${n} indicators, ${reviewN} with open review items`, unitCounts);
