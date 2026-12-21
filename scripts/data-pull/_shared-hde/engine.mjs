// Pull engine: fetch ACS group() tables, compute catalog indicators (with margins of error),
// and write normalized rows to scripts/data-pull/.cache/rows/<TABLE>_<geo>_<year>.json.
// Idempotent: raw responses are cached by census.mjs; row files are overwritten deterministically.
import fs from 'node:fs';
import path from 'node:path';
import { censusGet, table, ROOT } from './census.mjs';
import { CATALOG, LABEL_ASSERTS, LETTERS, SUM_LETTERS, OUT_LETTERS } from './catalog.mjs';
import { META } from './meta.mjs';

export const ROWS_DIR = path.join(ROOT, 'scripts', 'data-pull', '.cache', 'rows');
fs.mkdirSync(ROWS_DIR, { recursive: true });
const API = 'https://api.census.gov/data';
// ACS_SURVEY=acs1 switches the whole engine to ACS 1-year (separate acs1_* indicator ids, row files prefixed A1, state/county/place only). Default acs5.
export const SURVEY = process.env.ACS_SURVEY === 'acs1' ? 'acs1' : 'acs5';
const A1 = SURVEY === 'acs1';
const EXPLICIT_ZERO = /_(b14003_preschool_enrollment_rate_3to4|b25140_(cost_burdened|severe_cost_burdened|renter_cost_burdened|renter_severe_cost_burdened|owner_cost_burdened|owner_severe_cost_burdened)_rate|b28005_children_no_(broadband|computer)_rate)$/;
const rowId = (id) => (A1 ? id.replace(/^acs5_/, 'acs1_') : id);
const rowName = (id) => META[id].name + (A1 ? ' (ACS 1-year)' : '');

const SENTINELS = new Set([-666666666, -999999999, -888888888, -555555555, -333333333, -222222222, -111111111]);
const num = (x) => {
  if (x === null || x === undefined || x === '') return null;
  const n = Number(x);
  if (Number.isNaN(n) || SENTINELS.has(n) || n <= -111111111) return null;
  return n;
};
const pad = (n) => String(n).padStart(3, '0');

// ── ZCTA list (Nebraska) ──────────────────────────────────────────────
let _zctaCrosswalk = null;
function crosswalkZctas() {
  if (_zctaCrosswalk) return _zctaCrosswalk;
  const f = path.join(ROOT, 'public', 'data', 'geo_crosswalk.json');
  const j = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
  _zctaCrosswalk = new Set(j.filter((r) => r.geography_type === 'zcta').map((r) => r.geography_id));
  return _zctaCrosswalk;
}
let _currentZctas = null;
function currentZctas() { // 586 current ZCTAs (geo_zip_crosswalk.json status zcta_current)
  if (_currentZctas) return _currentZctas;
  const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_zip_crosswalk.json'), 'utf8').replace(/^\uFEFF/, ''));
  _currentZctas = j.zips.filter((z) => z.status === 'zcta_current').map((z) => z.zip);
  return _currentZctas;
}
const zctaListCache = {};
async function neZctas(year) {
  if (zctaListCache[year]) return zctaListCache[year];
  let list;
  if (year <= 2019) {
    const rows = table(await censusGet(`${API}/${year}/acs/acs5?get=NAME,B01003_001E&for=zip%20code%20tabulation%20area:*&in=state:31`));
    list = rows.map((r) => r['zip code tabulation area']);
  } else {
    const rows = table(await censusGet(`${API}/${year}/acs/acs5?get=NAME,B01003_001E&for=zip%20code%20tabulation%20area:*`));
    const cw = crosswalkZctas();
    list = rows.map((r) => r['zip code tabulation area']).filter((z) => cw.has(z) || /^6[89]/.test(z));
    list = [...new Set(list)];
  }
  list.sort();
  zctaListCache[year] = list;
  return list;
}

