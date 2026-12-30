// source-verify / lib / backends / decennial.mjs   (Wave 1C)
// Decennial Census 2010 SF1 and 2020 DHC series that are not Decennial PL 94-171 (that family stays in censusds.mjs):
//   * cen_*            scripts/data-pull/demographics/pull_census.mjs  (tables P1 P3 P6 P12 P13 P16/P18 P20/P21 PCT14 PCT15; label-path specs, per-year layouts)
//   * dec_dhc2020_*    scripts/data-pull/housing/dhc_tenure.mjs        (H4 and its race-of-householder iterations; households and homeownership rate)
//   * nea_cj_gq_*      scripts/data-pull/justice/04_census_decennial_gq.py + 07_build_justice_files.py (group quarters PCT20A-I 2010 / PCT18A-I 2020 by race;
//                      count and rate per 100,000 residents of the same race)
// EXHAUSTIVE: one group() call per table, year and level returns every geography (ZCTAs by the site's own list, as the generators do), so every served
// cell is re-derived from the live response. Decennial counts are exact tabulations (the 2020 counts carry the Bureau's disclosure-avoidance noise; no
// published margin), so no margin is compared. Suppression rules reproduced from the generators: a rate with denominator < 100 is hidden (low_n).
// Never writes public/data, never applies a fix.
import fs from 'node:fs';
import path from 'node:path';
import { cachedGet } from '../cache.mjs';
import { compareCell, STATUS } from '../compare.mjs';
import { ROOT } from '../paths.mjs';

const API = 'https://api.census.gov/data';
const KEY = { name: 'key', env: 'CENSUS_API_KEY' };
const dsOf = (year) => (Number(year) === 2010 ? 'sf1' : 'dhc');

// ------------------------------------------------------------------ pure helpers
/** race of a group-quarters / iteration table from its description (04_census_decennial_gq.py race_of) */
export function raceOf(desc) {
  const d = String(desc).toUpperCase();
  if (d.includes('NOT HISPANIC') && d.includes('WHITE')) return 'white_nh';
  if (d.includes('HISPANIC')) return 'hispanic';
  for (const [k, v] of [['WHITE ALONE', 'white'], ['BLACK', 'black'], ['AMERICAN INDIAN', 'aian'], ['ASIAN', 'asian'], ['NATIVE HAWAIIAN', 'nhpi'], ['SOME OTHER', 'other'], ['TWO OR MORE', 'multiracial']]) if (d.includes(k)) return v;
  return null;
}

/** group-quarters line selection by label (04_census_decennial_gq.py). labels: { varName: label }. -> { tot, corr, juv, inst } variable names */
export function gqLines(year, labels) {
  const E = Object.entries(labels).map(([k, v]) => [k, String(v).trim()]);
  const pick = (f) => E.filter(([, l]) => f(l)).map(([k]) => k);
  if (Number(year) === 2020) {
    return {
      tot: pick((l) => l === '!!Total:'),
      corr: pick((l) => l.includes('Correctional facilities for adults') && l.split('!!').length - 1 === 5),
      juv: pick((l) => l.includes('Juvenile facilities') && l.split('!!').length - 1 === 5),
      inst: pick((l) => l.endsWith('Institutionalized population (101-106, 201-203, 301, 401-405):') && l.split('!!').length - 1 === 4),
    };
  }
  const inInst = (l) => l.startsWith('Total!!Institutionalized population');
  return {
    tot: pick((l) => l === 'Total'),
    corr: pick((l) => inInst(l) && l.includes('Correctional facilities for adults') && l.split('!!').length - 1 === 2),
    juv: pick((l) => inInst(l) && l.includes('Juvenile facilities') && l.split('!!').length - 1 === 2),
    inst: pick((l) => inInst(l) && l.split('!!').length - 1 === 1),
  };
}
/** the generator's variable filter: estimate variables of the table prefix only (no annotation 'NA', 'EA', 'MA' or 'ERR' companions) */
export const gqLabelFilter = (labels, vpre) => Object.fromEntries(Object.entries(labels).filter(([k]) => k.startsWith(vpre) && !/(?:A|EA|MA|ERR)$/.test(k) && (k.endsWith('N') || /^\d+$/.test(k.slice(vpre.length)))));
const gqLayoutOk = (year, ln) => (Number(year) === 2020 ? ln.tot.length === 1 && ln.corr.length === 6 && ln.inst.length === 6 : ln.tot.length === 1 && ln.corr.length === 1 && ln.inst.length === 1);

