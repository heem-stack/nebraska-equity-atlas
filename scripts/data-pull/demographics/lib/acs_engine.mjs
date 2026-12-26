// Spec-driven ACS engine for the demographics topic (topic-demographics).
// A spec names its measure by normalized LABEL PATHS (not variable numbers), resolved per vintage from the Census group metadata, so a layout change
// between vintages is detected (path missing -> the cell is reported "not published in this vintage", never mis-mapped).
// Arithmetic with margins of error follows the ACS Handbook ch. 8: sums use root-sum-of-squares (with the Census rule for several zero estimates:
// only the single largest zero-estimate MOE is added), proportions use the derived formula, ratios the ratio formula.
// Output: normalized rows (same shape as the shared HDE pipeline: moe, numerator, denominator, suppressed, suppression_reason, low_reliability).
import fs from 'node:fs';
import path from 'node:path';
import { get, rows as tbl, API, ROOT } from './client.mjs';
import { layout } from './labels.mjs';

export const LETTERS = {
  B: { group: 'black', label: 'Black' }, C: { group: 'aian', label: 'Native American' }, D: { group: 'asian', label: 'Asian American' },
  E: { group: 'nhpi', label: 'Pacific Islander' }, F: { group: 'other', label: 'Other' }, G: { group: 'multiracial', label: 'Mixed/other' },
  H: { group: 'white', label: 'White' }, I: { group: 'hispanic', label: 'Latino' },
};
export const SUM_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
export const OUT_LETTERS = ['B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'];
export const GEOS = ['state', 'county', 'place', 'zcta', 'tract'];
const SENTINELS = new Set([-666666666, -999999999, -888888888, -555555555, -333333333, -222222222, -111111111]);
const num = (x) => { if (x === null || x === undefined || x === '') return null; const n = Number(x); return Number.isNaN(n) || SENTINELS.has(n) || n <= -111111111 ? null : n; };
export const r2 = (x) => (x === null || x === undefined ? null : Math.round(x * 100) / 100);
const shortPlace = (n) => n.replace(/, Nebraska$/, '').replace(/ (city|village|town|CDP|borough|municipality)$/i, '');

// ---------------------------------------------------------------- geography
let _zcta;
function crosswalkZctas() {
  if (_zcta) return _zcta;
  const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_crosswalk.json'), 'utf8').replace(/^\uFEFF/, ''));
  _zcta = new Set(j.filter((r) => r.geography_type === 'zcta').map((r) => r.geography_id));
  return _zcta;
}
const zlist = {};
async function neZctas(survey, year) {
  const k = survey + year; if (zlist[k]) return zlist[k];
  let list;
  if (year <= 2019) {
    list = tbl(await get(`${API}/${year}/acs/${survey}?get=NAME,B01003_001E&for=zip%20code%20tabulation%20area:*&in=state:31`, { allow404: true }) ?? [[], []]).map((r) => r['zip code tabulation area']);
  } else {
    const raw = await get(`${API}/${year}/acs/${survey}?get=NAME,B01003_001E&for=zip%20code%20tabulation%20area:*`, { allow404: true });
    const cw = crosswalkZctas();
    list = raw ? [...new Set(tbl(raw).map((r) => r['zip code tabulation area']).filter((z) => cw.has(z) || /^6[89]/.test(z)))] : [];
  }
  list = list.filter(Boolean).sort();
  return (zlist[k] = list);
}
export async function geoQuery(survey, geo, year) {
  if (geo === 'state') return 'for=state:31';
  if (geo === 'county') return 'for=county:*&in=state:31';
  if (geo === 'place') return 'for=place:*&in=state:31';
  if (geo === 'tract') return 'for=tract:*&in=state:31&in=county:*';
  if (geo === 'zcta') {
    if (year <= 2019) return 'for=zip%20code%20tabulation%20area:*&in=state:31';
    const l = await neZctas(survey, year);
    return l.length ? 'for=zip%20code%20tabulation%20area:' + l.join(',') : null;
  }
  throw new Error('geo ' + geo);
}
const gidOf = (rec, geo) => geo === 'state' ? '31' : geo === 'county' ? '31' + rec.county : geo === 'place' ? '31' + rec.place : geo === 'tract' ? '31' + rec.county + rec.tract : rec['zip code tabulation area'];

