// source-verify / lib / backends / acs.mjs
// ACS 5-year / 1-year backend. For every (level, vintage, table) it pulls the Census API group() responses ONCE (E, M, EA of every line),
// re-derives each served cell from the declared spec (numerator / denominator lines, medians, ratios, race-iteration tables B..I, all-race = sum
// of A..G or the all-race base table), and compares with compareCell(). Reuses census-verify's pure helpers (eval, resolveSpec, classify) so
// the arithmetic is the same one that already agreed with 18.5M comparisons; the HTTP layer is source-verify's cache (offline-capable).
import fs from 'node:fs';
import path from 'node:path';
import { cachedGet } from '../cache.mjs';
import { compareCell, STATUS } from '../compare.mjs';
import { ROOT } from '../paths.mjs';
import { evaluate, sumVars, linesOf, cell } from '../arith.mjs';
import { resolveSpec, resolveItems, hintFailures, siteZctas, geoIdOf, normLabel } from '../../../census-verify/lib/api.mjs';
import { RACE_TO_LETTER, LETTER_TO_RACE } from '../../../census-verify/lib/specs.mjs';
import { classify } from '../../../census-verify/lib/classify.mjs';

export const API = 'https://api.census.gov/data';
const KEY = { name: 'key', env: 'CENSUS_API_KEY' };
const mem = new Map();
export const clearMem = () => mem.clear();

const tableOf = (rows) => { if (!rows || rows.length < 1) return []; const [h, ...d] = rows; return d.map((r) => Object.fromEntries(h.map((x, i) => [x, r[i]]))); };

async function get(year, survey, url, rec) {
  const r = await cachedGet({ source: 'census', vintage: String(year), url, keyParam: KEY });
  if (rec) rec.noteOrigin('census-acs', survey, year, r.fetched_at, r.from);
  return r;
}

/** { status:'ok', labels } | { status:'unpublished'|'missing' } */
export async function groupLabels(year, survey, group, rec) {
  const k = `L|${year}|${survey}|${group}`;
  if (mem.has(k)) return mem.get(k);
  const r = await get(year, survey, `${API}/${year}/acs/${survey}/groups/${group}.json`, rec);
  let out;
  if (r.status === 'missing') out = { status: 'missing' };
  else if (r.status !== 'ok' || !r.body || !r.body.variables) out = { status: 'unpublished' };
  else {
    const labels = {};
    for (const [n, v] of Object.entries(r.body.variables)) { const m = n.match(/_(\d{3})E$/); if (m) labels[Number(m[1])] = normLabel(v.label); }
    out = { status: 'ok', labels };
  }
  mem.set(k, out);
  return out;
}

function geoQuery(level, year, zcta) {
  switch (level) {
    case 'state': return 'for=state:31';
    case 'county': return 'for=county:*&in=state:31';
    case 'place': return 'for=place:*&in=state:31';
    case 'tract': return 'for=tract:*&in=state:31&in=county:*';
    case 'zcta': return year <= 2019 ? 'for=zip%20code%20tabulation%20area:*&in=state:31' : `for=zip%20code%20tabulation%20area:${zcta.join(',')}`;
    default: throw new Error('level ' + level);
  }
}

/** { status:'ok', rows: Map(gid -> {name, vars}) } | { status:'unpublished'|'missing' } */
export async function pullGroup(year, survey, group, level, rec) {
  const k = `G|${year}|${survey}|${group}|${level}`;
  if (mem.has(k)) return mem.get(k);
  const zcta = level === 'zcta' ? siteZctas() : null;
  const url = `${API}/${year}/acs/${survey}?get=NAME,group(${group})&${geoQuery(level, year, zcta)}`;
  const r = await get(year, survey, url, rec);
  let res;
  if (r.status === 'missing') res = { status: 'missing' };
  else if (r.status !== 'ok' || !r.body) res = { status: 'unpublished' };
  else {
    const rows = new Map();
    for (const recd of tableOf(r.body)) {
      const gid = geoIdOf(recd, level);
      const vars = {};
      for (const [kk, v] of Object.entries(recd)) {
        const m = kk.match(/^[A-Z]\d{5}[A-I]?_(\d{3})(EA|E|M)$/);
        if (!m) continue;
        const n = Number(m[1]);
        const o = (vars[n] ??= {});
        if (m[2] === 'EA') { if (v !== null && v !== '') o.EA = String(v); continue; }
        const c = cell(v);
        o[m[2]] = c.v;
        if (c.sentinel) o[m[2] + 'sentinel'] = c.code;
      }
      rows.set(gid, { name: recd.NAME, vars });
    }
    res = { status: 'ok', rows };
  }
  mem.set(k, res);
  return res;
}