const normLabel = (label) => String(label).replace(/^\s*!!/, '').replace(/^Estimate!!/, '').split('!!').map((s) => s.replace(/:$/, '').replace(/\s+/g, ' ').trim()).join('!!');
const NUM_RX = /^(?:PCT|P|H)\d+[A-Z]*?_?(\d{3})N?$/;
/** { byPath: Map(path -> line number), byNum } from { varName: label } */
export function layoutFrom(labels) {
  const byPath = new Map(), byNum = new Map();
  for (const [n, l] of Object.entries(labels)) {
    const m = n.match(NUM_RX);
    if (!m || /NA$/.test(n)) continue;
    const num = Number(m[1]); const p = normLabel(l);
    if (!byPath.has(p)) byPath.set(p, num);
    byNum.set(num, p);
  }
  return { byPath, byNum };
}
/** items: [string | string[]]; each item resolves to the first present alternative; null when any item is absent in this vintage's layout */
export function resolvePaths(lay, items) {
  const nums = [];
  for (const it of items) {
    const alts = Array.isArray(it) ? it : [it];
    const hit = alts.map((p) => lay.byPath.get(p)).find((n) => n !== undefined);
    if (hit === undefined) return null;
    nums.push(hit);
  }
  return nums;
}
const sumLines = (vars, nums) => { let s = 0; for (const n of nums) { const v = vars[n]; if (v === null || v === undefined) return null; s += v; } return s; };
/** spec { kind: count|median|rate }, r { nums, dens } on { lineNumber: value } -> { value, num, den, suppress } | { zeroDen } | null */
export function evalSpec(spec, r, vars) {
  if (spec.kind === 'count') { const s = sumLines(vars, r.nums); return s === null ? null : { value: s, num: null, den: null, suppress: null }; }
  if (spec.kind === 'median') { const v = vars[r.nums[0]]; return v === null || v === undefined || v <= 0 ? null : { value: v, num: null, den: null, suppress: null }; }
  const N = sumLines(vars, r.nums), D = sumLines(vars, r.dens);
  if (N === null || D === null) return null;
  if (!(D > 0)) return { zeroDen: true };
  return { value: (100 * N) / D, num: N, den: D, suppress: D < 100 ? 'low_n' : null };
}
const numVars = (vars) => { const o = {}; for (const [k, v] of Object.entries(vars)) { const m = k.match(NUM_RX); if (m && !/NA$/.test(k)) o[Number(m[1])] = v; } return o; };

// ------------------------------------------------------------------ live / cached API
const tableOf = (rows) => { if (!rows || rows.length < 1) return []; const [h, ...d] = rows; return d.map((r) => Object.fromEntries(h.map((x, i) => [x, r[i]]))); };
const gidOf = (level, x) => (level === 'state' ? '31' : level === 'county' ? '31' + x.county : level === 'place' ? '31' + x.place : level === 'tract' ? '31' + x.county + x.tract : x['zip code tabulation area']);
const GEO = { state: 'for=state:31', county: 'for=county:*&in=state:31', place: 'for=place:*&in=state:31', tract: 'for=tract:*&in=state:31&in=county:*' };
let zctaList = null;
async function siteZctaList() { if (!zctaList) zctaList = (await import('../../../census-verify/lib/api.mjs')).siteZctas(); return zctaList; }
const numOrNull = (v) => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isNaN(n) || n <= -111111111 ? null : n; };