const gcache = new Map();
/** Fetch group(<G>) at one geography; Map(gid -> {name, vars:{num:{E,M,EA}}}) or null when the group/geography is not published for that vintage. */
export async function fetchGroup(survey, year, geo, group) {
  const k = [survey, year, geo, group].join('|');
  if (gcache.has(k)) return gcache.get(k);
  const geoq = await geoQuery(survey, geo, year);
  let out = null;
  if (geoq) {
    const raw = await get(`${API}/${year}/acs/${survey}?get=NAME,group(${group})&${geoq}`, { allow404: true });
    if (raw) {
      out = new Map();
      for (const rec of tbl(raw)) {
        const vars = {};
        for (const [key, v] of Object.entries(rec)) {
          const m = key.match(/^[BC]\d{5}[A-I]?_(\d{3})(EA|E|M)$/);
          if (!m) continue;
          if (m[2] === 'EA') { if (v !== null && v !== undefined && v !== '') (vars[Number(m[1])] ??= {}).EA = String(v); continue; }
          (vars[Number(m[1])] ??= {})[m[2]] = num(v);
        }
        out.set(gidOf(rec, geo), { name: rec.NAME, vars });
      }
    }
  }
  // keep only the last few groups in memory (tract/zcta groups are large)
  if (gcache.size > 24) gcache.delete(gcache.keys().next().value);
  gcache.set(k, out);
  return out;
}

// ---------------------------------------------------------------- label paths -> variable numbers
/** A path item is a string or an array of alternative strings (first one present in the vintage wins). */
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

