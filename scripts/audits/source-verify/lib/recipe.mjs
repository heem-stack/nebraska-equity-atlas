// source-verify / lib / recipe.mjs  (pure: no I/O, no network)
// The breadcrumb contract applied to the SOURCE MANIFEST: every served series is in exactly one state,
//   recipe   the manifest holds a machine-readable origin spec (origin.backend set: 'acs', 'censusds', or a backend added later) from which a recipe record is derived;
//   exempt   the series cannot be re-derived from an open API response and says why (no_api, bulk_file_only, modeled_derived, source_not_published);
//   gap      neither: a KNOWN GAP when it is in recipe-baseline.json, a gate failure when it is not.
// The ratchet (checkRecipeRatchet) fails on any new gap and on a growing gap count; the gap list may only shrink. `data:validate` is not touched.
import { CONTRACT_VERSION, EXEMPTION_REASONS, VERIFIER_REASON_TO_EXEMPTION, defineRecipe, validateRecipe, recipeId } from '../../../data-pull/_shared/recipe-core.mjs';

export { CONTRACT_VERSION, EXEMPTION_REASONS, VERIFIER_REASON_TO_EXEMPTION, validateRecipe, recipeId };

const uniq = (a) => [...new Set(a)];
const strip = (items) => (items || []).map((x) => (typeof x === 'number' ? x : x.rx ?? x));

function transformId(specs) {
  const kinds = new Set(specs.map((s) => s.kind));
  if (kinds.has('rate')) return 'share_pct';
  if (kinds.has('ratio')) return 'ratio';
  if (kinds.has('count')) return specs.some((s) => (s.vars || []).length > 1) ? 'sum_of_lines' : 'published_value';
  return 'published_value';
}

/** recipe record for an ACS manifest entry (origin.backend 'acs'): generated from the generator's own declaration, nothing typed by hand */
function acsRecipe(e) {
  const o = e.origin, specs = o.specs || [];
  const surveys = uniq(specs.map((s) => s.survey || 'acs5'));
  return {
    series_id: e.id,
    source: { system: o.system, api: o.api, dataset: surveys.map((s) => 'acs/' + s).join('|') },
    request: { template: 'https://api.census.gov/data/{vintage}/acs/{survey}?get=NAME,group({table}{race_letter})&for={geography}&in=state:31', credential_param: 'key' },
    vintage: { rule: o.vintage_rule },
    geography: { levels: o.geo_levels },
    selection: {
      tables: o.tables,
      specs: specs.map((s) => ({
        table: s.table, survey: s.survey || 'acs5', mode: s.mode, kind: s.kind, race_letters: s.raceLetters || null, race_group: s.raceGroup || null, all_table: s.allTable || null,
        num: strip(s.num), den: strip(s.den), den_minus: strip(s.denMinus), vars: strip(s.vars), var: s.var ?? (s.varRx ? s.varRx.rx : null),
        years: s.years || null, levels: s.levels || null, scale: s.scale ?? null,
      })),
    },
    transform: { id: transformId(specs), formula: (o.transform || []).join('; ') || 'published estimate' },
    rounding: { decimals: Number.isInteger(e.decimals) ? e.decimals : 0, tolerance: 'half a unit of the larger of the registry decimals and the decimals the served value is written with' },
    precision: { basis: 'acs_handbook_ch8_moe', fields: ['moe'], note: 'margin of error derived from the published M of every line (root-sum-of-squares; proportions by the Census proportion formula)' },
    generator: o.generator || [],
  };
}

/** recipe record for a hand-written Census non-ACS entry (origin.backend 'censusds') */
function censusDsRecipe(e) {
  const h = e.origin.hand || {};
  const scale = h.mult === 1000 ? 'scale_x1000' : (h.dec === 'share' || h.pep === 'share') ? 'share_pct' : h.dec === 'change' ? 'pct_change' : 'published_value';
  return {
    series_id: e.id,
    source: { system: e.origin.system, api: e.origin.api, dataset: h.family },
    request: { template: 'https://api.census.gov/data/{vintage}/' + h.family + '?get={fields}&for={geography}&in=state:31', credential_param: 'key' },
    vintage: { rule: 'served year = dataset vintage / reference year' },
    geography: { levels: ['state', 'county', 'place', 'zcta', 'tract'].filter(Boolean) },
    selection: { tables: [h.family], fields: uniq([h.col, h.dec, h.pep, h.age].filter(Boolean)), note: e.note },
    transform: { id: scale, formula: e.note || scale },
    rounding: { decimals: Number.isInteger(e.decimals) ? e.decimals : 0, tolerance: 'half a unit of the larger of the registry decimals and the decimals the served value is written with' },
    precision: { basis: scale === 'published_value' ? 'published_margin_or_none' : 'derived', fields: [], note: 'counts and medians carry the margin the dataset publishes' },
    generator: [h.note ? h.note.split(':')[0] : 'manifest/hand-origins.json'],
  };
}