export function makeApi({ rec } = {}) {
  const get = async (year, url) => {
    const r = await cachedGet({ source: 'census', vintage: String(year), url, keyParam: KEY });
    rec?.noteOrigin('census-decennial', `dec/${dsOf(year)}`, year, r.fetched_at, r.from);
    return r;
  };
  const memo = new Map();
  const once = (k, f) => { if (!memo.has(k)) memo.set(k, f()); return memo.get(k); };
  return {
    clear() { memo.clear(); },
    rows: (year, level, group) => once(`R|${year}|${level}|${group}`, async () => {
      const geo = level === 'zcta' ? `for=zip%20code%20tabulation%20area:${(await siteZctaList()).join(',')}` : GEO[level];
      const r = await get(year, `${API}/${year}/dec/${dsOf(year)}?get=NAME,group(${group})&${geo}`);
      if (r.status === 'missing') return { status: 'missing' };
      if (r.status !== 'ok' || !r.body) return { status: 'unpublished' };
      const rows = new Map();
      for (const x of tableOf(r.body)) {
        const vars = {};
        for (const [k, v] of Object.entries(x)) if (/^[A-Z]+\d+[A-Z]*_?\d{3}N?$/.test(k) && !/NA$/.test(k)) vars[k] = numOrNull(v);
        rows.set(gidOf(level, x), { name: x.NAME, vars });
      }
      return { status: 'ok', rows };
    }),
    labels: (year, group) => once(`L|${year}|${group}`, async () => {
      const r = await get(year, `${API}/${year}/dec/${dsOf(year)}/groups/${group}.json`);
      if (r.status === 'missing') return { status: 'missing' };
      if (r.status !== 'ok' || !r.body || !r.body.variables) return { status: 'unpublished' };
      const labels = {}; for (const [n, v] of Object.entries(r.body.variables)) labels[n] = v.label;
      return { status: 'ok', labels };
    }),
    descriptions: (year, gp) => once(`D|${year}|${gp}`, async () => {
      const r = await get(year, `${API}/${year}/dec/${dsOf(year)}/groups.json`);
      if (r.status !== 'ok' || !r.body || !r.body.groups) return null;
      const m = {}; for (const g of r.body.groups) if (g.name.startsWith(gp) && g.name.length === gp.length + 1) m[g.name.slice(gp.length)] = g.description;
      return m;
    }),
  };
}

// ------------------------------------------------------------------ place bridge
let bridge = null;
const loadBridge = () => bridge ??= new Map(JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, '')).map((p) => [p.city_id, p]));
const shortPlace = (n) => String(n).replace(/, Nebraska$/, '').replace(/ (city|village|town|CDP|borough|municipality)$/i, '');
/** served gid -> the gid the API uses (place: city id -> place fips, with the generators' name fallback) */
function apiGid(level, gid, rowsMaps) {
  if (level !== 'place') return gid;
  const b = loadBridge().get(gid); if (!b) return null;
  if (rowsMaps.some((m) => m && m.has(b.place_fips))) return b.place_fips;
  const first = rowsMaps.find((m) => m && m.size);
  if (first) { const hits = [...first].filter(([, r]) => shortPlace(r.name) === b.name).map(([g]) => g); if (hits.length === 1) return hits[0]; }
  return b.place_fips;
}

// ------------------------------------------------------------------ families
const GQ_POP = {
  2010: { groups: ['P1', 'P3', 'P5'], vars: { white: 'P003002', black: 'P003003', aian: 'P003004', asian: 'P003005', nhpi: 'P003006', other: 'P003007', multiracial: 'P003008', hispanic: 'P005010', white_nh: 'P005003', all: 'P001001' }, gp: 'PCT20', vp: 'PCT020', allG: 'PCT20', allV: 'PCT020' },
  2020: { groups: ['P1', 'P8', 'P9'], vars: { white: 'P8_003N', black: 'P8_004N', aian: 'P8_005N', asian: 'P8_006N', nhpi: 'P8_007N', other: 'P8_008N', multiracial: 'P8_009N', hispanic: 'P9_002N', white_nh: 'P9_005N', all: 'P1_001N' }, gp: 'PCT18', vp: 'PCT18', allG: 'PCT19', allV: 'PCT19' },
};
const GQ_FIELD = { nea_cj_gq_adult_correctional: 'corr', nea_cj_gq_juvenile_facility: 'juv', nea_cj_gq_institutionalized: 'inst' };
const gqParse = (id) => { const m = id.match(/^(nea_cj_gq_[a-z_]+?)_(count|per100k)$/); return m && GQ_FIELD[m[1]] ? { field: GQ_FIELD[m[1]], kind: m[2] } : null; };
const DHC_LETTER = { all: 'H4', white: 'H4I', black: 'H4J', aian: 'H4K', asian: 'H4L', nhpi: 'H4M', other: 'H4N', multiracial: 'H4O', hispanic: 'H4H' };
const DHC_ALT = { white: ['H4A'], black: ['H4B'], aian: ['H4C'], asian: ['H4D'], nhpi: ['H4E'], other: ['H4F'], multiracial: ['H4G'] };   // race-alone-any-origin iterations (precision/pull_dec_dhc.mjs), diagnosis only
const r1 = (x) => Math.round(x * 10) / 10;