const EMPTY = new Map();
const rowsOf = (g) => (g && g.status === 'ok' ? g.rows : EMPTY);

/** resolve a manifest spec against one vintage's labels (adds: median line by label regex, base-table line lists in baseMap) */
/**
 * Path selector { path: [rx, rx, ...], n } of the workforce pull (workforce_jobs/acs/specs.py): matches the lines whose label path (after 'Total', lower-cased) has exactly
 * len(path) segments, each matching its regex, and exactly n lines must match (otherwise the vintage "fails loudly" in the generator, here: no origin rule). Expanded to line numbers.
 */
function expandPathItems(items, labels) {
  if (!items) return items;
  const out = [];
  for (const it of items) {
    if (typeof it === 'number' || !it.path) { out.push(it); continue; }
    const hits = [];
    for (const [n, l] of Object.entries(labels)) {
      const segs = String(l).toLowerCase().split('|');
      if (segs[0] === 'total') segs.shift();
      if (segs.length === it.path.length && it.path.every((rx, i) => new RegExp(rx).test(segs[i]))) hits.push(Number(n));
    }
    if (hits.length !== it.n) return null;
    out.push(...hits);
  }
  return out;
}
function expandSpecPaths(spec0, labels) {
  const o = { ...spec0 };
  for (const k of ['num', 'den', 'denMinus', 'vars']) if (spec0[k]) { o[k] = expandPathItems(spec0[k], labels); if (!o[k]) return null; }
  return o;
}

function itemCountsOk(spec0, labels) {
  // an item { rx, n } must match exactly n lines of this vintage (the generator's own guard: a layout change fails the vintage loudly instead of silently shifting a cell)
  for (const key of ['num', 'den', 'denMinus', 'vars']) for (const it of spec0[key] || []) {
    if (typeof it === 'number' || it.n === undefined) continue;
    const rx = new RegExp(it.rx, 'i');
    if (Object.values(labels).filter((l) => rx.test(l)).length !== it.n) return false;
  }
  return true;
}

function resolveSV(spec00, labels, baseLabels, denLabels, year) {
  if (spec00.linesByYear) {   // the generator's own predicate code already resolved the lines of every vintage (lib/recipes/resolve.mjs): use them, a vintage it skipped has no rule
    const l = spec00.linesByYear[String(year)];
    if (!l) return null;
    return { ...spec00, ...l, denMinus: l.denMinus || [] };
  }
  const spec0 = expandSpecPaths(spec00, labels);
  if (!spec0) return null;
  const spec = resolveSpec(spec0, labels);
  if (!spec) return null;
  if (!itemCountsOk(spec0, labels)) return null;
  if (spec0.denFrom) {   // denominator read from ANOTHER table: its lines are looked up in that table's labels and shifted by 1000 so they cannot collide with the numerator table's lines
    const hit = denLabels ? resolveItems(spec0.denFrom.items, denLabels) : null;
    if (!hit || !itemCountsOk({ den: spec0.denFrom.items }, denLabels)) return null;
    spec.den = hit.map((n) => n + 1000);
  }
  if (spec0.kind === 'median' && spec0.varRx) {
    const hit = resolveItems([spec0.varRx], labels);
    if (!hit || hit.length !== 1) return null;
    spec.var = hit[0];
  }
  if (spec0.baseMap) {
    const bl = baseLabels || labels;
    const bm = {};
    for (const k of ['num', 'den', 'denMinus', 'vars']) if (spec0.baseMap[k]) { const r = resolveItems(spec0.baseMap[k], bl); if (!r) { spec._baseMap = null; return spec; } bm[k] = r; }
    spec._baseMap = bm;
  }
  return spec;
}