// ---------------------------------------------------------------- arithmetic with margins of error
/** Sum of estimates; Census rule: when several estimates are 0 only the largest zero-estimate MOE is included. */
export function sumComp(vars, nums) {
  let e = 0, m2 = 0, zeroMax = 0, mNull = false;
  for (const n of nums) {
    const v = vars[n];
    if (!v || v.E === null || v.E === undefined) return null;
    e += v.E;
    if (v.M === null || v.M === undefined) mNull = true; // controlled estimate (Census publishes no MOE): the result carries no MOE rather than a false 0
    if (v.E === 0) zeroMax = Math.max(zeroMax, v.M ?? 0); else m2 += (v.M ?? 0) ** 2;
  }
  return { e, m: mNull ? null : Math.sqrt(m2 + zeroMax ** 2) };
}
function mergeSum(list, nums) { // sum a component across several race records
  const tot = {};
  for (const n of nums) {
    let e = 0, m2 = 0, zmax = 0, ok = true, mNull = false;
    for (const rec of list) {
      const v = rec?.vars?.[n];
      if (!v || v.E === null || v.E === undefined) { ok = false; break; }
      if (v.M === null || v.M === undefined) mNull = true;
      e += v.E; if (v.E === 0) zmax = Math.max(zmax, v.M ?? 0); else m2 += (v.M ?? 0) ** 2;
    }
    tot[n] = ok ? { E: e, M: mNull ? null : Math.sqrt(m2 + zmax ** 2) } : { E: null, M: null };
  }
  return tot;
}
/** Evaluate a resolved spec ({kind, nums, dens, denMinus}) on a record's vars. */
export function evalSpec(kind, r, vars) {
  if (kind === 'count') { const s = sumComp(vars, r.nums); return s ? { value: s.e, moe: s.m, num: null, den: null } : null; }
  if (kind === 'median') {
    const v = vars[r.nums[0]];
    if (!v || v.E === null || v.E === undefined || v.E <= 0) return null;
    const coded = typeof v.EA === 'string' && /^[\d,.]+[+-]$/.test(v.EA.trim()) ? (v.EA.trim().endsWith('+') ? 'top_coded' : 'bottom_coded') : null;
    return { value: v.E, moe: v.M ?? null, num: null, den: null, coded };
  }
  const N = sumComp(vars, r.nums), Dp = sumComp(vars, r.dens);
  if (!N || !Dp) return null;
  let D = Dp;
  if (r.denMinus?.length) { const Dm = sumComp(vars, r.denMinus); if (!Dm) return null; D = { e: Dp.e - Dm.e, m: Dp.m === null || Dm.m === null ? null : Math.sqrt(Dp.m ** 2 + Dm.m ** 2) }; }
  if (!(D.e > 0)) return { zeroDen: true };
  if (N.m === null || D.m === null) return { value: kind === 'ratio' ? 100 * N.e / D.e : 100 * N.e / D.e, moe: null, num: N.e, den: D.e }; // controlled estimates: no MOE published
  if (kind === 'ratio') { // N is NOT a subset of D (e.g. dependents per 100 working-age): ratio MOE
    const R = N.e / D.e;
    return { value: 100 * R, moe: 100 * Math.sqrt(N.m ** 2 + R ** 2 * D.m ** 2) / D.e, num: N.e, den: D.e };
  }
  const p = N.e / D.e;                                // proportion: N is a subset of D
  const rad = N.m ** 2 - p ** 2 * D.m ** 2;
  const moeP = (rad >= 0 ? Math.sqrt(rad) : Math.sqrt(N.m ** 2 + p ** 2 * D.m ** 2)) / D.e;
  return { value: 100 * p, moe: 100 * moeP, num: N.e, den: D.e };
}
/** Suppression rules (docs/data-standard.md section 6, same as the shared HDE engine). */
export function suppressionFor(kind, res, spec) {
  if (kind === 'rate' || kind === 'ratio') return res.den < 100 ? 'low_n' : null;
  if (kind === 'median') return res.coded ? res.coded : res.moe !== null && res.value > 0 && (res.moe / 1.645) / res.value > 0.4 ? 'high_moe' : null;
  return null;
}
export function lowReliability(kind, res) {
  if (kind !== 'rate' && kind !== 'ratio') return false;
  if (res.moe === null) return false;
  const se = res.moe / 1.645;
  return res.value > 0 ? se / res.value > 0.4 : res.moe > 40;
}

// ---------------------------------------------------------------- place id bridge
let bridge;
function placeBridge() {
  if (bridge) return bridge;
  const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, ''));
  bridge = new Map(j.map((b) => [b.place_fips, b]));
  return bridge;
}
export const tractBoundaries = (year) => (year <= 2009 ? '2000' : year <= 2019 ? '2010' : '2020');

/**
 * Run all specs of ONE table for (survey, geo, year). Returns { rows, cov } where cov has one entry per spec:
 *   { status: 'ok' | 'group_unavailable' | 'layout_missing' | 'no_all_basis', nRows, zeroDen: {race: n}, suppressed: {reason: n}, allBasis }
 * spec shape: { id, label, table, iter, baseTable?, kind: 'rate'|'ratio'|'count'|'median', paths|num/den/denMinus, unit, decimals }
 */
