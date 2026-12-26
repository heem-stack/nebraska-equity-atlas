/**
 * census-verify / lib / specs.mjs
 * Provenance specs: for every Census-sourced indicator the site serves, the ACS table, the race-iteration mode, the numerator / denominator
 * lines (or label selectors) and the unit. They are the pipeline's CLAIMED provenance, read from the pipeline sources of record
 * (scripts/data-pull/_shared-hde/catalog.mjs, scripts/data-pull/health_social_infra/specs.py, scripts/data-pull/justice/05_census_acs_civic.py,
 * economics specs below). The harness verifies each claim two ways: (1) the variable labels returned by the Census metadata for every vintage
 * are recorded in the provenance report and checked against the declared label hints; (2) every served value is recomputed from the API.
 *
 * Normalised spec:
 *   { id, family, domain, table, mode: 'iter'|'all'|'sumAG', kind: 'rate'|'count'|'median', unit,
 *     num?: Item[], den?: Item[], denMinus?: Item[], vars?: Item[], var?: Item, hints?: {line: regex}, years?: [from,to], survey: 'acs5' }
 *   Item = number (line) | { rx: string } (label regex resolved against the Census metadata of that vintage, E-variables only)
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, SCRATCH } from './census-client.mjs';

/** Race-iteration letters -> site race_group (Census definitions). A is NOT served: White alone incl. Hispanic (kept only as a diagnostic). */
export const LETTER_TO_RACE = { B: 'black', C: 'aian', D: 'asian', E: 'nhpi', F: 'other', G: 'multiracial', H: 'white', I: 'hispanic' };
export const RACE_TO_LETTER = Object.fromEntries(Object.entries(LETTER_TO_RACE).map(([l, r]) => [r, l]));
/** Expected Census concept text per letter (used to verify the letter mapping against the live metadata, independently of the pipeline). */
export const LETTER_CONCEPT = {
  // householder-based tables (tenure, income, occupants per room) carry "(WHITE ALONE HOUSEHOLDER)"; 2010 vintages sometimes drop "ALONE" for AIAN
  A: /WHITE ALONE( HOUSEHOLDER)?\)/i, B: /BLACK OR AFRICAN AMERICAN ALONE/i, C: /AMERICAN INDIAN AND ALASKA NATIVE( ALONE)?( HOUSEHOLDER)?\)/i, D: /ASIAN ALONE( HOUSEHOLDER)?\)/i,
  E: /NATIVE HAWAIIAN AND OTHER PACIFIC ISLANDER( ALONE)?/i, F: /SOME OTHER RACE( ALONE)?/i, G: /TWO OR MORE RACES/i,
  H: /WHITE ALONE, NOT HISPANIC OR LATINO/i, I: /HISPANIC OR LATINO/i,
};

export async function loadHdeSpecs() {
  const m = await import(pathToFileURL(path.join(ROOT, 'scripts', 'data-pull', '_shared-hde', 'catalog.mjs')).href);
  const out = [];
  for (const c of m.CATALOG) {
    for (const i of c.indicators) {
      out.push({
        id: i.id, family: 'hde', domain: c.domain, table: c.table, mode: c.race ? 'iter' : 'all', kind: i.type, unit: i.type === 'rate' ? 'percent' : i.unit,
        num: i.num, den: i.den?.plus, denMinus: i.den?.minus, vars: i.vars, var: i.var,
        baseMap: i.base ? { num: i.base.num, den: i.base.den.plus, denMinus: i.base.den.minus } : null,
        labelAsserts: m.LABEL_ASSERTS[c.table] || null, survey: 'acs5',
      });
    }
  }
  return out;
}

export function loadHsiSpecs() {
  const dump = path.join(SCRATCH, 'hsi_specs.json');
  const py = `
import sys, json
sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'scripts', 'data-pull', 'health_social_infra'))})
import specs
out = {}
for k, s in specs.SPECS.items():
    out[k] = {'name': s['name'], 'tables': s['tables'], 'indicators': [{kk: (list(vv) if isinstance(vv, tuple) else vv) for kk, vv in i.items()} for i in s['indicators']]}
open(${JSON.stringify(dump)}, 'w').write(json.dumps(out))
`;
  execFileSync('python', ['-I', '-c', py], { stdio: 'pipe' });
  const j = JSON.parse(fs.readFileSync(dump, 'utf8'));
  const item = (x) => (typeof x === 'number' ? x : { rx: x });
  const out = [];
  for (const s of Object.values(j)) {
    for (const t of s.tables) {
      const mode = t.iterated ? 'iter' : t.sum_all ? 'sumAG' : 'all';
      for (const i of s.indicators) {
        if (i.only_table && i.only_table !== t.table) continue;
        out.push({
          id: i.id, family: 'hsi', domain: i.domain, table: t.table, mode, kind: 'rate', unit: 'percent',
          num: i.num.map(item), den: i.den.map(item), hints: i.checks || {}, label: i.label, survey: 'acs5',
        });
      }
    }
  }
  return out;
}