// ── Fetch one group at one geography ─────────────────────────────────
async function fetchGroup(year, geo, group) {
  const ds = `${API}/${year}/acs/${SURVEY}`;
  let geoq;
  if (geo === 'state') geoq = 'for=state:31';
  else if (geo === 'county') geoq = 'for=county:*&in=state:31';
  else if (geo === 'place') geoq = 'for=place:*&in=state:31';
  else if (geo === 'tract') geoq = 'for=tract:*&in=state:31&in=county:*';
  else if (geo === 'zcta') {
    geoq = year <= 2019
      ? 'for=zip%20code%20tabulation%20area:*&in=state:31'
      : 'for=zip%20code%20tabulation%20area:' + (await neZctas(year)).join(',');
  } else throw new Error('geo ' + geo);
  const url = `${ds}?get=NAME,group(${group})&${geoq}`;
  const raw = await censusGet(url, { allow404: true });
  if (!raw) return null;
  const out = new Map();
  for (const rec of table(raw)) {
    let id;
    if (geo === 'state') id = '31';
    else if (geo === 'county') id = '31' + rec.county;
    else if (geo === 'place') id = '31' + rec.place;
    else if (geo === 'tract') id = '31' + rec.county + rec.tract;
    else id = rec['zip code tabulation area'];
    const vars = {};
    for (const [k, v] of Object.entries(rec)) {
      const m = k.match(/^[BC]\d{5}[A-I]?_(\d{3})(EA|E|M)$/);
      if (!m) continue;
      // EA = the Census estimate annotation: for a median it reads like "3,500+" / "2,000,000+" (top-coded) or "10.0-" / "9,999-" (bottom-coded), i.e. the median falls in an open-ended interval
      if (m[2] === 'EA') { if (v !== null && v !== undefined && v !== '') (vars[Number(m[1])] ??= {}).EA = String(v); continue; }
      (vars[Number(m[1])] ??= {})[m[2]] = num(v);
    }
    out.set(id, { name: rec.NAME, vars });
  }
  return out;
}

// ── Label assertions (guard against layout changes between vintages) ──
const assertCache = {};
async function layoutOk(year, group) {
  const k = SURVEY + year + group;
  if (k in assertCache) return assertCache[k];
  const expect = LABEL_ASSERTS[group];
  let ok = true;
  const bad = [];
  if (expect) {
    const gj = await censusGet(`${API}/${year}/acs/${SURVEY}/groups/${group}A.json`, { allow404: true }) ??
               await censusGet(`${API}/${year}/acs/${SURVEY}/groups/${group}.json`, { allow404: true });
    if (!gj) { assertCache[k] = { ok: false, bad: ['group missing'] }; return assertCache[k]; }
    for (const [n, sub] of Object.entries(expect)) {
      const v = Object.entries(gj.variables).find(([name]) => name.endsWith(`_${pad(n)}E`));
      const label = v ? v[1].label : '';
      if (!label.toLowerCase().includes(sub.toLowerCase())) { ok = false; bad.push(`${group}_${pad(n)}: "${label}" lacks "${sub}"`); }
    }
  }
  assertCache[k] = { ok, bad };
  return assertCache[k];
}


// The base (all-race) table is only a valid fallback for an indicator when every variable it uses carries the SAME label in the base table
// and in the race-iterated table (several base tables, e.g. B25032 / B25014 / B25140 / B01001, have a different variable layout).
const labelCache = {};
async function groupLabels(year, group) {
  const k = SURVEY + year + group;
  if (!(k in labelCache)) {
    const gj = await censusGet(`${API}/${year}/acs/${SURVEY}/groups/${group}.json`, { allow404: true });
    labelCache[k] = gj ? Object.fromEntries(Object.entries(gj.variables).filter(([n]) => /_\d{3}E$/.test(n)).map(([n, v]) => [Number(n.slice(-4, -1)), String(v.label).replace(/^Estimate!!/, '')])) : null;
  }
  return labelCache[k];
}
async function baseCompatible(year, tableId, ind) {
  const [a, b] = [await groupLabels(year, tableId + 'A'), await groupLabels(year, tableId)];
  if (!a || !b) return false;
  const nums = ind.type === 'count' ? ind.vars : [...ind.num, ...ind.den.plus, ...ind.den.minus];
  return nums.every((n) => a[n] !== undefined && a[n] === b[n]);
}