export async function runTable(survey, tableId, specs, geo, year, droppedPlaces) {
  const first = specs[0];
  const rowsOut = [];
  const cov = {};
  const ck = (s) => (s.raceGroup ? s.id + '|' + s.raceGroup : s.id);
  for (const s of specs) cov[ck(s)] = { status: 'ok', nRows: 0, zeroDen: {}, noEstimate: {}, suppressed: {}, allBasis: null };
  const letters = first.iter ? ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'] : [null];
  // layouts
  const lays = {};
  for (const L of letters) {
    const g = L ? tableId + L : tableId;
    lays[L ?? 'base'] = await layout(survey, year, g);
  }
  const baseLay = first.iter ? await layout(survey, year, first.baseTable ?? tableId) : lays.base;
  const probeLay = lays[first.iter ? 'A' : 'base'];
  if (!probeLay) { for (const s of specs) cov[ck(s)].status = 'group_unavailable'; return { rows: rowsOut, cov }; }
  if (first.iter) for (const L of letters) if (!lays[L]) { for (const s of specs) cov[ck(s)].status = 'group_unavailable'; return { rows: rowsOut, cov }; }
  // race tables must share a layout with iteration A (checked on path sets of I)
  if (first.iter && lays.I && [...probeLay.byPath.entries()].some(([p, n]) => lays.I.byPath.get(p) !== n)) {
    for (const s of specs) cov[ck(s)].status = 'iteration_layout_differs';
    return { rows: rowsOut, cov };
  }
  // resolve every spec
  const res = {};
  for (const s of specs) {
    const lay = probeLay;
    const items = s.kind === 'rate' || s.kind === 'ratio' ? { nums: resolve(lay, s.num), dens: s.denFrom ? [] : resolve(lay, s.den), denMinus: s.denMinus ? resolve(lay, s.denMinus) : [] } : { nums: resolve(lay, s.paths ?? [s.path]) };
    if (s.denFrom && items.dens) { // denominator from ANOTHER table (e.g. total population B01003 for alone-or-in-combination shares)
      const lay2 = await layout(survey, year, s.denFrom.table);
      const n2 = lay2 ? resolve(lay2, [s.denFrom.path]) : null;
      items.dens = n2 ? n2.map((x) => 1000 + x) : null;
    }
    if (!items.nums || (items.dens === null) || (items.denMinus === null)) { cov[ck(s)].status = 'layout_missing'; continue; }
    const r = { ...items };
    // 'all' from the base table when every path resolves there with the SAME path text (labels identical); else sum of race tables A..G
    if (first.iter && baseLay) {
      // ACS 1-year: the A-G sum fails where a race table is not published (small groups), so use the base table's own (finer) line list when the spec provides one
      const bs = survey === 'acs1' && s.base ? s.base : s;
      const b = s.kind === 'rate' || s.kind === 'ratio' ? { nums: resolve(baseLay, bs.num), dens: resolve(baseLay, bs.den), denMinus: s.denMinus ? resolve(baseLay, s.denMinus) : [] } : { nums: resolve(baseLay, bs.paths ?? [bs.path]) };
      if (b.nums && b.dens !== null && b.denMinus !== null) r.base = b;
    }
    res[ck(s)] = r;
  }
  const live = specs.filter((s) => res[ck(s)]);
  if (!live.length) return { rows: rowsOut, cov };
  // data
  const recs = {};
  for (const L of letters) {
    const g = L ? tableId + L : tableId;
    const d = await fetchGroup(survey, year, geo, g);
    if (!d) { for (const s of specs) cov[ck(s)].status = 'group_unavailable'; return { rows: rowsOut, cov }; }
    recs[L ?? 'base'] = d;
  }
  const baseRecs = first.iter ? await fetchGroup(survey, year, geo, first.baseTable ?? tableId) : null;
  const denRecs = {};
  for (const s of live) if (s.denFrom && !denRecs[s.denFrom.table]) { denRecs[s.denFrom.table] = await fetchGroup(survey, year, geo, s.denFrom.table); }
  const withDen = (s, gid, vars) => { if (!s.denFrom) return vars; const d = denRecs[s.denFrom.table]?.get(gid); if (!d) return null; const out = { ...vars }; for (const [k, v] of Object.entries(d.vars)) out[1000 + Number(k)] = v; return out; };
  const geoIds = [...(first.iter ? recs.A : recs.base).keys()];
  const A1 = survey === 'acs1';
  for (const gid of geoIds) {
    const nameFor = (first.iter ? recs.A : recs.base).get(gid).name;
    let geoId = gid, placeFips, vintagePlace;
    if (geo === 'place') {
      const ALIAS = { '3124055': '3124005' };
      placeFips = gid;
      if (ALIAS[gid]) { vintagePlace = gid; geoId = ALIAS[gid]; placeFips = ALIAS[gid]; }
      const b = placeBridge().get(placeFips);
      if (!b) {
        if (year <= 2013 && !A1) { const d = droppedPlaces.get(gid) ?? { place_fips: gid, name: nameFor, years: new Set(), rows: 0 }; d.years.add(year); droppedPlaces.set(gid, d); continue; }
        geoId = 'City:' + shortPlace(nameFor);
      } else geoId = b.city_id;
    }
    const gname = geo === 'state' ? 'Nebraska' : geo === 'place' ? shortPlace(nameFor) : nameFor;
    const mk = (s, raceGroup, raceLabel, r, basis) => {
      const c = cov[ck(s)];
      if (!r) { c.noEstimate[raceGroup] = (c.noEstimate[raceGroup] || 0) + 1; return; }
      if (r.zeroDen) { c.zeroDen[raceGroup] = (c.zeroDen[raceGroup] || 0) + 1; return; }
      const reason = suppressionFor(s.kind, r, s);
      const row = {
        indicator_id: A1 ? s.id.replace(/^acs5_/, 'acs1_') : s.id, indicator: A1 ? s.label + ' (ACS 1-year)' : s.label, domain: 'demographics',
        geography_id: geoId, ...(geo === 'place' ? { place_fips: placeFips } : {}), geography_level: geo,
        ...(geo === 'zcta' ? {} : { geography_name: gname }),
        race_group: raceGroup, raceth_label: raceLabel,
        value: reason ? null : r2(r.value), unit: s.kind === 'rate' ? 'percent' : s.unit, year,
        moe: r.moe === null || r.moe === undefined ? null : r2(r.moe),
      };
      if (r.num !== null && r.num !== undefined) row.numerator = Math.round(r.num);
      if (r.den !== null && r.den !== undefined) row.denominator = Math.round(r.den);
      row.suppressed = !!reason;
      if (reason) { row.suppression_reason = reason; c.suppressed[reason] = (c.suppressed[reason] || 0) + 1; }
      else if (lowReliability(s.kind, r)) row.low_reliability = true;
      if (geo === 'tract') row.tract_boundaries = tractBoundaries(year);
      if (vintagePlace) row.vintage_place_code = vintagePlace;
      row.source = `${A1 ? 'ACS1' : 'ACS5'}-${year}`;
      rowsOut.push(row); c.nRows++;
      if (raceGroup === 'all' && basis) c.allBasis = basis;
    };
    for (const s of live) {
      const rr = res[ck(s)];
      if (first.iter) {
        for (const L of OUT_LETTERS) {
          const rec = recs[L].get(gid);
          if (!rec) continue;
          { const v = withDen(s, gid, rec.vars); mk(s, LETTERS[L].group, LETTERS[L].label, v ? evalSpec(s.kind, rr, v) : null); }
        }
        // 'all'
        let out = null, basis = null;
        if (s.kind === 'median' || s.baseOnly) {
          const b = baseRecs?.get(gid);
          if (b && rr.base) { out = evalSpec(s.kind, rr.base, b.vars); basis = 'base_table'; }
        } else {
          const b = baseRecs?.get(gid);
          if (b && rr.base) { out = evalSpec(s.kind, rr.base, b.vars); basis = 'base_table'; }
          if (!out || out.zeroDen === undefined && out.value === undefined) {
            const sumRecs = SUM_LETTERS.map((L) => recs[L].get(gid));
            if (sumRecs.every(Boolean)) {
              const all = [...rr.nums, ...(rr.dens ?? []), ...(rr.denMinus ?? [])];
              out = evalSpec(s.kind, rr, mergeSum(sumRecs, [...new Set(all)])); basis = 'sum_of_race_tables_A_to_G';
            }
          }
        }
        mk(s, 'all', 'All', out, basis);
      } else {
        const rec = recs.base.get(gid);
        const v = rec ? withDen(s, gid, rec.vars) : null;
        mk(s, s.raceGroup ?? 'all', s.raceLabel ?? 'All', v ? evalSpec(s.kind, rr, v) : null, 'base_table');
      }
    }
  }
  return { rows: rowsOut, cov };
}
