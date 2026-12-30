// source-verify / lib / backends / sahie.mjs   (Wave 2C)
// Census Small Area Health Insurance Estimates (SAHIE), api.census.gov/data/timeseries/healthins/sahie. State (by race) and county (all races).
// EXHAUSTIVE: one request per (year, level) returns every age x sex x income x race category, so each served cell is looked up in the response:
//   percent series  = PCTUI_PT (uninsured rate), margin = PCTUI_MOE (90% margin of error, compared as served moe)
//   count series    = NUI_PT (number uninsured), margin = NUI_MOE
// Category selection (generator scripts/data-pull/medicaid/pull_sahie.py COMBOS / COUNT_COMBOS and the sex splits): AGECAT 0 under 65, 1 18-64, 2 40-64, 3 50-64, 4 under 19, 5 21-64;
// IPRCAT 0 all incomes, 1 <=200%, 2 <=250%, 3 <=138%, 4 <=400%, 5 138-400% of poverty; SEXCAT 0 both, 1 male, 2 female; RACECAT 0 all ... 7 two or more races.
// The three legacy-fold series (nea_demographics_sahie_2023 with its measure label, demographics.sahie_uninsured_by_race, health.sahie_uninsured_allrace_r7) have no generator in the repo:
// they are re-derived from the same API by the category their label names, and any difference is reported as a mismatch, never excused.
// Never writes public/data, never applies a fix.
import { smallGet, num, emit } from './small-common.mjs';

export const SYSTEM = 'census-sahie-saipe';
const BASE = 'https://api.census.gov/data/timeseries/healthins/sahie';
const KEY = { name: 'key', env: 'CENSUS_API_KEY' };
const GET = 'NAME,PCTUI_PT,PCTUI_MOE,NUI_PT,NUI_MOE,NIC_PT,NIC_MOE,NIPR_PT,NIPR_MOE,RACECAT,AGECAT,SEXCAT,IPRCAT';
const RACECAT = { all: '0', white: '1', black: '2', hispanic: '3', aian: '4', asian: '5', nhpi: '6', multiracial: '7' };
// id -> { age, ipr, sex, field: 'pct' | 'count' }
const SPECS = {
  nea_hi_sahie_unins_18_64_pct: { age: '1', ipr: '0', sex: '0', f: 'pct' }, nea_hi_sahie_unins_u65_le138_pct: { age: '0', ipr: '3', sex: '0', f: 'pct' }, nea_hi_sahie_unins_21_64_le138_pct: { age: '5', ipr: '3', sex: '0', f: 'pct' },
  nea_hi_sahie_unins_u65_le200_pct: { age: '0', ipr: '1', sex: '0', f: 'pct' }, nea_hi_sahie_unins_u65_le250_pct: { age: '0', ipr: '2', sex: '0', f: 'pct' }, nea_hi_sahie_unins_u65_le400_pct: { age: '0', ipr: '4', sex: '0', f: 'pct' },
  nea_hi_sahie_unins_u65_138_400_pct: { age: '0', ipr: '5', sex: '0', f: 'pct' }, nea_hi_sahie_unins_u19_le200_pct: { age: '4', ipr: '1', sex: '0', f: 'pct' },
  nea_hi_sahie_unins_u65_males_pct: { age: '0', ipr: '0', sex: '1', f: 'pct' }, nea_hi_sahie_unins_u65_females_pct: { age: '0', ipr: '0', sex: '2', f: 'pct' },
  nea_hi_sahie_uninsured_u65_count: { age: '0', ipr: '0', sex: '0', f: 'count' }, nea_hi_sahie_uninsured_u65_le138_count: { age: '0', ipr: '3', sex: '0', f: 'count' }, nea_hi_sahie_uninsured_u19_count: { age: '4', ipr: '0', sex: '0', f: 'count' },
  'demographics.sahie_uninsured_by_race': { age: '0', ipr: '0', sex: '0', f: 'pct' }, 'health.sahie_uninsured_allrace_r7': { age: '0', ipr: '0', sex: '0', f: 'pct' },
  'health.sahie_uninsured_allrace': { age: '0', ipr: '0', sex: '0', f: 'pct' }, 'health.sahie_uninsured_allrace_2024': { age: '0', ipr: '0', sex: '0', f: 'pct' },
};
export const SAHIE_SERIES = [...Object.keys(SPECS), 'nea_demographics_sahie_2023'];
export const SAHIE_SPECS = SPECS;
export const claims = (id) => SAHIE_SERIES.includes(id);
const AGE_LABEL = { 'Under 65': '0', '18 to 64': '1', '40 to 64': '2', '50 to 64': '3', 'Under 19': '4', '21 to 64': '5' };
const SEX_LABEL = { 'Both Sexes': '0', 'Male Only': '1', 'Female Only': '2' };
const IPR_LABEL = { 'All Incomes': '0', '<= 200% of Poverty': '1', '<= 250% of Poverty': '2', '<= 138% of Poverty': '3', '<= 400% of Poverty': '4', '138% to 400% of Poverty': '5' };