// ── Arithmetic with margins of error ─────────────────────────────────
function sumComp(vars, nums) {
  let e = 0, m2 = 0;
  for (const n of nums) {
    const v = vars[n];
    if (!v || v.E === null || v.E === undefined) return null;
    e += v.E;
    m2 += (v.M ?? 0) ** 2;
  }
  return { e, m: Math.sqrt(m2) };
}
const addComp = (a, b) => (a && b ? { e: a.e + b.e, m: Math.sqrt(a.m ** 2 + b.m ** 2) } : null);

function mergeVarsSum(list, nums) {
  // sum component across several records (race letters A..G)
  let tot = {};
  for (const n of nums) {
    let e = 0, m2 = 0, ok = true;
    for (const rec of list) {
      const v = rec?.vars?.[n];
      if (!v || v.E === null || v.E === undefined) { ok = false; break; }
      e += v.E; m2 += (v.M ?? 0) ** 2;
    }
    tot[n] = ok ? { E: e, M: Math.sqrt(m2) } : { E: null, M: null };
  }
  return tot;
}

export function evalIndicator(ind, vars) {
  if (ind.type === 'count') {
    const s = sumComp(vars, ind.vars);
    if (!s) return null;
    return { value: s.e, moe: s.m, num: null, den: null };
  }
  if (ind.type === 'median') {
    const v = vars[ind.var];
    if (!v || v.E === null || v.E === undefined || v.E <= 0) return null; // medians/averages of 0 are ACS no-data artifacts, never real
    // open-ended interval: the published number is the bracket edge, not a measured median (annotation ends in + or -)
    const coded = typeof v.EA === 'string' && /^[\d,.]+[+-]$/.test(v.EA.trim()) ? (v.EA.trim().endsWith('+') ? 'top_coded' : 'bottom_coded') : null;
    return { value: v.E, moe: v.M ?? null, num: null, den: null, coded };
  }
  // rate
  const N = sumComp(vars, ind.num);
  const Dp = sumComp(vars, ind.den.plus);
  if (!N || !Dp) return null;
  let D = Dp;
  if (ind.den.minus.length) {
    const Dm = sumComp(vars, ind.den.minus);
    if (!Dm) return null;
    D = { e: Dp.e - Dm.e, m: Math.sqrt(Dp.m ** 2 + Dm.m ** 2) };
  }
  if (!(D.e > 0)) return { zeroDen: true };
  const p = N.e / D.e;
  const rad = N.m ** 2 - p ** 2 * D.m ** 2;
  const moeP = (rad >= 0 ? Math.sqrt(rad) : Math.sqrt(N.m ** 2 + p ** 2 * D.m ** 2)) / D.e;
  return { value: 100 * p, moe: 100 * moeP, num: N.e, den: D.e };
}

export const r2 = (x) => (x === null || x === undefined ? null : Math.round(x * 100) / 100);

// Suppression rule (docs/data-standard.md STATS): a rate is SUPPRESSED (value null, suppression_reason 'low_n') when its
// denominator is below 100; a median/average is suppressed ('high_moe') when CV = (MOE/1.645)/estimate > 0.4. Rates whose CV exceeds 0.4
// (or whose MOE exceeds 40 points) keep their value but carry low_reliability: true. The MOE is always kept.
export function suppressionFor(ind, res) {
  if (ind.type === 'rate') return res.den < 100 ? 'low_n' : null;
  if (ind.unit === 'persons_per_household' && res.value > 10) return 'low_n'; // tiny-sample artifact (e.g. 27 persons/household)
  if (ind.type === 'median') return res.coded ? res.coded : res.moe !== null && res.value > 0 && (res.moe / 1.645) / res.value > 0.4 ? 'high_moe' : null;
  return null;
}
export function lowReliability(ind, res) {
  if (ind.type !== 'rate') return false;
  const se = res.moe / 1.645;
  return res.value > 0 ? se / res.value > 0.4 : res.moe > 40;
}

const shortPlace = (name) =>
  name.replace(/, Nebraska$/, '').replace(/ (city|village|town|CDP|borough|municipality)$/i, '');

function geoName(geo, name, id) {
  if (geo === 'state') return 'Nebraska';
  if (geo === 'place') return shortPlace(name);
  if (geo === 'zcta') return `ZCTA5 ${id}`;
  return name;
}

/**
 * Run one catalog table for (geo, year). Writes ROWS_DIR/<TABLE>_<geo>_<year>.json and returns a status object.
 */