/**
 * Recipe of a backend other than acs / censusds: the manifest entry carries `origin.recipe` (a complete recipe body without series_id, written by the backend's own manifest
 * builder: source, request, vintage, geography, selection, transform, rounding, precision, generator), used verbatim. Without it the entry has a backend but NO recipe: the series
 * stays a gap (`recipe_incomplete`, with the list of missing fields) until the backend's builder declares one. Nothing is invented here.
 */
function genericRecipe(e) {
  const o = e.origin;
  return { series_id: e.id, source: { system: o.system, api: o.api, dataset: o.backend }, ...(o.recipe || {}) };
}

/** recipe record (validated, with recipe_id) for an entry that has a machine-readable origin, or null */
export function deriveRecipe(entry) {
  const o = entry && entry.origin;
  if (!o || !(o.backend || o.recipe)) return null;   // a backend, or a recipe carried without one (Wave 1C series that stay backend_pending per level)
  const body = o.backend === 'acs' ? acsRecipe(entry) : o.backend === 'censusds' ? censusDsRecipe(entry) : genericRecipe(entry);
  return defineRecipe(body);
}

/** reviewed explicit exemptions (manifest/exemptions.json): { series | series_prefix, reason, note, owner, date } */
export function validateExemptions(doc) {
  const errs = [];
  for (const [i, x] of (doc?.exemptions || []).entries()) {
    const at = `exemptions[${i}]`;
    if (!x.series && !x.series_prefix) errs.push(`${at}: series or series_prefix required`);
    if (!EXEMPTION_REASONS.includes(x.reason)) errs.push(`${at}: reason must be one of ${EXEMPTION_REASONS.join(', ')}`);
    if (!x.note || String(x.note).length < 10) errs.push(`${at}: note of 10+ characters required`);
    if (!x.owner) errs.push(`${at}: owner required`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(x.date || '')) errs.push(`${at}: date YYYY-MM-DD required`);
  }
  return errs;
}

/** { status: 'recipe'|'exempt'|'gap', recipe?, exemption?, gap_reason? } for one series */
export function classifySeries(id, entry, exemptionsDoc = null) {
  if (entry && entry.origin && (entry.origin.backend || entry.origin.recipe)) {
    try { return { status: 'recipe', recipe: deriveRecipe(entry) }; } catch (e) { return { status: 'gap', gap_reason: 'recipe_incomplete', error: e.message }; }
  }
  const ex = (exemptionsDoc?.exemptions || []).find((x) => (x.series && x.series === id) || (x.series_prefix && id.startsWith(x.series_prefix)));
  if (ex && EXEMPTION_REASONS.includes(ex.reason)) return { status: 'exempt', exemption: { reason: ex.reason, note: ex.note, source: 'exemptions.json', owner: ex.owner, date: ex.date } };
  const mapped = entry && VERIFIER_REASON_TO_EXEMPTION[entry.reason];
  if (mapped) return { status: 'exempt', exemption: { reason: mapped, note: entry.note || '', source: 'origin-rules:' + (entry.rule || '') } };
  return { status: 'gap', gap_reason: entry ? (entry.reason || 'no_origin_spec') : 'not_in_manifest' };
}

/** classify every served series: { by: {id: classification}, counts } */
export function classifyAll(servedIds, entries, exemptionsDoc = null) {
  const by = {}, counts = { served: 0, recipe: 0, exempt: 0, gap: 0, exempt_by_reason: {}, gap_by_reason: {} };
  for (const id of servedIds) {
    const c = classifySeries(id, entries[id], exemptionsDoc);
    by[id] = c; counts.served++; counts[c.status]++;
    if (c.status === 'exempt') counts.exempt_by_reason[c.exemption.reason] = (counts.exempt_by_reason[c.exemption.reason] || 0) + 1;
    if (c.status === 'gap') counts.gap_by_reason[c.gap_reason] = (counts.gap_by_reason[c.gap_reason] || 0) + 1;
  }
  return { by, counts };
}