/** Civic (justice/05_census_acs_civic.py): label-selected, 2010-2024, state / county / place (+ ZCTA, tract in 05b / 05c). */
export function loadCivicSpecs() {
  const rx = (s) => ({ rx: s });
  const T = rx('^Total$');
  const base = { family: 'civic', domain: 'civic', kind: 'rate', unit: 'percent', survey: 'acs5' };
  return [
    { ...base, id: 'nea_civ_noncitizen_share_pct', table: 'B05003', mode: 'iter', num: [rx('Not a U\\.S\\. citizen$')], den: [T] },
    { ...base, id: 'nea_civ_foreign_born_share_pct', table: 'B05003', mode: 'iter', num: [rx('Foreign[- ]born$')], den: [T] },
    { ...base, id: 'nea_civ_citizen_voting_age_share_pct', table: 'B05003', mode: 'iter',
      num: [rx('18 years and over\\|Native$'), rx('18 years and over\\|(Foreign[- ]born\\|)?Naturalized U\\.S\\. citizen$')], den: [rx('18 years and over$')] },
    { ...base, id: 'nea_civ_veteran_share_pct', table: 'C21001', mode: 'iter', allTable: 'B21001', num: [rx('^Total\\|[^|]+\\|[^|]+\\|Veteran$')], den: [T] },
    { ...base, id: 'nea_civ_lep_share_pct', table: 'B16005', mode: 'iter', num: [rx('less than "?very well"?$|Speak English "(well|not well|not at all)"$')], den: [T] },
  ];
}

/** Economics / workforce ACS 5-year specs (scripts/data-pull/economics/*.py: each file's derive() is transcribed here as its declared claim). */
export function loadEconSpecs() {
  const base = { family: 'econ', survey: 'acs5' };
  const out = [];
  const add = (id, domain, table, mode, kind, unit, o) => out.push({ ...base, id, domain, table, mode, kind, unit, ...o });
  const both = (id, domain, kind, unit, iterTable, allTable, iterO, allO = iterO) => { add(id, domain, iterTable, 'iter', kind, unit, iterO); add(id, domain, allTable, 'all', kind, unit, allO); };
  both('acs_poverty_rate_v2', 'economics', 'rate', 'percent', 'B17001', 'B17001', { num: [2], den: [1] });
  both('acs_child_poverty_rate_v2', 'economics', 'rate', 'percent', 'B17020', 'B17020', { num: [3, 4, 5], den: [3, 4, 5, 11, 12, 13] });
  both('acs_households_income_under_25k_share', 'economics', 'rate', 'percent', 'B19001', 'B19001', { num: [2, 3, 4, 5], den: [1] });
  both('acs_households_income_100k_plus_share', 'economics', 'rate', 'percent', 'B19001', 'B19001', { num: [14, 15, 16, 17], den: [1] });
  add('acs_gini_index', 'economics', 'B19083', 'all', 'median', 'index', { var: 1 });
  for (const [id, T] of [['acs_median_household_income_v2', 'B19013'], ['acs_per_capita_income_v2', 'B19301'], ['acs_median_family_income_v2', 'B19113']]) both(id, 'economics', 'median', 'usd', T, T, { var: 1 });
  both('acs_median_earnings_all_workers', 'economics', 'median', 'usd', 'B20017', 'B20017', { var: 1 });
  both('acs_median_earnings_ftyr_male', 'economics', 'median', 'usd', 'B20017', 'B20017', { var: 3 });
  both('acs_median_earnings_ftyr_female', 'economics', 'median', 'usd', 'B20017', 'B20017', { var: 6 });
  both('acs_earnings_ratio_female_to_male_ftyr', 'economics', 'ratio', 'ratio', 'B20017', 'B20017', { num: [6], den: [3] });
  both('acs_snap_receipt_rate', 'economics', 'rate', 'percent', 'B22005', 'B22003', { num: [2], den: [1] });
  both('acs_unemployment_rate_v2', 'economics', 'rate', 'percent', 'C23002', 'B23025', { num: [8, 13, 21, 26], den: [6, 11, 19, 24] }, { num: [5], den: [3] });
  both('acs_labor_force_participation_rate', 'workforce', 'rate', 'percent', 'C23002', 'B23025', { num: [4, 11, 17, 24], den: [1] }, { num: [2], den: [1] });
  both('acs_employment_population_ratio', 'workforce', 'rate', 'percent', 'C23002', 'B23025', { num: [7, 12, 20, 25], den: [1] }, { num: [4], den: [1] });
  const occ = { management_business_science_arts: [3, 9, 3, 39], service: [4, 10, 19, 55], sales_office: [5, 11, 27, 63], natural_resources_construction_maintenance: [6, 12, 30, 66], production_transportation: [7, 13, 34, 70] };
  for (const [k, [m, f, mA, fA]] of Object.entries(occ)) both(`acs_occupation_share_${k}`, 'workforce', 'rate', 'percent', 'C24010', 'C24010', { num: [m, f], den: [1] }, { num: [mA, fA], den: [1] });
  const com = { drove_alone: [2, 3], carpooled: [3, 4], public_transit: [4, 10], worked_from_home: [7, 21] };
  for (const [k, [r, a]] of Object.entries(com)) both(`acs_commute_share_${k}`, 'workforce', 'rate', 'percent', 'B08105', 'B08301', { num: [r], den: [1] }, { num: [a], den: [1] });
  return out;
}