export async function runTable(tableId, geo, year) {
  const spec = CATALOG.find((c) => c.table === tableId);
  if (!spec) throw new Error('unknown table ' + tableId);
  const status = { table: tableId, geo, year, ok: false, rows: 0, note: '' };
  const pre = A1 ? 'A1' : '';
  const outFile = path.join(ROWS_DIR, `${pre}${tableId}_${geo}_${year}.json`);

  const covFile = path.join(ROWS_DIR, `${pre}${tableId}_${geo}_${year}.cov.json`);
  const notPublished = (why) => { fs.writeFileSync(covFile, JSON.stringify({ table: tableId, geo, year, not_published: why })); };
  const lay = await layoutOk(year, tableId);
  if (!lay.ok) { status.note = 'layout/availability check failed: ' + lay.bad.join('; '); fs.writeFileSync(outFile, '[]'); notPublished(status.note); return status; }

  // Which records do we need?
  const letters = spec.race ? ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'] : [null];
  const recs = {};
  for (const L of letters) {
    const g = L ? tableId + L : tableId;
    const data = await fetchGroup(year, geo, g);
    if (!data) { status.note = `group ${g} not available for ${year}/${geo}`; fs.writeFileSync(outFile, '[]'); notPublished(status.note); return status; }
    recs[L ?? 'base'] = data;
  }
  let baseRecs = null;
  const needsBase = spec.race && spec.indicators.some((i) => i.type === 'median');
  if (spec.race) {
    // round 2: always fetch the base (all-race) table for race-iterated tables. Medians need it; for counts/rates it is the fallback for 'all'
    // when summing the A..G race tables fails (any one race table with a null estimate would otherwise drop the all-race cell although the base table publishes it).
    baseRecs = await fetchGroup(year, geo, tableId);
    if (!baseRecs && needsBase) { status.note = `base group ${tableId} not available`; fs.writeFileSync(outFile, '[]'); notPublished(status.note); return status; }
  }

  const baseOk = {}; const baseMapOk = {};
  if (spec.race && baseRecs) {
    for (const ind of spec.indicators) if (ind.type !== 'median') baseOk[ind.id] = await baseCompatible(year, tableId, ind);
    if (spec.baseAssert) {
      const bl = await groupLabels(year, tableId);
      const pass = !!bl && Object.entries(spec.baseAssert).every(([n, frag]) => bl[n] !== undefined && bl[n].toLowerCase().includes(frag.toLowerCase()));
      for (const ind of spec.indicators) if (ind.base) baseMapOk[ind.id] = pass;
    }
  }
  status.baseMapUsed = 0; status.baseMapMismatch = 0;
  const geoIds = [...(spec.race ? recs.A : recs.base).keys()];
  const rows = [];
  const dropped = { zeroDenominator: 0, noData: 0 };
  // suppressed rows are kept (value null, MOE + denominator retained) for state/county/zcta, and for place only when race is 'all'
  const keepSuppressed = true; // round 2: flagged suppressed cells are kept at EVERY level (place non-'all' races and tracts included), MOE + denominator retained
  const cov = {}; // zcta coverage accounting: indicator -> race -> status -> [ids]
  const emitted = new Set(); const stat = new Map();
  const tally = {}; // indicator -> race -> status -> count (every geography level; the denominator is what the source lists)
  const note = (ind, race, st, id) => { const t = ((tally[ind.id] ??= {})[race] ??= {}); t[st] = (t[st] || 0) + 1; if (geo !== 'zcta') return; stat.set(`${ind.id}|${race}|${id}`, st); ((cov[ind.id] ??= {})[race] ??= {})[st] ??= []; cov[ind.id][race][st].push(id); };

  for (const gid of geoIds) {
    const nameFor = (spec.race ? recs.A : recs.base).get(gid).name;
    const unitFor = (ind) => ind.type === 'rate' ? 'percent' : ind.unit;

    let curTot = null; // table total (variable 1) of the group being emitted: an explicit zero_population row needs a group of >= 100 in the table whose sub-universe is empty
    const emit = (ind, raceGroup, raceLabel, res) => {
      if (!res) { dropped.noData++; note(ind, raceGroup, 'no_estimate', gid); return; }
      if (res.zeroDen) {
        dropped.zeroDenominator++; note(ind, raceGroup, 'zero_population', gid);
        // data-integrity coverage rule: these rate families get an EXPLICIT suppressed row where the source publishes a zero denominator (every other family records it in the matrix only)
        if (EXPLICIT_ZERO.test(ind.id) && geo !== 'zcta' && (curTot ?? 0) >= 100) rows.push({ indicator_id: rowId(ind.id), indicator: rowName(ind.id), domain: spec.domain, geography_id: gid, geography_level: geo, geography_name: geoName(geo, nameFor, gid), race_group: raceGroup, raceth_label: raceLabel, value: null, unit: 'percent', year, moe: null, denominator: 0, suppressed: true, suppression_reason: 'zero_population' });
        return;
      }
      const reason = suppressionFor(ind, res);
      const sup = !!reason;
      note(ind, raceGroup, sup ? 'suppressed' : 'ok', gid);
      const row = {
        indicator_id: rowId(ind.id),
        indicator: rowName(ind.id),
        domain: spec.domain,
        geography_id: gid,
        geography_level: geo,
        geography_name: geoName(geo, nameFor, gid),
        race_group: raceGroup,
        raceth_label: raceLabel,
        value: sup ? null : r2(res.value),
        unit: unitFor(ind),
        year,
        moe: res.moe === null ? null : r2(res.moe),
        denominator: res.den === null || res.den === undefined ? undefined : Math.round(res.den),
        suppressed: sup,
        source: `${A1 ? 'ACS1' : 'ACS5'}-${year}`,
      };
      if (sup) row.suppression_reason = reason;
      else if (lowReliability(ind, res)) row.low_reliability = true;
      rows.push(row);
      emitted.add(`${ind.id}|${raceGroup}|${gid}`);
    };

    // each specific race/ethnicity group
    for (const L of spec.race ? OUT_LETTERS : []) {
      const rec = recs[L].get(gid);
      if (!rec) continue;
      curTot = rec.vars[1]?.E ?? null;
      for (const ind of spec.indicators) {
        const src = ind.type === 'median' ? rec : rec; // median from race-iterated table itself
        emit(ind, LETTERS[L].group, LETTERS[L].label, evalIndicator(ind, src.vars));
      }
    }
    // 'all'
    if (spec.race) {
      const sumRecs = SUM_LETTERS.map((L) => recs[L].get(gid));
      curTot = baseRecs?.get(gid)?.vars[1]?.E ?? (sumRecs.every((x) => x?.vars[1]?.E != null) ? sumRecs.reduce((a, x) => a + x.vars[1].E, 0) : null);
      for (const ind of spec.indicators) {
        let res;
        if (ind.type === 'median') {
          res = baseRecs.get(gid) ? evalIndicator(ind, baseRecs.get(gid).vars) : null;
        } else {
          const nums = ind.type === 'count' ? ind.vars : [...ind.num, ...ind.den.plus, ...ind.den.minus];
          res = sumRecs.every(Boolean) ? evalIndicator(ind, mergeVarsSum(sumRecs, [...new Set(nums)])) : null;
          if (!res && baseOk[ind.id] && baseRecs?.get(gid)) res = evalIndicator(ind, baseRecs.get(gid).vars); // base-table total, only where the base table uses identical variable labels
          if (baseMapOk[ind.id] && baseRecs?.get(gid)) {
            const bm = evalIndicator({ ...ind, num: ind.base.num, den: ind.base.den }, baseRecs.get(gid).vars);
            if (res && res.value !== undefined && bm && bm.value !== undefined && Math.abs(res.value - bm.value) > 0.6) status.baseMapMismatch++; // self-check: mapping must agree with the race-table sum wherever both exist
            if (!res && bm) { res = bm; status.baseMapUsed++; }
          }
        }
        emit(ind, 'all', 'All', res);
      }
    } else {
      const rec = recs.base.get(gid);
      curTot = rec?.vars[1]?.E ?? null;
      for (const ind of spec.indicators) emit(ind, 'all', 'All', rec ? evalIndicator(ind, rec.vars) : null);
    }
  }

  if (geo === 'zcta') {
    // one row per (current ZCTA + any vintage-only ZCTA) x indicator x race group the table has: absent cells become explicit suppressed rows
    const inVintage = new Set(geoIds);
    const universe = [...new Set([...currentZctas(), ...geoIds])].sort();
    const races = spec.race ? [...OUT_LETTERS.map((L) => [LETTERS[L].group, LETTERS[L].label]), ['all', 'All']] : [['all', 'All']];
    let filled = 0;
    for (const ind of spec.indicators) for (const [rg, rl] of races) for (const z of universe) {
      const k = `${ind.id}|${rg}|${z}`;
      if (emitted.has(k)) continue;
      const st = stat.get(k);
      const reason = !inVintage.has(z) ? 'zcta_not_defined_for_vintage' : st === 'zero_population' ? 'zero_population' : 'api_no_estimate';
      rows.push({ indicator_id: ind.id, indicator: META[ind.id].name, domain: spec.domain, geography_id: z, geography_level: 'zcta', race_group: rg, raceth_label: rl, value: null, unit: ind.type === 'rate' ? 'percent' : ind.unit, year, moe: null, suppressed: true, suppression_reason: reason });
      emitted.add(k); filled++;
      if (reason === 'zcta_not_defined_for_vintage') (((cov[ind.id] ??= {})[rg] ??= {}).not_defined ??= []).push(z);
    }
    status.filled = filled;
  }
  fs.writeFileSync(outFile, JSON.stringify(rows));
  if (geo === 'zcta') fs.writeFileSync(covFile, JSON.stringify({ table: tableId, year, geo, zctas_in_universe: geoIds.length, geos_in_source: geoIds.length, tally, cells: cov }));
  else fs.writeFileSync(covFile, JSON.stringify({ table: tableId, year, geo, geos_in_source: geoIds.length, geo_ids: geoIds, tally }));
  status.ok = true;
  status.rows = rows.length;
  status.dropped = dropped;
  return status;
}