/** all-race candidate 1: sum of the race-alone tables A..G (a partition; H and I overlap and are never summed) */
function truthSum(spec, gid, groups) {
  const recs = 'ABCDEFG'.split('').map((L) => rowsOf(groups[L]).get(gid)?.vars);
  const lines = linesOf(spec);
  if (!recs.every(Boolean)) return null;
  const sv = sumVars(recs, lines);
  return lines.every((n) => sv[n] && sv[n].E !== null) ? { vars: sv, source: 'sumAG' } : null;
}
/** all-race candidate 2: the PUBLISHED all-race base table (same layout, or the spec's own base-table line list) */
function truthBase(spec, gid, groups, ctx) {
  const b = rowsOf(groups.base).get(gid);
  if (!b) return null;
  if (spec._baseMap) return { vars: b.vars, source: 'base_map', specOverride: spec.kind === 'count' ? { ...spec, vars: spec._baseMap.vars } : { ...spec, num: spec._baseMap.num, den: spec._baseMap.den, denMinus: spec._baseMap.denMinus || [] } };
  if (ctx.baseCompat && ctx.baseCompat(spec)) return { vars: b.vars, source: 'base_fallback' };
  return null;
}

function truthVars(spec, race, gid, groups, ctx) {
  if (spec.raceGroup) { const b = rowsOf(groups.base).get(gid); return race === spec.raceGroup && b ? { vars: b.vars, source: 'base' } : null; }   // one race read from a single base table (e.g. B03002 partition)
  if (race === 'all') {
    if (spec.mode === 'all') return rowsOf(groups.base).get(gid) ? { vars: groups.base.rows.get(gid).vars, source: 'base' } : null;
    if (spec.allTable && rowsOf(groups.allBase).get(gid)) return { vars: groups.allBase.rows.get(gid).vars, source: 'allBase' };
    if (spec.kind === 'median') return rowsOf(groups.base).get(gid) ? { vars: groups.base.rows.get(gid).vars, source: 'base' } : null;
    const recs = 'ABCDEFG'.split('').map((L) => rowsOf(groups[L]).get(gid)?.vars);
    const lines = linesOf(spec);
    if (recs.every(Boolean)) {
      const sv = sumVars(recs, lines);
      if (lines.every((n) => sv[n] && sv[n].E !== null)) return { vars: sv, source: 'sumAG' };
    }
    const b = rowsOf(groups.base).get(gid);
    if (!b) return null;
    if (spec._baseMap) return { vars: b.vars, source: 'base_map', specOverride: spec.kind === 'count' ? { ...spec, vars: spec._baseMap.vars } : { ...spec, num: spec._baseMap.num, den: spec._baseMap.den, denMinus: spec._baseMap.denMinus || [] } };
    if (ctx.baseCompat && ctx.baseCompat(spec)) return { vars: b.vars, source: 'base_fallback' };
    return null;
  }
  const L = (spec.raceLetters && spec.raceLetters[race]) || RACE_TO_LETTER[race];
  if (!L || spec.mode === 'all') return null;
  const r = rowsOf(groups[L]).get(gid);
  return r ? { vars: r.vars, source: L } : null;
}

/** the site's documented small-cell rules: rate denominator < 100 -> low_n; median CV > 0.4 or top/bottom coded -> high_moe */
function suppressRule(spec, res) {
  if (!res) return null;
  if (spec.kind === 'rate') return res.den !== undefined && res.den < (spec.minDen ?? 100) ? 'low_n' : null;
  if (spec.kind === 'median') return res.coded || (res.moe !== null && res.value > 0 && (res.moe / 1.645) / res.value > 0.4 ? 'high_moe' : null);
  return null;
}

function transformFor(spec, source) {
  const t = [];
  if (spec.kind === 'count') { if ((spec.vars || []).length > 1) t.push('sum_of_published_lines'); }
  else if (spec.kind === 'ratio') t.push('ratio_of_published_medians');
  else if (spec.kind !== 'median') t.push('share_pct_num_over_den');
  if (source === 'sumAG') t.push('all_race_sum_of_race_iteration_tables');
  return t.length ? t.join('+') : null;
}

