#!/usr/bin/env node
/** build-unresolved.mjs -- writes reports/data-unresolved.csv: every item the data-integrity pass could NOT clean from evidence (flag and identify, never guess).
 *    node scripts/data-quality/build-unresolved.mjs
 *  Rows: SOURCE_MISSING (visible ids with no source), RACE_BASIS_UNVERIFIED (visible ids), UNWIRED files, and the hand-written open items below. */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA_DIR, readJson } from './lib.mjs';

const writeRetry = (file, text) => { // temp file + rename, retrying while Windows has the target locked (a truncating write fails with UNKNOWN there)
  const tmp = `${file}.${process.pid}.tmp`;
  for (let i = 0; ; i++) {
    try { fs.writeFileSync(tmp, text); fs.renameSync(tmp, file); return; }
    catch (e) { if (i >= 30 || !['EPERM', 'EBUSY', 'EACCES', 'UNKNOWN'].includes(e.code)) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500); }
  }
};
const reg = readJson(path.join(DATA_DIR, 'indicator_registry.json')).json.indicators;
const man = readJson(path.join(DATA_DIR, 'data_manifest.json')).json.files;
const idx = readJson(path.join(DATA_DIR, 'geo_shards', 'index.json')).json;
const OWNER = { economics: 'data-gap-econ', workforce: 'data-gap-econ', housing: 'data-gap-housing-edu', demographics: 'data-gap-housing-edu', education: 'data-gap-housing-edu', infrastructure: 'data-gap-housing-edu', health: 'data-gap-health', health_insurance: 'data-gap-health', environmental_health: 'data-gap-health', criminal_justice: 'data-gap-justice', social_justice: 'data-gap-justice', civic: 'data-gap-justice', social_services: 'data-gap-health' };
const rows = [];
const add = (r) => rows.push({ id: '', cls: '', level: '', wrong: '', tried: '', missing: '', recommendation: '', owner: '', ...r });
const visible = Object.entries(reg).filter(([, e]) => !e.hidden && !e.supersededBy);
const wiredIds = new Set(); // ids that have served cells are in the manifest
for (const f of man) for (const i of f.indicators ?? []) wiredIds.add(i);
for (const [id, e] of visible) {
  if (!wiredIds.has(id) && !(e.files ?? []).length) continue;
  const src = String(e.source ?? '').trim();
  if (!src || /^other$/i.test(src)) add({ id, cls: 'SOURCE_MISSING', wrong: `no source string (publisher + series); label "${e.label}", file ${(e.files ?? [])[0] ?? '(shard)'}`, tried: 'row-level source fields (collect-row-sources), provider manifests in scripts/data-pull/manifests, source-rules.mjs, owner answers of 2026-12-20/21, twin comparison with documented ids', missing: 'the original agency, table/series id, URL and vintage are not recorded in the repo or in the rows', recommendation: 'owner supplies agency + table/series + vintage (answers file format in owner-metadata-todo-*.md) or retires the id; do not publish a guessed source', owner: OWNER[e.domain] ?? 'unassigned' });
}
for (const [id, e] of visible) if (e.race_basis === 'unverified') add({ id, cls: 'RACE_BASIS_UNVERIFIED', wrong: `race basis not established (non-Hispanic vs any-origin vs alone-in-combination); ${e.race_basis_note ? e.race_basis_note.slice(0, 160) : 'file-family rule only'}`, tried: 'race-basis.mjs file-family rules, API recomputation where the id is an ACS table iteration, owner answers', missing: 'the source table definition for this series', recommendation: 'read the race definition from the source documentation and set race_basis in race-basis-overrides.json; until then the comparability guard shows the basis as not verified', owner: OWNER[e.domain] ?? 'unassigned' });
const wired = new Set([...man.map((f) => f.url.split('/').pop()), ...idx.sources]);
for (const f of fs.readdirSync(DATA_DIR).filter((x) => /^geo_indicators_.*\.json$/.test(x) && !wired.has(x))) {
  let n = 0; try { const j = JSON.parse(fs.readFileSync(path.join(DATA_DIR, f), 'utf8')); n = (Array.isArray(j) ? j : j.data ?? j.rows ?? []).length; } catch { /* unreadable */ }
  add({ id: f, cls: 'UNWIRED', wrong: n ? `${n} rows in a data file that no page loads (not in the manifest or the shards)` : 'empty data file kept only because the results-file list references it', tried: 'checked the manifest, shard sources and the registry', missing: n ? 'a decision which page shows it (or confirmation it is a staging copy of a wired id)' : 'a code change in the results file list to drop the reference', recommendation: n ? 'wiring owner: wire into the shards or retire; compare with its wired twin first' : 'delete the empty file together with its reference (results-client file list)', owner: 'data-gap-wiring' });
}
const manual = [
 ['acs5_2022.* (place cells)', 'ACCURACY', 'place', 'legacy acs5_2022.* place cells without a counterpart in the pipeline keeper were not recomputed; proven-wrong ones were removed (F120-F162)', 'pair comparison with the keeper + Census API recompute of 311+17 cells', 'a name->FIPS key for the remaining legacy place rows', 'retire the legacy acs5_2022.* ids once the code stops reading them', 'data-gap-housing-edu'],
 ['WF001 / WF003 / WF005 / median_household_income (White)', 'DEFINITION', 'county', 'White = White alone any origin (ACS iteration A) while the keepers use non-Hispanic White (H); both correct, same race slug', 'API recompute (WF005, median_household_income verified; WF001, WF003 inferred)', 'API recompute for WF001 and WF003', 'race_basis alone_any_origin recorded; the superseded id hides the cell where the keeper has it', 'data-gap-econ'],
 ['DEM002 / DEM004', 'ACCURACY', 'all', 'population growth 2010-2020 and foreign-born rate values are suppressed (DEM004 about 0.50 for every group; DEM002 -82 to -86 for Hispanic)', 'checked against ACS B05002 and PEP', 'a re-derivation from ACS B05002 / B01001', 're-derive from the ACS tables or retire', 'data-gap-housing-edu'],
 ['arrests vs justice.arrests', 'CONFLICT', 'state', 'Black 2025: 8,757 vs 8,196 for the same measure; id arrests has no source', 'pair comparison', 'the FBI CDE extract date and definition behind each', 'justice owner decides which is right; supersede the other', 'data-gap-justice'],
 ['no_personal_doctor / diabetes_prevalence (r1 health)', 'CONFLICT', 'state', '72% / 87% agreement with the BRFSS twin; groups already flagged data_quality_review', 'pair-agree vs brfss_q.persdoc2 and cdc_brfss_diabetes', 'the r1 pull recipe', 'retire in favour of brfss_q.* once coverage is proven', 'data-gap-health'],
 ['growth measures (nea_economics_income_growth, nea_population_growth_20230523, nea.income_growth_p20_2000_2022)', 'UNIT', 'all', 'signed growth rates stored as proportions; retyping to percent_change needs the values x100 and the UI format path for percent_change checked', 'inspected value ranges (-0.57 to 1.86)', 'a UI check of percent_change formatting (components are outside this pass)', 'retype + scale in one fix once the formatter is confirmed', 'data-gap-econ'],
 ['CRDC 2011-12 retention', 'VERIFICATION', 'state', 'raw-file recomputation was not run for 2011-12 (2014-2022 all match)', 'raw CRDC recompute 2014-2022 (744/744)', 'the 2011-12 CRDC workbook', 'run check-crdc-retention-raw.py on the 2011-12 file', 'data-gap-housing-edu'],
 ['acs5_2024.* (13 ids in canonical_extended_allrace.json)', 'UNREGISTERED', 'state', 'state-level ACS 2024 values not in the registry; duplicates of the pipeline ids; only the grant builder reads them', 'compared with the pipeline ids', 'a grant-builder change to read the pipeline ids', 'grant-builder owner switches to the registry ids, then retire the 13', 'fix-grant-builder'],
 ['legacy CRDC county ids (iss_suspension, expulsion_rate, expulsion_no_ed, grade_retention, law_referral, oos_suspension_multiple, school_arrest, restraint_seclusion, specialed_removal_events, sat_act)', 'DOCUMENTATION', 'county', 'no overlap with the verified nea_edu_crdc_* series (different year/definition), source blank, race basis unverified', 'pair-agree against nea_edu_crdc_* (0 shared cells)', 'the CRDC school year and definition behind these columns', 'identify the CRDC collection year, then supersede or document', 'data-gap-housing-edu'],
 ['NULLS / SMALL_N / BOUNDARY', 'LEGITIMATE', 'all', 'missing, small-n and boundary values are real and not filled', 'none needed', 'none', 'keep the dash + explanation and the small-n note; no values were invented', 'data-integrity'],
];
for (const [id, cls, level, wrong, tried, missing, rec, owner] of manual) add({ id, cls, level, wrong, tried, missing, recommendation: rec, owner });
// Release 2 fold (fold-legacy.mjs): visible indicators that could not be put into a per-place shard, each with the measured reason
const foldReport = path.join(ROOT, 'scripts', 'data-pull', 'manifests', 'fold_legacy.json');
if (fs.existsSync(foldReport)) {
  const MISSING = { FOLD_SOURCE_CONFLICT: 'which of the two published values is right (source documentation or the data owner)', FOLD_NO_PLACE_GEOGRAPHY: 'a state, county, city, ZIP or tract series from the same source, or a decision to add a US / metro / school tier', FOLD_NO_GEOGRAPHY_ROWS: 'a geography to attach the figures to (they are per institution)', FOLD_PAGE_EXCLUDED: 'evidence that the exclusion can be lifted' };
  for (const u of JSON.parse(fs.readFileSync(foldReport, 'utf8')).unresolvedList ?? []) add({ id: u.id, cls: u.cls, level: '', wrong: `${u.label}: ${u.wrong}`, tried: 'Release 2 fold (scripts/data-quality/fold-legacy.mjs): every legacy file read after the fix rules, geography resolved with the page\'s own rules, cells compared across files', missing: MISSING[u.cls] ?? '', recommendation: u.recommendation, owner: OWNER[u.domain] ?? 'data-integrity' });
}
const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
const head = ['id', 'class', 'level', 'what_is_wrong', 'what_was_tried', 'evidence_or_access_missing', 'recommendation', 'owner'];
const out = [head.join(',')].concat(rows.map((r) => [r.id, r.cls, r.level, r.wrong, r.tried, r.missing, r.recommendation, r.owner].map(q).join(','))).join('\n') + '\n';
fs.mkdirSync(path.join(ROOT, 'reports'), { recursive: true });
writeRetry(path.join(ROOT, 'reports', 'data-unresolved.csv'), out);
const by = rows.reduce((a, r) => (a[r.cls] = (a[r.cls] ?? 0) + 1, a), {}); console.log(rows.length, by);
