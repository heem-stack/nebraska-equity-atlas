// Shared plumbing for the census-family ACS education pulls (scope A + C): URL building, group parsing, layout assertions, evaluation.
// URL strings are identical to scripts/data-pull/_shared-hde/engine.mjs so the shared machine cache (sha1(url).json) is hit wherever another session pulled the same group.
import fs from 'node:fs';
import path from 'node:path';
import { censusGet, table, API, ROOT } from '../census_client.mjs';
import { evalIndicator } from '../../../_shared-hde/engine.mjs';

export const DATA = path.join(ROOT, 'public', 'data');
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
export const OPTS = { cacheOnly: false };

export const LETTERS = {
  B: { group: 'black', label: 'Black', basis: 'Black or African American alone (any ethnicity)' },
  C: { group: 'aian', label: 'Native American', basis: 'American Indian and Alaska Native alone (any ethnicity)' },
  D: { group: 'asian', label: 'Asian American', basis: 'Asian alone (any ethnicity)' },
  E: { group: 'nhpi', label: 'Pacific Islander', basis: 'Native Hawaiian and Other Pacific Islander alone (any ethnicity)' },
  F: { group: 'other', label: 'Other', basis: 'Some Other Race alone (any ethnicity)' },
  G: { group: 'multiracial', label: 'Mixed/other', basis: 'Two or More Races (any ethnicity)' },
  H: { group: 'white', label: 'White', basis: 'White alone, not Hispanic or Latino' },
  I: { group: 'hispanic', label: 'Latino', basis: 'Hispanic or Latino (any race)' },
};
export const SUM_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
export const OUT_LETTERS = ['B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'];

// ── geography ──
let _zcta; let _zctaCur;
export function zctaCrosswalk() { return (_zcta ??= new Set(readJson(path.join(DATA, 'geo_crosswalk.json')).filter((r) => r.geography_type === 'zcta').map((r) => r.geography_id))); }
export function tractCrosswalk() { return (_zctaCur ??= new Set(readJson(path.join(DATA, 'geo_crosswalk.json')).filter((r) => r.geography_type === 'tract').map((r) => r.geography_id))); }
let _bridge;
export function placeBridge() { return (_bridge ??= new Map(readJson(path.join(DATA, 'geo_place_bridge.json')).map((b) => [b.place_fips, b]))); }
const zl = {};
export async function neZctas(survey, year) {
  const k = survey + year; if (zl[k]) return zl[k];
  let list;
  if (year <= 2019) list = table(await censusGet(`${API}/${year}/acs/${survey}?get=NAME,B01003_001E&for=zip%20code%20tabulation%20area:*&in=state:31`, OPTS)).map((r) => r['zip code tabulation area']);
  else { const rows = table(await censusGet(`${API}/${year}/acs/${survey}?get=NAME,B01003_001E&for=zip%20code%20tabulation%20area:*`, OPTS)); const cw = zctaCrosswalk(); list = [...new Set(rows.map((r) => r['zip code tabulation area']).filter((z) => cw.has(z) || /^6[89]/.test(z)))]; }
  list.sort(); return (zl[k] = list);
}
export async function geoQuery(survey, geo, year) {
  if (geo === 'state') return 'for=state:31';
  if (geo === 'county') return 'for=county:*&in=state:31';
  if (geo === 'place') return 'for=place:*&in=state:31';
  if (geo === 'tract') return 'for=tract:*&in=state:31&in=county:*';
  if (geo === 'sd_unified') return 'for=school%20district%20(unified):*&in=state:31';
  if (geo === 'sd_elementary') return 'for=school%20district%20(elementary):*&in=state:31';
  if (geo === 'sd_secondary') return 'for=school%20district%20(secondary):*&in=state:31';
  if (geo === 'zcta') return year <= 2019 ? 'for=zip%20code%20tabulation%20area:*&in=state:31' : 'for=zip%20code%20tabulation%20area:' + (await neZctas(survey, year)).join(',');
  throw new Error('geo ' + geo);
}
export const groupUrl = async (survey, year, geo, group) => `${API}/${year}/acs/${survey}?get=NAME,group(${group})&${await geoQuery(survey, geo, year)}`;

const SENT = new Set([-666666666, -999999999, -888888888, -555555555, -333333333, -222222222, -111111111]);
const num = (x) => { if (x === null || x === undefined || x === '') return null; const n = Number(x); return Number.isNaN(n) || SENT.has(n) || n <= -111111111 ? null : n; };

/** Map geoId -> { name, vars:{n:{E,M,EA}} } for one group; null if the API has no such group/geography/vintage */
export async function fetchGroup(survey, year, geo, group) {
  const raw = await censusGet(await groupUrl(survey, year, geo, group), OPTS);
  if (!raw) return null;
  const out = new Map();
  for (const rec of table(raw)) {
    let id;
    if (geo === 'state') id = '31'; else if (geo === 'county') id = '31' + rec.county; else if (geo === 'place') id = '31' + rec.place;
    else if (geo === 'tract') id = '31' + rec.county + rec.tract; else if (geo === 'zcta') id = rec['zip code tabulation area'];
    else id = '31' + (rec['school district (unified)'] ?? rec['school district (elementary)'] ?? rec['school district (secondary)']);
    const vars = {};
    for (const [k, v] of Object.entries(rec)) {
      const m = k.match(/^[BC]\d{5}[A-I]?_(\d{3})(EA|E|M)$/); if (!m) continue;
      if (m[2] === 'EA') { if (v) (vars[+m[1]] ??= {}).EA = String(v); continue; }
      (vars[+m[1]] ??= {})[m[2]] = num(v);
    }
    out.set(id, { name: rec.NAME, vars });
  }
  return out;
}