let bridge = null;
function loadBridge() {
  if (bridge) return bridge;
  const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, ''));
  bridge = { byGid: new Map(j.map((p) => [p.city_id, p])) };
  return bridge;
}
const shortPlace = (n) => n.replace(/, Nebraska$/, '').replace(/ (city|village|town|CDP|borough|municipality)$/i, '');
const groupsHaveGid = (groups, gid) => Object.values(groups).some((g) => g && g.status === 'ok' && g.rows.has(gid));
function nameMapFor(groups) {
  const m = new Map();
  const g = Object.values(groups).find((x) => x && x.status === 'ok');
  if (g) for (const [gid, r] of g.rows) { const k = shortPlace(r.name); (m.get(k) ?? m.set(k, []).get(k)).push(gid); }
  return m;
}

/**
 * Verify every served row of the series that this backend owns at one (level, year).
 *   served   Map(indicator_id -> rows)    (census-verify extract format)
 *   specIdx  Map(indicator_id -> specs[]) manifest specs of backend 'acs'
 *   meta     Map(indicator_id -> { decimals })
 */
export async function verifyLevelYear({ level, year, served, specIdx, meta, rec, hintsOut }) {
  const yr0 = Number(String(year).slice(-4));
  const specsFor = (id, race) => {
    // a series may carry several specs of the same mode that differ by vintage window (B27011 age universe, table layout changes): only the spec whose window holds this year can own the row
    const a = (specIdx.get(id) || []).filter((s) => (!s.years || (yr0 >= s.years[0] && yr0 <= s.years[1])) && (!s.levels || s.levels.includes(level)));
    const rg = a.find((s) => s.raceGroup === race);
    if (rg) return rg;
    const n = a.filter((s) => !s.raceGroup);
    if (race === 'all') return n.find((s) => s.mode === 'all' || s.mode === 'sumAG') || n.find((s) => s.mode === 'iter') || null;
    return n.find((s) => s.mode === 'iter') || null;
  };
  const yr = Number(String(year).slice(-4));
  const byTable = new Map();
  const reach = new Set();   // `${id}` of rows we assign below
  for (const [id] of served) for (const s of specIdx.get(id) || []) {
    if (s.levels && !s.levels.includes(level)) continue;
    if (s.years && (yr < s.years[0] || yr > s.years[1])) continue;
    const tk = s.table + '|' + (s.survey || 'acs5');
    const a = byTable.get(tk) ?? []; if (!a.includes(s)) a.push(s); byTable.set(tk, a);
  }
  const owned = new Set();   // row objects assigned to a spec
  for (const [tk, specs] of byTable) {
    const [tableId, survey] = tk.split('|');
    const needIter = specs.some((s) => s.mode === 'iter');
    const needBase = true;
    const letters = needIter || specs.some((s) => s.mode === 'sumAG') ? 'ABCDEFGHI'.split('') : [];
    const groups = {};
    for (const L of letters) groups[L] = await pullGroup(year, survey, tableId + L, level, rec);
    if (needBase) groups.base = await pullGroup(year, survey, tableId, level, rec);
    const allTable = specs.find((s) => s.allTable)?.allTable;
    if (allTable) groups.allBase = await pullGroup(year, survey, allTable, level, rec);
    const denTables = [...new Set(specs.filter((s) => s.denFrom).map((s) => s.denFrom.table))];
    const denG = {}, denL = {};
    for (const dt of denTables) { denG[dt] = await pullGroup(year, survey, dt, level, rec); groups['den:' + dt] = denG[dt]; denL[dt] = await groupLabels(year, survey, dt, rec); }
    let missing = Object.values(groups).some((g) => g.status === 'missing');
    const labelsRes = (await groupLabels(year, survey, needIter ? tableId + 'H' : tableId, rec)).status === 'ok' ? await groupLabels(year, survey, needIter ? tableId + 'H' : tableId, rec)
      : (await groupLabels(year, survey, tableId, rec)).status === 'ok' ? await groupLabels(year, survey, tableId, rec) : await groupLabels(year, survey, tableId + 'B', rec);
    if (labelsRes.status === 'missing') missing = true;
    const labelsBase = labelsRes.status === 'ok' ? labelsRes.labels : null;
    const labelsPlain = needIter ? (await groupLabels(year, survey, tableId, rec)) : null;
    const labelsAll = allTable ? (await groupLabels(year, survey, allTable, rec)) : null;
    const nameMap = level === 'place' ? nameMapFor(groups) : null;
    const ctx = { baseCompat: (sp) => !!labelsPlain && labelsPlain.status === 'ok' && labelsBase && linesOf(sp).every((n) => labelsBase[n] !== undefined && labelsBase[n] === labelsPlain.labels[n]) };

    for (const spec0 of specs) {
      const rows = (served.get(spec0.id) || []).filter((r) => specsFor(spec0.id, r.race) === spec0);
      if (!rows.length) continue;
      const decimals = meta.get(spec0.id)?.decimals ?? null;
      const noGroup = (reason) => { for (const r of rows) { owned.add(r); rec.unverifiableCell({ id: spec0.id, level, year, served: r, reason }); } };
      if (missing) { noGroup('cache_miss_offline'); continue; }
      if (!labelsBase) { noGroup('origin_not_published'); continue; }   // the vintage publishes no metadata for this table: the pipeline's declared origin does not exist there, so the cells cannot be compared (listed, never counted as verified)
      let spec = resolveSV(spec0, labelsBase, labelsPlain && labelsPlain.status === 'ok' ? labelsPlain.labels : null, spec0.denFrom && denL[spec0.denFrom.table] && denL[spec0.denFrom.table].status === 'ok' ? denL[spec0.denFrom.table].labels : null, yr);
      if (!spec) { noGroup('no_origin_rule_for_cell'); continue; }
      if (spec0.allTable && labelsAll && labelsAll.status === 'ok') spec = { ...spec, _allSpec: resolveSpec(spec0, labelsAll.labels) };
      const hf = hintFailures(spec0, labelsBase);
      if (hf.length && hintsOut) hintsOut.push({ id: spec0.id, table: spec0.table, year, failures: hf });
      const req = `api.census.gov/data/${year}/acs/${survey} group(${tableId}${spec0.mode === 'iter' ? '[A-I]' : ''}) level=${level}`;

      for (const r of rows) {
        owned.add(r);
        const race = r.race;
        let gidApi = r.gid;
        if (level === 'place') {
          const b = loadBridge().byGid.get(r.gid);
          if (!b) { rec.unverifiableCell({ id: spec0.id, level, year, served: r, reason: 'no_origin_rule_for_cell' }); continue; }
          gidApi = b.place_fips;
          if (!groupsHaveGid(groups, gidApi)) { const alt = nameMap.get(b.name); if (alt && alt.length === 1) gidApi = alt[0]; }
        }
        if (race !== 'all' && spec0.mode === 'iter' && !((spec0.raceLetters && spec0.raceLetters[race]) || RACE_TO_LETTER[race])) { rec.unverifiableCell({ id: spec0.id, level, year, served: r, reason: 'no_origin_rule_for_cell' }); continue; }
        let tv = truthVars(spec, race, gidApi, groups, ctx);
        if (tv && spec0.denFrom) {   // merge the denominator table's lines (shifted by 1000) into the numerator table's row
          const dr = rowsOf(denG[spec0.denFrom.table]).get(gidApi);
          if (!dr) tv = null;
          else { const merged = { ...tv.vars }; for (const [n, v] of Object.entries(dr.vars)) merged[1000 + Number(n)] = v; tv = { ...tv, vars: merged }; }
        }
        if (!tv && race === 'all' && spec0.mode === 'iter' && typeof r.value === 'number') { rec.unverifiableCell({ id: spec0.id, level, year, served: r, reason: 'all_race_not_derivable' }); continue; }
        let apiRes = null;
        if (tv) {
          const useSpec = tv.specOverride ?? (tv.source === 'allBase' && spec._allSpec ? spec._allSpec : spec);
          apiRes = evaluate(useSpec, tv.vars);
          if (apiRes && apiRes.zeroDen) apiRes = { value: null, zeroDen: true };
        }
        const sentinelApi = !!(tv && !apiRes && linesOf(spec).some((n) => tv.vars[n] && tv.vars[n].Esentinel !== undefined));
        const originVal = apiRes && apiRes.value !== undefined ? apiRes.value : null;
        const sup = suppressRule(spec0, apiRes);
        const origin = { found: originVal !== null, value: originVal, moe: spec0.noMoe ? null : (apiRes?.moe ?? null), moeAlt: spec0.noMoe ? null : (apiRes?.moeAlt ?? null), directlyPublished: !transformFor(tv?.specOverride ?? spec, tv?.source), transform: tv ? transformFor(tv.specOverride ?? spec, tv.source) : null, suppressByRule: sup, sentinel: sentinelApi, kind: spec0.kind };
        const served1 = { value: r.value, suppressed: r.s > 0, reason: r.why, moe: r.moe, decimals };
        let res = compareCell({ served: served1, origin });
        let finalOrigin = origin;
        // all-race: the Census publishes the race-alone tables independently, so their sum can differ from the published all-race base table by a few units.
        // Both are origin values; a served all-race value equal to the OTHER derivation is explained (and says which one).
        if (res.status === STATUS.MISMATCH && race === 'all' && spec0.mode === 'iter' && tv && typeof r.value === 'number') {
          const alt = tv.source === 'sumAG' ? truthBase(spec, gidApi, groups, ctx) : truthSum(spec, gidApi, groups);
          const e = alt ? evaluate(alt.specOverride ?? spec, alt.vars) : null;
          if (e && typeof e.value === 'number') {
            const o2 = { ...origin, found: true, value: e.value, moe: spec0.noMoe ? null : (e.moe ?? null), moeAlt: spec0.noMoe ? null : (e.moeAlt ?? null), directlyPublished: false, transform: (transformFor(alt.specOverride ?? spec, alt.source) || '') + (alt.source === 'sumAG' ? '' : '+all_race_published_base_table') + '+all_race_alt_derivation' };
            const r2 = compareCell({ served: served1, origin: o2 });
            if (r2.status !== STATUS.MISMATCH) { res = r2; finalOrigin = o2; }
          }
        }
        let diag = null;
        if (res.status === STATUS.MISMATCH && originVal !== null && typeof r.value === 'number') {
          const alts = [];
          if (race !== 'all' && spec0.mode === 'iter') for (const L of 'ABCDEFGHI') {
            if (LETTER_TO_RACE[L] === race) continue;
            const r2 = rowsOf(groups[L]).get(gidApi); if (!r2) continue;
            const e2 = evaluate(spec, r2.vars); if (e2 && e2.value !== undefined) alts.push({ label: L === 'A' ? (race === 'white' ? 'white_alone_incl_hispanic' : 'race:white_alone') : `race:${LETTER_TO_RACE[L]}`, value: e2.value });
          }
          const c = classify({ served: { value: r.value, suppressed: r.s > 0, reason: r.why }, api: { value: originVal, moe: origin.moe, den: apiRes?.den ?? null, kind: spec0.kind, coded: apiRes?.coded ?? null, suppressByRule: sup, sentinel: sentinelApi }, alts });
          diag = { root_cause: c.root_cause, severity: c.severity, note: c.note || '' };
        } else if (res.status === STATUS.MISMATCH && !tv) diag = { root_cause: 'served_value_but_origin_group_or_geography_not_published', severity: 'critical', note: '' };
        rec.cell({ id: spec0.id, level, year, gid: r.gid, race, served: r, res, origin: finalOrigin, request: req + ` geo=${gidApi} race=${race}`, diag });
      }
    }
    clearMem();
  }
  // served rows of backend-owned series that no spec/level/year window reaches
  for (const [id, rows] of served) {
    if (!specIdx.has(id)) continue;
    for (const r of rows) if (!owned.has(r)) rec.unverifiableCell({ id, level, year, served: r, reason: 'no_origin_rule_for_cell' });
  }
}