/** baseline file shape: { gaps: { reason: [ids] } }  <->  flat Map(id -> reason) */
export const flattenGaps = (baseline) => { const m = new Map(); for (const [r, ids] of Object.entries(baseline?.gaps || {})) for (const id of ids) m.set(id, r); return m; };
export function groupGaps(by) { const g = {}; for (const [id, c] of Object.entries(by)) if (c.status === 'gap') (g[c.gap_reason] ??= []).push(id); for (const k of Object.keys(g)) g[k].sort(); return g; }
export function buildRecipeBaseline({ by, counts, now = new Date().toISOString() }) {
  return { version: 1, contract_version: CONTRACT_VERSION, generated_at: now, note: 'KNOWN GAPS of the breadcrumb contract: served series with neither a recipe nor a declared exemption. The list may only shrink (npm run data:verify-source:recipes -- --tighten removes closed gaps and never adds one). Any served series that is not in this list and has no recipe or exemption fails npm run data:verify-source:check.', max_gaps: counts.gap, counts: { served: counts.served, recipe: counts.recipe, exempt: counts.exempt, gap: counts.gap, exempt_by_reason: counts.exempt_by_reason, gap_by_reason: counts.gap_by_reason }, gaps: groupGaps(by) };
}

/** the gate: pure. failures[] makes `data:verify-source:check` fail; warnings[] never does. */
export function checkRecipeRatchet({ servedIds, entries, baseline, exemptionsDoc = null }) {
  const failures = [], warnings = [];
  const exErrs = validateExemptions(exemptionsDoc);
  for (const e of exErrs) failures.push('manifest/exemptions.json: ' + e);
  const { by, counts } = classifyAll(servedIds, entries, exemptionsDoc);
  if (!baseline) { failures.push('no recipe-baseline.json: run npm run data:verify-source:recipes -- --write after reviewing the gap list'); return { ok: false, failures, warnings, counts, by }; }
  const known = flattenGaps(baseline);
  const newGaps = [];
  for (const [id, c] of Object.entries(by)) {
    if (c.status !== 'gap') continue;
    if (!known.has(id)) newGaps.push(`${id} (${c.gap_reason}${c.error ? ': ' + c.error : ''})`);
  }
  if (newGaps.length) {
    failures.push(`${newGaps.length} served series have neither a recipe nor a declared exemption and are not known gaps (declare an origin spec in the generator or manifest, or a reviewed exemption with a reason): ${newGaps.slice(0, 25).join(', ')}${newGaps.length > 25 ? ', ...' : ''}`);
  }
  if (counts.gap > (baseline.max_gaps ?? known.size)) failures.push(`known gaps grew: ${baseline.max_gaps ?? known.size} -> ${counts.gap} (the count may only go down)`);
  const closed = [...known.keys()].filter((id) => by[id] && by[id].status !== 'gap');
  const gone = [...known.keys()].filter((id) => !by[id]);
  if (closed.length) warnings.push(`${closed.length} known gaps are now closed (recipe or exemption present): run npm run data:verify-source:recipes -- --tighten to lower the baseline`);
  if (gone.length) warnings.push(`${gone.length} known-gap series are no longer served: --tighten drops them`);
  return { ok: failures.length === 0, failures, warnings, counts, by, closed, gone };
}

/** tighten: the baseline of the current run, restricted to ids already known (never adds a gap); returns { baseline, removed, refused } */
export function tightenBaseline({ baseline, by, counts, now }) {
  const known = flattenGaps(baseline);
  const keep = {}; const refused = [];
  for (const [id, c] of Object.entries(by)) {
    if (c.status !== 'gap') continue;
    if (!known.has(id)) { refused.push(id); continue; }
    (keep[c.gap_reason] ??= []).push(id);
  }
  for (const k of Object.keys(keep)) keep[k].sort();
  const removed = [...known.keys()].filter((id) => !(by[id] && by[id].status === 'gap'));
  const n = Object.values(keep).reduce((a, x) => a + x.length, 0);
  const out = { ...buildRecipeBaseline({ by: {}, counts, now }), max_gaps: n, gaps: keep };
  out.counts = { ...out.counts, gap: n };
  return { baseline: out, removed, refused };
}
