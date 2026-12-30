// ACS margin-of-error engine for the precision re-pull (work package S1, a2). It re-computes the demographics measures defined in
// scripts/data-pull/demographics/specs/acs_specs.mjs from the Census API (estimate E and margin of error M of every table line) and
// differs from scripts/data-pull/demographics/lib/acs_engine.mjs in ONE respect, the controlled-estimate rule:
//   the Census API publishes M = -555555555 for CONTROLLED estimates (state/county total population, sex and Hispanic-origin totals):
//   "a statistical test for sampling variability is not appropriate" (they are fixed to the Population Estimates Program), i.e. no sampling error.
//   Handbook rule for derived estimates: a controlled component contributes a margin of 0.
//   - some components controlled, the others published  -> moe derived from the published ones (moe_basis handbook_derived, controlled_components listed)
//   - every component controlled (a controlled total itself, or a share of two controlled totals) -> NO margin exists: reason controlled_estimate_no_moe
//   - any other missing margin (-666666666, -222222222, ...) -> not derivable (reason m_unavailable)
// A cell is staged only when the recomputed value (and numerator/denominator where the staged row has them) equals the staged value.
import { getCached, tbl } from './_lib.mjs';

const API = 'https://api.census.gov/data';
const CTRL = -555555555;
const SENT = new Set([-666666666, -999999999, -888888888, -555555555, -333333333, -222222222, -111111111]);
const numOrNull = (x) => { if (x === null || x === undefined || x === '') return null; const n = Number(x); return Number.isNaN(n) || SENT.has(n) || n <= -111111111 ? null : n; };
export const r2 = (x) => (x === null || x === undefined ? null : Math.round(x * 100) / 100);
export const LETTERS = { B: 'black', C: 'aian', D: 'asian', E: 'nhpi', F: 'other', G: 'multiracial', H: 'white', I: 'hispanic' };
export const OUT_LETTERS = ['B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'];
export const SUM_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
export const pulled = { min: null, max: null, urls: new Set() };
function note(res, url) {
  if (res.fetched_at) { if (!pulled.min || res.fetched_at < pulled.min) pulled.min = res.fetched_at; if (!pulled.max || res.fetched_at > pulled.max) pulled.max = res.fetched_at; }
  pulled.urls.add(url);
}

const gcache = new Map();
export async function layout(survey, year, group) {
  const k = `${survey}|${year}|${group}`;
  if (gcache.has('L' + k)) return gcache.get('L' + k);
  const url = `${API}/${year}/acs/${survey}/groups/${group}.json`;
  const r = await getCached(url, { family: 'census-groups', allow404: true });
  let out = null;
  if (r && r.body?.variables) {
    const byPath = new Map(), byNum = new Map();
    for (const [n, v] of Object.entries(r.body.variables)) {
      const m = n.match(/^[BC]\d{5}[A-I]?_(\d{3})E$/);
      if (!m) continue;
      const num = Number(m[1]);
      const p = String(v.label).replace(/^Estimate!!/, '').split('!!').map((s) => s.replace(/:$/, '').replace(/\s+/g, ' ').trim()).join('!!');
      if (!byPath.has(p)) byPath.set(p, num);
      byNum.set(num, p);
    }
    out = { byPath, byNum };
  }
  gcache.set('L' + k, out);
  return out;
}
function geoQuery(geo) {
  if (geo === 'state') return 'for=state:31';
  if (geo === 'county') return 'for=county:*&in=state:31';
  if (geo === 'tract') return 'for=tract:*&in=state:31&in=county:*';
  if (geo === 'place') return 'for=place:*&in=state:31';
  throw new Error('geo ' + geo + ' not handled by the precision ACS engine');
}
const gidOf = (rec, geo) => geo === 'state' ? '31' : geo === 'county' ? '31' + rec.county : geo === 'place' ? '31' + rec.place : '31' + rec.county + rec.tract;
/** group(<G>) at one geography: Map(gid -> {name, vars:{n:{E, M, ctrl, EA}}}) or null. */
export async function fetchGroup(survey, year, geo, group) {
  const k = [survey, year, geo, group].join('|');
  if (gcache.has(k)) return gcache.get(k);
  const url = `${API}/${year}/acs/${survey}?get=NAME,group(${group})&${geoQuery(geo)}`;
  const res = await getCached(url, { family: 'census-acs', keyParam: { name: 'key', env: 'CENSUS_API_KEY' }, allow404: true });
  let out = null;
  if (res) {
    note(res, url);
    out = new Map();
    for (const rec of tbl(res.body)) {
      const vars = {};
      for (const [key, v] of Object.entries(rec)) {
        const m = key.match(/^[BC]\d{5}[A-I]?_(\d{3})(EA|E|M)$/);
        if (!m) continue;
        const n = Number(m[1]);
        const o = (vars[n] ??= {});
        if (m[2] === 'E') o.E = numOrNull(v);
        else if (m[2] === 'M') { o.M = numOrNull(v); o.ctrl = Number(v) === CTRL; o.Mraw = v === null ? null : Number(v); }
      }
      out.set(gidOf(rec, geo), { name: rec.NAME, vars });
    }
  }
  if (gcache.size > 40) gcache.delete(gcache.keys().next().value);
  gcache.set(k, out);
  return out;
}