let CEN = null;   // cen_* specs declared by the generator (SPECS of pull_census.mjs), loaded once
async function cenSpecs() { if (!CEN) CEN = (await import('../../../../data-pull/demographics/pull_census.mjs')).SPECS; return CEN; }
// the ZCTA-only dec_pl94171_* specs of the same file belong to the PL 94-171 family (censusds.mjs) and are not claimed here
export function ownedIds(specs) { return [...new Set(specs.filter((s) => !s.noMeta && !s.onlyGeo).map((s) => s.id))]; }

function emit({ rec, id, level, year, r, origin, decimals, request, diag }) {
  const res = compareCell({ served: { value: r.value, suppressed: r.s > 0, reason: r.why, moe: null, decimals }, origin });
  rec.cell({ id, level, year, gid: r.gid, race: r.race, served: r, res, origin, request, diag: res.status === STATUS.MISMATCH ? diag : null });
  return res;
}
const mkOrigin = (value, o = {}) => ({ found: value !== null && value !== undefined, value: value ?? null, moe: null, directlyPublished: !o.transform, transform: o.transform || null, suppressByRule: o.suppress || null });
const unv = (rec, id, level, year, rows, reason) => { for (const r of rows) rec.unverifiableCell({ id, level, year, served: r, reason }); };
const stat = (xs) => (xs.some((x) => x.status === 'missing') ? 'missing' : xs.some((x) => x.status !== 'ok') ? 'unpublished' : 'ok');