export const GEOS = ['state', 'county', 'place', 'zcta', 'tract'];
// Default pull plan: ACS 5-year vintages (end year). State/county every vintage 2014-2024; place 2014/2019/2024 (non-overlapping windows);
// ZCTA every vintage 2015-2024 (every vintage the site carries); tract 2024 only (2020 boundaries) plus 2019 (2010 boundaries, not published).
export const PLAN = {
  state: [2009, 2010, 2011, 2012, 2013, 2014, 2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024], // round 2: back to 2009 (first ACS 5-year)
  county: [2009, 2010, 2011, 2012, 2013, 2014, 2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024],
  place: [2009, 2010, 2011, 2012, 2013, 2014, 2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024], // every published ACS 5-year vintage (2009 is the first)
  zcta: [2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024],
  tract: [2009, 2010, 2011, 2012, 2013, 2014, 2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024], // every vintage the site carries for tracts (econ carries 2010-2024); rows carry tract_boundaries (2000 | 2010 | 2020)
};

/** CLI helper used by the per-table scripts: node <script> [geo[,geo]] [year[,year]]  (default: PLAN) */
export const PLAN1 = { // ACS 1-year: published for geographies of 65,000+ people; no ZCTA/tract; no standard 2020 release
  state: [2014, 2015, 2016, 2017, 2018, 2019, 2021, 2022, 2023, 2024, 2025],
  county: [2014, 2015, 2016, 2017, 2018, 2019, 2021, 2022, 2023, 2024, 2025],
  place: [2014, 2015, 2016, 2017, 2018, 2019, 2021, 2022, 2023, 2024, 2025],
};
export async function cli(tableId) {
  const geos = (process.argv[2] ?? (A1 ? Object.keys(PLAN1) : GEOS).join(',')).split(',');
  for (const geo of geos) {
    const years = process.argv[3] ? process.argv[3].split(',').map(Number) : (A1 ? PLAN1 : PLAN)[geo];
    for (const year of years) {
      const st = await runTable(tableId, geo, year);
      console.log(`${tableId} ${geo} ${year}: ${st.ok ? st.rows + ' rows' : 'SKIPPED'} ${st.note || ''} ${st.dropped ? JSON.stringify(st.dropped) : ''}${st.baseMapUsed || st.baseMapMismatch ? ' baseMap used ' + st.baseMapUsed + ' mismatch ' + st.baseMapMismatch : ''}`);
    }
  }
}