export { sumVars };
export function resolve(lay, items) {
  const nums = [];
  for (const it of items) {
    const alts = Array.isArray(it) ? it : [it];
    const hit = alts.map((p) => lay.byPath.get(p)).find((n) => n !== undefined);
    if (hit === undefined) return null;
    nums.push(hit);
  }
  return nums;
}

/** Sum of lines. Returns {e, m, ctrl: bool (some controlled), allCtrl, na: bool (a margin is unavailable for another reason)}. */
function sumVars(vars, nums) {
  let e = 0, m2 = 0, zeroMax = 0, anyCtrl = false, allCtrl = true, na = false;
  for (const n of nums) {
    const v = vars[n];
    if (!v || v.E === null || v.E === undefined) return null;
    e += v.E;
    if (v.ctrl) { anyCtrl = true; continue; } // controlled: sampling error 0 (handbook rule), margin not published
    allCtrl = false;
    if (v.M === null || v.M === undefined) { na = true; continue; }
    if (v.E === 0) zeroMax = Math.max(zeroMax, v.M); else m2 += v.M ** 2;
  }
  return { e, m: na ? null : (allCtrl ? null : Math.sqrt(m2 + zeroMax ** 2)), ctrl: anyCtrl, allCtrl, na, lines: nums.length };
}
function mergeSum(list, nums) {
  const tot = {};
  for (const n of nums) {
    let e = 0, m2 = 0, zmax = 0, ok = true, anyCtrl = false, allCtrl = true, na = false;
    for (const rec of list) {
      const v = rec?.vars?.[n];
      if (!v || v.E === null || v.E === undefined) { ok = false; break; }
      e += v.E;
      if (v.ctrl) { anyCtrl = true; continue; }
      allCtrl = false;
      if (v.M === null || v.M === undefined) { na = true; continue; }
      if (v.E === 0) zmax = Math.max(zmax, v.M); else m2 += v.M ** 2;
    }
    tot[n] = ok ? { E: e, M: na || allCtrl ? null : Math.sqrt(m2 + zmax ** 2), ctrl: allCtrl, Mraw: allCtrl ? CTRL : null, partCtrl: anyCtrl } : { E: null, M: null };
  }
  return tot;
}
const ctrlFlag = (s) => (s.allCtrl ? 'all' : s.ctrl ? 'part' : null);
/** Evaluate a resolved spec on a record's vars with the controlled rule. Returns null (no estimate) | {zeroDen} | {value, moe, num, den, basis, controlled, reason}. */
export function evalSpec(kind, r, vars) {
  if (kind === 'count') {
    const s = sumVars(vars, r.nums);
    if (!s) return null;
    if (s.allCtrl) return { value: s.e, moe: null, num: null, den: null, reason: 'controlled_estimate_no_moe', controlled: ['all'] };
    if (s.na) return { value: s.e, moe: null, num: null, den: null, reason: 'm_unavailable' };
    return { value: s.e, moe: s.m, num: null, den: null, basis: s.lines === 1 ? 'published' : 'handbook_derived', controlled: s.ctrl ? ['part'] : [] };
  }
  const N = sumVars(vars, r.nums), Dp = sumVars(vars, r.dens);
  if (!N || !Dp) return null;
  let D = Dp;
  if (r.denMinus?.length) {
    const Dm = sumVars(vars, r.denMinus);
    if (!Dm) return null;
    const allCtrl = Dp.allCtrl && Dm.allCtrl;
    D = { e: Dp.e - Dm.e, m: allCtrl ? null : Math.sqrt((Dp.m ?? 0) ** 2 + (Dm.m ?? 0) ** 2), ctrl: Dp.ctrl || Dm.ctrl, allCtrl, na: Dp.na || Dm.na };
  }
  if (!(D.e > 0)) return { zeroDen: true };
  const ctl = [];
  if (N.ctrl || N.allCtrl) ctl.push('numerator' + (N.allCtrl ? '' : '_part'));
  if (D.ctrl || D.allCtrl) ctl.push('denominator' + (D.allCtrl ? '' : '_part'));
  const value = 100 * N.e / D.e;
  if (N.na || D.na) return { value, moe: null, num: N.e, den: D.e, reason: 'm_unavailable', controlled: ctl };
  if (N.allCtrl && D.allCtrl) return { value, moe: null, num: N.e, den: D.e, reason: 'controlled_estimate_no_moe', controlled: ctl };
  const Nm = N.allCtrl ? 0 : N.m, Dm2 = D.allCtrl ? 0 : D.m;
  let moe;
  if (kind === 'ratio') { const R = N.e / D.e; moe = 100 * Math.sqrt(Nm ** 2 + R ** 2 * Dm2 ** 2) / D.e; }
  else { const p = N.e / D.e; const rad = Nm ** 2 - p ** 2 * Dm2 ** 2; moe = 100 * (rad >= 0 ? Math.sqrt(rad) : Math.sqrt(Nm ** 2 + p ** 2 * Dm2 ** 2)) / D.e; }
  return { value, moe, num: N.e, den: D.e, basis: 'handbook_derived', controlled: ctl };
}