/** group quarters: every served nea_cj_gq_* row of one (level, year) */
async function verifyGq({ api, rec, level, year, groups, meta }) {
  const cfg = GQ_POP[year];
  const all = groups.flatMap((g) => g.rows.map((r) => ({ id: g.id, r })));
  if (!cfg) { for (const g of groups) unv(rec, g.id, level, year, g.rows, 'no_origin_rule_for_cell'); return; }
  const desc = await api.descriptions(year, cfg.gp);
  if (!desc) { for (const g of groups) unv(rec, g.id, level, year, g.rows, 'origin_not_published'); return; }
  const lmap = { '': 'all' }; for (const [L, d] of Object.entries(desc)) lmap[L] = raceOf(d);
  const data = {};   // race -> gid -> { tot, corr, juv, inst }
  const badRace = new Set(); let miss = false, unpub = false;
  for (const [L, race] of Object.entries(lmap)) {
    if (!race) continue;
    const grp = L ? cfg.gp + L : cfg.allG, vpre = L ? cfg.vp + L : cfg.allV;
    const [lab, rows] = await Promise.all([api.labels(year, grp), api.rows(year, level, grp)]);
    const st = stat([lab, rows]); if (st === 'missing') { miss = true; continue; } if (st !== 'ok') { unpub = true; continue; }
    const ln = gqLines(year, gqLabelFilter(lab.labels, vpre));
    if (!gqLayoutOk(year, ln)) { badRace.add(race); continue; }   // the generator stops on a layout change; here the race's cells are not comparable
    const m = (data[race] ??= new Map());
    for (const [gid, row] of rows.rows) { const s = (names) => { let t = 0; for (const n of names) { const v = row.vars[n]; if (v === null || v === undefined) return null; t += v; } return t; }; m.set(gid, { tot: s(ln.tot), corr: s(ln.corr), juv: s(ln.juv), inst: s(ln.inst) }); }
  }
  const pop = {};   // varName -> Map(gid -> number)
  for (const g of cfg.groups) {
    const rows = await api.rows(year, level, g);
    if (rows.status === 'missing') { miss = true; continue; } if (rows.status !== 'ok') { unpub = true; continue; }
    for (const [gid, row] of rows.rows) for (const [k, v] of Object.entries(row.vars)) (pop[k] ??= new Map()).set(gid, v);
  }
  const placeMaps = level === 'place' ? Object.values(data) : [];
  for (const { id, r } of all) {
    const p = gqParse(id);
    if (!p) { rec.unverifiableCell({ id, level, year, served: r, reason: 'no_origin_rule_for_cell' }); continue; }
    const key = r.race === 'white' ? 'white_nh' : r.race;
    if (miss && !data[key]) { rec.unverifiableCell({ id, level, year, served: r, reason: 'cache_miss_offline' }); continue; }
    if (!data[key] || badRace.has(key)) { rec.unverifiableCell({ id, level, year, served: r, reason: unpub ? 'origin_not_published' : 'no_origin_rule_for_cell' }); continue; }
    const gid = apiGid(level, r.gid, level === 'place' ? [...placeMaps] : []);
    const x = gid ? data[key].get(gid) : null;
    const n = x ? x[p.field] : null;
    const decimals = meta.get(id)?.decimals ?? null;
    const req = `api.census.gov/data/${year}/dec/${dsOf(year)} group(${year === 2010 ? 'PCT20' : 'PCT18'}[A-I]) level=${level} geo=${gid} race=${r.race}`;
    if (p.kind === 'count') { emit({ rec, id, level, year, r, origin: mkOrigin(n, { transform: null }), decimals, request: req, diag: { root_cause: n === null ? 'value_without_origin_estimate' : 'count_differs_from_published_lines', severity: null, note: '' } }); continue; }
    const popVar = cfg.vars[key]; const pv = gid && pop[popVar] ? pop[popVar].get(gid) ?? null : null;
    if (n === null || pv === null || pv === undefined) { emit({ rec, id, level, year, r, origin: mkOrigin(null), decimals, request: req, diag: { root_cause: 'value_without_origin_estimate', severity: null, note: 'race population missing' } }); continue; }
    const low = pv < 100 || pv === 0;
    emit({ rec, id, level, year, r, origin: pv === 0 ? mkOrigin(null) : mkOrigin((n / pv) * 1e5, { transform: 'count_per_100k_race_pop', suppress: low ? 'low_n' : null }), decimals, request: req + ` pop=${popVar}`, diag: { root_cause: 'rate_differs_from_count_over_population', severity: null, note: '' } });
  }
}