/** category of a served row, or null when the label names none */
export function categoryOf(id, r) {
  if (id === 'nea_demographics_sahie_2023') {
    const m = String(r.meas || '').match(/^pct_uninsured_(.+?) years_(Both Sexes|Male Only|Female Only)_(.+)$/);
    if (!m || !(m[1] in AGE_LABEL) || !(m[3] in IPR_LABEL)) return null;
    return { age: AGE_LABEL[m[1]], sex: SEX_LABEL[m[2]], ipr: IPR_LABEL[m[3]], race: RACECAT[r.race], f: 'pct' };
  }
  const s = SPECS[id]; if (!s) return null;
  return { ...s, race: RACECAT[r.race] };
}

export const requestUrl = (level, year) => `${BASE}?get=${GET}&${level === 'state' ? 'for=state:31' : 'for=county:*&in=state:31'}&time=${year}`;

/** { table: Map(`${gid}|${race}|${age}|${sex}|${ipr}` -> {pct, pctMoe, nui, nuiMoe}) } | { missing } | { blocked } | { nf } */
export function makeGetter({ rec } = {}) {
  const memo = new Map();
  return async (level, year) => {
    const k = `${level}|${year}`;
    if (memo.has(k)) return memo.get(k);
    const r = await smallGet({ source: 'census', vintage: 'timeseries', url: requestUrl(level, year), keyParam: KEY, gapMs: 270, rateBucket: 'census' });
    rec?.noteOrigin('census-sahie', 'timeseries/healthins/sahie', `time=${year}`, r.fetched_at, r.from);
    let out;
    if (r.status === 'missing') out = { missing: true }; else if (r.status === 'blocked') out = { blocked: true };
    else if (r.status !== 'ok' || !Array.isArray(r.body) || r.body.length < 2) out = { nf: true };
    else out = { table: parseTable(r.body, level) };
    memo.set(k, out);
    return out;
  };
}
export function parseTable(body, level) {
  const h = body[0]; const ix = Object.fromEntries(h.map((c, i) => [c, i])); const m = new Map();
  for (const r of body.slice(1)) {
    const gid = level === 'state' ? '31' : '31' + r[ix.county];
    m.set(`${gid}|${r[ix.RACECAT]}|${r[ix.AGECAT]}|${r[ix.SEXCAT]}|${r[ix.IPRCAT]}`, { pct: num(r[ix.PCTUI_PT]), pctMoe: num(r[ix.PCTUI_MOE]), nui: num(r[ix.NUI_PT]), nuiMoe: num(r[ix.NUI_MOE]) });
  }
  return m;
}