// ── layouts ──
const labelCache = {};
export async function groupLabels(survey, year, group) {
  const k = survey + year + group;
  if (!(k in labelCache)) {
    const gj = await censusGet(`${API}/${year}/acs/${survey}/groups/${group}.json`, OPTS);
    labelCache[k] = gj ? Object.fromEntries(Object.entries(gj.variables).filter(([n]) => /_\d{3}E$/.test(n)).map(([n, v]) => [Number(n.slice(-4, -1)), String(v.label).replace(/^Estimate!!/, '')])) : null;
  }
  return labelCache[k];
}
export async function checkAssert(survey, year, group, assert) {
  const lab = await groupLabels(survey, year, group);
  if (!lab) return { ok: false, bad: [`group ${group} missing`] };
  const bad = [];
  for (const [n, pat] of Object.entries(assert ?? {})) {
    const l = lab[n] ?? '';
    const ok = pat instanceof RegExp ? pat.test(l) : l.toLowerCase().includes(String(pat).toLowerCase());
    if (!ok) bad.push(`${group}_${String(n).padStart(3, '0')} "${l}" !~ ${pat}`);
  }
  return { ok: !bad.length, bad };
}
export async function labelsEqual(survey, year, g1, g2, nums) {
  const [a, b] = [await groupLabels(survey, year, g1), await groupLabels(survey, year, g2)];
  return !!a && !!b && nums.every((n) => a[n] !== undefined && a[n] === b[n]);
}

// ── plan ──
export const STATE_COUNTY_YEARS = (lo, hi) => { const o = []; for (let y = Math.max(2010, lo); y <= hi; y++) o.push(y); return o; };
// fine geographies: anchor vintages (volume): first available, then the non-overlapping 5-year windows ending 2014, 2019, 2024
export const FINE_ANCHORS = { place: [2010, 2014, 2019, 2024], tract: [2010, 2014, 2019, 2024], zcta: [2015, 2019, 2024], sd_unified: [2010, 2014, 2019, 2024], sd_elementary: [2010, 2014, 2019, 2024], sd_secondary: [2010, 2014, 2019, 2024] };
export function yearsFor(survey, geo, [lo, hi], allYears = false) {
  if (survey === 'acs1') { const ys = []; for (let y = Math.max(2010, lo); y <= hi; y++) if (y !== 2020) ys.push(y); return ys; }
  if (geo === 'state' || geo === 'county' || allYears) return STATE_COUNTY_YEARS(lo, hi); // allYears: backfill specs fill EVERY year the existing files lack
  return FINE_ANCHORS[geo].filter((y) => y >= lo && y <= hi);
}
export const letters = (spec) => (spec.race ? ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'] : [null]);

/** every (survey, year, geo, group) URL a catalog needs */
export async function planUrls(catalog, geos, survey = 'acs5') {
  const out = [];
  for (const spec of catalog) for (const v of spec.variants) for (const geo of geos) for (const y of yearsFor(survey, geo, v.years, !!spec.existingIds)) {
    if (survey === 'acs1' && geo === 'zcta') continue;
    for (const L of letters(spec)) out.push({ survey, year: y, geo, group: v.table + (L ?? ''), spec: spec.key });
    if (spec.race && !v.noBase) out.push({ survey, year: y, geo, group: v.table, spec: spec.key, base: true });
  }
  return out;
}

// ── evaluation helpers ──
export const r2 = (x) => (x === null || x === undefined ? null : Math.round(x * 100) / 100);
export const r3 = (x) => (x === null || x === undefined ? null : Math.round(x * 1000) / 1000);
export const specOf = (ind, variantKey) => ind.v[variantKey];
export function toEvalInd(ind, variantKey) {
  const s = ind.v[variantKey]; if (!s) return null;
  if (ind.type === 'rate') return { type: 'rate', num: s.num, den: s.den, id: ind.id };
  if (ind.type === 'count') return { type: 'count', vars: s.vars, id: ind.id, unit: 'count' };
  return { type: 'median', var: s.var, id: ind.id, unit: ind.unit };
}
export { evalIndicator };

/** Suppression + reliability band (reliability-standard.md section 3; docs/data-standard.md section 6). value units: percent points (rate), count, usd. */
export function classify(ind, res) {
  const se = res.moe == null ? null : res.moe / 1.645;
  const cv = se != null && res.value > 0 ? se / res.value : null;
  let reason = null;
  if (ind.type === 'rate' && res.den < 100) reason = 'low_n';
  else if (ind.type === 'median' && res.coded) reason = res.coded;
  else if (ind.type === 'rate' && res.value === 0 && res.moe != null && res.moe > 9) reason = 'high_moe';
  else if (cv != null && cv > 0.4) reason = 'high_moe';
  let band = null;
  if (cv != null) band = cv < 0.15 ? 'reliable' : cv < 0.3 ? 'caution' : cv <= 0.4 ? 'unreliable' : 'suppressed';
  else if (res.value === 0) band = ind.type === 'rate' && res.moe != null && res.moe > 9 ? 'suppressed' : 'caution';
  if (reason === 'low_n') band = 'suppressed';
  return { reason, cv, band };
}