/** DHC tenure H4: households and homeownership rate by race of householder, 2020 */
async function verifyDhc({ api, rec, level, year, groups, meta }) {
  if (Number(year) !== 2020) { for (const g of groups) unv(rec, g.id, level, year, g.rows, 'no_origin_rule_for_cell'); return; }
  const data = {};
  const need = [...new Set(groups.flatMap((g) => g.rows.map((r) => DHC_LETTER[r.race]).filter(Boolean)))];
  let miss = false, unpub = false;
  for (const L of need) {
    const rows = await api.rows(year, level, L);
    if (rows.status === 'missing') { miss = true; continue; } if (rows.status !== 'ok') { unpub = true; continue; }
    const m = new Map(); for (const [gid, row] of rows.rows) m.set(gid, { name: row.name, t: row.vars[L + '_001N'], o1: row.vars[L + '_002N'], o2: row.vars[L + '_003N'] });
    data[L] = m;
  }
  for (const g of groups) for (const r of g.rows) {
    const L = DHC_LETTER[r.race];
    if (!L) { rec.unverifiableCell({ id: g.id, level, year, served: r, reason: 'no_origin_rule_for_cell' }); continue; }
    if (!data[L]) { rec.unverifiableCell({ id: g.id, level, year, served: r, reason: miss ? 'cache_miss_offline' : unpub ? 'origin_not_published' : 'no_origin_rule_for_cell' }); continue; }
    const gid = apiGid(level, r.gid, level === 'place' ? [data[L]] : []);
    const x = gid ? data[L].get(gid) : null;
    const decimals = meta.get(g.id)?.decimals ?? null;
    const req = `api.census.gov/data/2020/dec/dhc group(${L}) level=${level} geo=${gid} race=${r.race}`;
    let origin;
    if (g.id === 'dec_dhc2020_households') origin = mkOrigin(x && x.t !== null && x.t !== undefined ? x.t : null);
    else if (!x || x.t === null || x.t === undefined || !(x.t > 0) || x.o1 === null || x.o2 === null) origin = mkOrigin(null);
    else origin = mkOrigin((100 * (x.o1 + x.o2)) / x.t, { transform: 'share_pct_owner_occupied_over_occupied', suppress: x.t < 100 ? 'low_n' : null });
    // diagnosis for a mismatch: the race-alone-any-origin iteration of the same table (alternative race basis)
    let diag = { root_cause: 'value_differs', severity: null, note: '' };
    const res0 = compareCell({ served: { value: r.value, suppressed: r.s > 0, reason: r.why, moe: null, decimals }, origin });
    if (res0.status === STATUS.MISMATCH && DHC_ALT[r.race] && typeof r.value === 'number') {
      for (const A of DHC_ALT[r.race]) { const alt = await api.rows(year, level, A); const ax = alt.status === 'ok' ? alt.rows.get(gid) : null; if (!ax) continue; const t = ax.vars[A + '_001N'], o1 = ax.vars[A + '_002N'], o2 = ax.vars[A + '_003N']; const v = g.id === 'dec_dhc2020_households' ? t : t > 0 ? (100 * (o1 + o2)) / t : null; if (v !== null && v !== undefined && Math.abs(v - r.value) <= 0.0051) diag = { root_cause: `matches_race_alone_any_origin_iteration_${A}`, severity: null, note: 'served value follows the any-origin iteration, the generator documents non-Hispanic' }; }
    }
    emit({ rec, id: g.id, level, year, r, origin, decimals, request: req, diag });
  }
}