export async function verifyServed({ byLevel, idIn, meta, levels, years, rec, getter }) {
  for (const level of levels.filter((l) => l === 'state' || l === 'county')) {
    const L = byLevel.get(level); if (!L) continue;
    for (const year of [...L.keys()].sort()) {
      if (years && !years.includes(String(year))) continue;
      for (const [id, rows] of L.get(year)) {
        if (!idIn.has(id)) continue;
        const decimals = meta.get(id)?.decimals ?? null;
        for (const r of rows) {
          const cat = categoryOf(id, r);
          if (!cat || cat.race === undefined) { rec.unverifiableCell({ id, level, year: String(year), served: r, reason: 'no_origin_rule_for_cell' }); continue; }
          const t = await getter(level, year);
          if (!t.table) { emit({ rec, id, level, year: String(year), r, decimals, origin: null, blocked: t.missing ? 'cache_miss_offline' : t.blocked ? 'source_blocked' : 'origin_not_published' }); continue; }
          const o = t.table.get(`${r.gid}|${cat.race}|${cat.age}|${cat.sex}|${cat.ipr}`);
          const value = o ? (cat.f === 'pct' ? o.pct : o.nui) : null;
          const moeO = o ? (cat.f === 'pct' ? o.pctMoe : o.nuiMoe) : null;
          const origin = { found: value !== null && value !== undefined, value, moe: moeO, directlyPublished: true, transform: null, suppressByRule: null };
          emit({ rec, id, level, year: String(year), r, decimals, origin, moe: typeof r.moe === 'number' ? r.moe : null, originMoe: moeO, root: o ? (value === null ? 'origin_value_not_published' : null) : 'category_not_in_origin', request: `api.census.gov timeseries/healthins/sahie time=${year} ${level} ${r.gid} RACECAT=${cat.race} AGECAT=${cat.age} SEXCAT=${cat.sex} IPRCAT=${cat.ipr} ${cat.f === 'pct' ? 'PCTUI_PT' : 'NUI_PT'}` });
        }
      }
    }
  }
}

export async function runBackend({ idIn, meta, byLevel, levels, years, rec, log }) {
  const getter = makeGetter({ rec });
  await verifyServed({ byLevel, idIn, meta, levels, years, rec, getter });
  log('sahie: done');
}

// ---------------------------------------------------------------- breadcrumb recipes
export function recipeFor(id, entry) {
  if (!claims(id)) return null;
  const dec = Number.isInteger(entry.decimals) ? entry.decimals : 0;
  const s = SPECS[id];
  const legacy = id === 'nea_demographics_sahie_2023' || id.startsWith('demographics.') || id.startsWith('health.');
  return {
    source: { system: SYSTEM, api: 'api.census.gov/data/timeseries/healthins/sahie', dataset: 'SAHIE' },
    request: { template: `${BASE}?get=${GET}&for={state:31|county:*&in=state:31}&time={year}`, credential_param: 'key', note: 'one call per (year, level) returns every age x sex x income x race category; the credential is appended by the cache layer to the outgoing request only' },
    vintage: { rule: 'served year = the SAHIE reference year (time=)' },
    geography: { levels: id === 'nea_demographics_sahie_2023' ? ['county'] : id.startsWith('nea_hi_') ? ['state', 'county'] : ['state'] },
    selection: s ? { AGECAT: s.age, IPRCAT: s.ipr, SEXCAT: s.sex, RACECAT: 'by served race group (0 all, 1 white, 2 black, 3 hispanic, 4 aian, 5 asian, 6 nhpi, 7 multiracial); county rows all races', field: s.f === 'pct' ? 'PCTUI_PT' : 'NUI_PT' } : { AGECAT: 'from the measure label (0 under 65, 1 18-64, 2 40-64, 3 50-64, 4 under 19, 5 21-64)', SEXCAT: 'from the label (0 both, 1 male, 2 female)', IPRCAT: 'from the label (0 all, 1 <=200, 2 <=250, 3 <=138, 4 <=400, 5 138-400)', RACECAT: '0', field: 'PCTUI_PT' },
    transform: { id: 'published_value', formula: s && s.f === 'count' ? 'NUI_PT as published (number uninsured, model-based)' : 'PCTUI_PT as published (percent uninsured, model-based)' },
    rounding: { decimals: dec, tolerance: 'half a unit of the larger of the registry decimals and the decimals the served value is written with' },
    precision: { basis: 'published_margin_or_none', fields: ['moe'], note: 'the 90% margin of error (PCTUI_MOE / NUI_MOE) is carried on the served row and compared' },
    generator: legacy ? ['scripts/data-pull/medicaid/pull_sahie.py (same API; this series has no generator of its own in the repo, see the Wave 2C report)'] : ['scripts/data-pull/medicaid/pull_sahie.py'],
  };
}