/**
 * Evaluate the specs of ONE table at (survey, geo, year). `want` = Set of spec ids (as served: acs1_ prefix for acs1) to evaluate.
 * Returns Map(`${gid}|${race}|${specServedId}` -> result).
 */
export async function evalTable(survey, tableId, specs, geo, year) {
  const out = new Map();
  const A1 = survey === 'acs1';
  const served = (s) => (A1 ? s.id.replace(/^acs5_/, 'acs1_') : s.id);
  const ck = (s) => (s.raceGroup ? s.id + '|' + s.raceGroup + '|' + s.table : s.id + '|' + s.table);
  const first = specs[0];
  const letters = first.iter ? ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'] : [null];
  const lays = {};
  for (const L of letters) lays[L ?? 'base'] = await layout(survey, year, L ? tableId + L : tableId);
  const baseLay = first.iter ? await layout(survey, year, first.baseTable ?? tableId) : lays.base;
  const probeLay = lays[first.iter ? 'A' : 'base'];
  if (!probeLay) return { out, status: 'group_unavailable' };
  if (first.iter) for (const L of letters) if (!lays[L]) return { out, status: 'group_unavailable' };
  if (first.iter && lays.I && [...probeLay.byPath.entries()].some(([p, n]) => lays.I.byPath.get(p) !== n)) return { out, status: 'iteration_layout_differs' };
  const res = {};
  for (const s of specs) {
    const kind = s.kind;
    const items = kind === 'rate' || kind === 'ratio' ? { nums: resolve(probeLay, s.num), dens: s.denFrom ? [] : resolve(probeLay, s.den), denMinus: s.denMinus ? resolve(probeLay, s.denMinus) : [] } : { nums: resolve(probeLay, s.paths ?? [s.path]) };
    if (s.denFrom && items.dens) {
      const lay2 = await layout(survey, year, s.denFrom.table);
      const n2 = lay2 ? resolve(lay2, [s.denFrom.path]) : null;
      items.dens = n2 ? n2.map((x) => 1000 + x) : null;
    }
    if (!items.nums || items.dens === null || items.denMinus === null) continue;
    const r = { ...items };
    if (first.iter && baseLay) {
      const bs = A1 && s.base ? s.base : s;
      const b = kind === 'rate' || kind === 'ratio' ? { nums: resolve(baseLay, bs.num), dens: resolve(baseLay, bs.den), denMinus: s.denMinus ? resolve(baseLay, s.denMinus) : [] } : { nums: resolve(baseLay, bs.paths ?? [bs.path]) };
      if (b.nums && b.dens !== null && b.denMinus !== null) r.base = b;
    }
    res[ck(s)] = r;
  }
  const live = specs.filter((s) => res[ck(s)]);
  if (!live.length) return { out, status: 'layout_missing' };
  const recs = {};
  for (const L of letters) {
    const d = await fetchGroup(survey, year, geo, L ? tableId + L : tableId);
    if (!d) return { out, status: 'group_unavailable' };
    recs[L ?? 'base'] = d;
  }
  const baseRecs = first.iter ? await fetchGroup(survey, year, geo, first.baseTable ?? tableId) : null;
  const denRecs = {};
  for (const s of live) if (s.denFrom && !denRecs[s.denFrom.table]) denRecs[s.denFrom.table] = await fetchGroup(survey, year, geo, s.denFrom.table);
  const withDen = (s, gid, vars) => { if (!s.denFrom) return vars; const d = denRecs[s.denFrom.table]?.get(gid); if (!d) return null; const o = { ...vars }; for (const [k, v] of Object.entries(d.vars)) o[1000 + Number(k)] = v; return o; };
  const geoIds = [...(first.iter ? recs.A : recs.base).keys()];
  for (const gid of geoIds) {
    for (const s of live) {
      const rr = res[ck(s)];
      const sid = served(s);
      const put = (race, r) => out.set(`${gid}|${race}|${sid}`, r);
      if (first.iter) {
        for (const L of OUT_LETTERS) {
          const rec = recs[L].get(gid);
          if (!rec) continue;
          const v = withDen(s, gid, rec.vars);
          put(LETTERS[L], v ? evalSpec(s.kind, rr, v) : null);
        }
        let o = null;
        const b = baseRecs?.get(gid);
        if (b && rr.base) o = evalSpec(s.kind, rr.base, b.vars);
        if (!(s.kind === 'median' || s.baseOnly) && (!o || (o.zeroDen === undefined && o.value === undefined))) {
          const sumRecs = SUM_LETTERS.map((L) => recs[L].get(gid));
          if (sumRecs.every(Boolean)) {
            const all = [...rr.nums, ...(rr.dens ?? []), ...(rr.denMinus ?? [])];
            o = evalSpec(s.kind, rr, mergeSum(sumRecs, [...new Set(all)]));
          }
        }
        put('all', o);
      } else {
        const rec = recs.base.get(gid);
        const v = rec ? withDen(s, gid, rec.vars) : null;
        put(s.raceGroup ?? 'all', v ? evalSpec(s.kind, rr, v) : null);
      }
    }
  }
  return { out, status: 'ok' };
}