/** cen_*: label-path specs of pull_census.mjs */
async function verifyCen({ api, rec, level, year, groups, meta, specs }) {
  const yr = Number(year);
  const specFor = (id, race) => specs.find((s) => s.id === id && (s.raceGroup ?? 'all') === race && (!s.onlyGeo || s.onlyGeo === level) && (!s.perYear || s.perYear[yr]));
  const layCache = new Map(), rowCache = new Map();
  const lay = async (tb) => { if (!layCache.has(tb)) { const l = await api.labels(yr, tb); layCache.set(tb, l.status === 'ok' ? { ok: true, lay: layoutFrom(l.labels) } : { ok: false, status: l.status }); } return layCache.get(tb); };
  const rowsOf = async (tb) => { if (!rowCache.has(tb)) rowCache.set(tb, await api.rows(yr, level, tb)); return rowCache.get(tb); };
  for (const g of groups) {
    for (const r of g.rows) {
      const s = specFor(g.id, r.race);
      if (!s) { rec.unverifiableCell({ id: g.id, level, year, served: r, reason: 'no_origin_rule_for_cell' }); continue; }
      const tb = s.tables?.[yr] ?? s.table;
      const L = await lay(tb), R = await rowsOf(tb);
      if (L.status === 'missing' || R.status === 'missing') { rec.unverifiableCell({ id: g.id, level, year, served: r, reason: 'cache_miss_offline' }); continue; }
      if (!L.ok || R.status !== 'ok') { rec.unverifiableCell({ id: g.id, level, year, served: r, reason: 'origin_not_published' }); continue; }
      const nums = resolvePaths(L.lay, s.kind === 'rate' ? (s.perYear ? s.perYear[yr] : s.num) : (s.paths ?? [s.path]));
      let dens = s.kind === 'rate' ? (s.denFrom ? [] : resolvePaths(L.lay, s.den)) : null;
      let denRows = null;
      if (s.denFrom) {
        const L2 = await lay(s.denFrom.table), R2 = await rowsOf(s.denFrom.table);
        if (L2.status === 'missing' || R2.status === 'missing') { rec.unverifiableCell({ id: g.id, level, year, served: r, reason: 'cache_miss_offline' }); continue; }
        const n2 = L2.ok && R2.status === 'ok' ? resolvePaths(L2.lay, [[s.denFrom.path]]) : null;
        if (!n2) { rec.unverifiableCell({ id: g.id, level, year, served: r, reason: 'no_origin_rule_for_cell' }); continue; }
        dens = n2.map((x) => 1000 + x); denRows = R2.rows;
      }
      if (!nums || (s.kind === 'rate' && dens === null)) { rec.unverifiableCell({ id: g.id, level, year, served: r, reason: 'no_origin_rule_for_cell' }); continue; }
      const gid = apiGid(level, r.gid, level === 'place' ? [R.rows] : []);
      const row = gid ? R.rows.get(gid) : null;
      let res = null;
      if (row) {
        let vars = numVars(row.vars);
        if (denRows) { const d = denRows.get(gid); vars = d ? { ...vars, ...Object.fromEntries(Object.entries(numVars(d.vars)).map(([k, v]) => [1000 + Number(k), v])) } : null; }
        if (vars) res = evalSpec(s, { nums, dens }, vars);
      }
      const decimals = meta.get(g.id)?.decimals ?? null;
      const req = `api.census.gov/data/${year}/dec/${dsOf(year)} group(${tb}) level=${level} geo=${gid} race=${r.race}`;
      const found = res && !res.zeroDen && typeof res.value === 'number';
      const direct = s.kind === 'median' || (s.kind === 'count' && nums.length === 1);
      const origin = found ? mkOrigin(res.value, { transform: direct ? null : s.kind === 'count' ? 'sum_of_published_lines' : 'share_pct_num_over_den', suppress: res.suppress }) : mkOrigin(null);
      emit({ rec, id: g.id, level, year, r, origin, decimals, request: req, diag: { root_cause: found ? 'value_differs' : 'value_without_origin_estimate', severity: null, note: '' } });
    }
  }
}

/**
 * served = [{ id, level, year, rows: [{ gid, race, value, s, why, moe }] }] (all of ONE level and year); api as makeApi(); specs = cen specs (loaded when omitted).
 * meta: Map(id -> { decimals }).
 */
export async function verifyServed({ served, api, rec, meta = new Map(), specs = null }) {
  const gq = [], dhc = [], cen = [];
  for (const g of served) (g.id.startsWith('nea_cj_gq_') ? gq : g.id.startsWith('dec_dhc2020_') ? dhc : cen).push(g);
  const by = (arr) => { const m = new Map(); for (const g of arr) { const k = g.level + '|' + g.year; (m.get(k) ?? m.set(k, []).get(k)).push(g); } return m; };
  for (const [k, groups] of by(gq)) { const [level, year] = k.split('|'); await verifyGq({ api, rec, level, year: Number(year), groups, meta }); }
  for (const [k, groups] of by(dhc)) { const [level, year] = k.split('|'); await verifyDhc({ api, rec, level, year, groups, meta }); }
  if (cen.length) { const sp = specs ?? await cenSpecs(); for (const [k, groups] of by(cen)) { const [level, year] = k.split('|'); await verifyCen({ api, rec, level, year, groups, meta, specs: sp }); } }
}

export const GQ_IDS = Object.keys(GQ_FIELD).flatMap((b) => [b + '_count', b + '_per100k']);
export const DHC_IDS = ['dec_dhc2020_households', 'dec_dhc2020_homeownership_rate'];
export async function decennialSeriesIds() { return [...GQ_IDS, ...DHC_IDS, ...ownedIds(await cenSpecs())]; }