/** Provenance for the series whose pipelines carry no machine-readable spec (flagged in the report). */
export function noRecoverableSpec(ids) {
  return ids.map((id) => ({ id, reason: 'no declared spec in scripts/data-pull; provenance recovered only from the indicator registry source string' }));
}

/** ACS 1-year twins: the same declared specs against /acs/acs1 (ids acs5_* -> acs1_*, economics ids + '_1yr'). Published for geographies of 65,000+ people. */
export function acs1Twins(hde, econ) {
  const out = [];
  for (const s of hde) out.push({ ...s, id: s.id.replace(/^acs5_/, 'acs1_'), family: 'hde1', survey: 'acs1' });
  for (const s of econ) out.push({ ...s, id: s.id + '_1yr', family: 'econ1', survey: 'acs1' });
  return out;
}

/**
 * Table-driven specs: every *.json in scripts/audits/census-verify/config/ (except names starting with '_') is a list of spec objects, so a NEW Census-sourced
 * series is verified by adding config only (no code). Spec fields: id (the served indicator_id), family (any label, e.g. 'cfg-births'), domain, table (ACS table id
 * without race letter), mode ('iter' = race-iterated tables A..I + all-race sum / base, 'all' = un-suffixed table only), kind ('rate'|'count'|'median'|'ratio'),
 * unit, survey ('acs5'|'acs1', default acs5), and the lines: rate {num:[..], den:[..], denMinus?:[..]} (ints, or {"rx": "<label regex>"} resolved against the Census
 * variable labels of each vintage), count {vars:[..]}, median {var:n}, ratio {num:[n], den:[n]}. Optional: levels (['state','county','place','zcta','tract']),
 * years [from, to], hints {line: "label regex"} (label guard, a failure is reported in the provenance), baseMap {num,den,denMinus} (all-race base table layout).
 */
export function loadConfigSpecs() {
  const dir = path.join(ROOT, 'scripts', 'audits', 'census-verify', 'config');
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const f of fs.readdirSync(dir).sort()) {
    if (!f.endsWith('.json') || f.startsWith('_')) continue;
    const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    for (const s of Array.isArray(j) ? j : j.specs || []) {
      for (const k of ['id', 'table', 'kind']) if (!s[k]) throw new Error(`config/${f}: spec without ${k}: ${JSON.stringify(s).slice(0, 80)}`);
      out.push({ family: s.family || 'cfg', domain: s.domain || '', mode: s.mode || 'iter', unit: s.unit || (s.kind === 'rate' ? 'percent' : ''), survey: s.survey || 'acs5', ...s, _config: f });
    }
  }
  return out;
}

/** moe-repull: legacy ids that reuse the formula of their keeper id (moe-clones.json). */
export function loadCloneSpecs(base) {
  const f = path.join(ROOT, 'scripts', 'audits', 'census-verify', 'moe-clones.json');
  if (!fs.existsSync(f)) return [];
  const J = JSON.parse(fs.readFileSync(f, 'utf8')); const map = J.clones || {}; const ovr = J.overrides || {};
  const out = [];
  for (const [legacy, keeper] of Object.entries(map)) for (const s of base) if (s.id === keeper && (s.survey || 'acs5') === 'acs5') out.push({ ...s, id: legacy, family: 'cfg-clone', _config: 'moe-clones', _cloneOf: keeper, ...(ovr[legacy] || {}) });
  return out;
}

export async function loadAllSpecs() {
  const hde = await loadHdeSpecs();
  const hsi = loadHsiSpecs();
  const civic = loadCivicSpecs();
  const econ = loadEconSpecs();
  const base = [...hde, ...hsi, ...civic, ...econ, ...acs1Twins(hde, econ), ...loadConfigSpecs()];
  return [...base, ...loadCloneSpecs(base)];
}
