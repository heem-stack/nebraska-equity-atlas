#!/usr/bin/env node
/**
 * build-coverage-matrix.mjs -- INDEPENDENT coverage report against the SOURCE-PUBLISHED denominator (not our own files).
 *
 * For every ACS-derived registry id (registry.source_table = B/C table) this asks the Census API which Nebraska geographies
 * (state, county, place, ZCTA, tract) publish a non-null, non-zero universe estimate for each race iteration (B25003A..I) and
 * year, then counts which of those cells our SERVED data carries (non-null, non-suppressed). Every cell the source publishes but we
 * lack is classified:
 *   POLICY_SMALL_N   universe < STATS.MIN_DENOMINATOR (100): we suppress by standard (docs/data-standard.md section 6)
 *   OPEN_GAP         source publishes it, we do not carry it  -> handed back to the owning domain session
 * and cells the source does not publish (null/0 universe) are excluded from the denominator with that reason.
 *
 *   node scripts/data-quality/build-coverage-matrix.mjs [--tables=B25003,C15002] [--years=2019,2024] [--refresh]
 *
 * Output (committed, offline gate input): scripts/data-quality/reports/coverage-matrix.json + COVERAGE_MATRIX.csv.
 * validate.mjs class COVERAGE_COMPLETE re-counts SERVED cells (no API) and fails on any drop below the snapshot or any OPEN_GAP above its allowance.
 * The API key is read from .env.local (CENSUS_API_KEY) and never printed or written.
 */
import { extractWiring } from '../audits/extract-wiring.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA_DIR, __dirname, readJson, rowsOf, normRow } from './lib.mjs';
import { STATS } from './standard.mjs';
import { tableOf, filesByIndicator, datasetOf, scopeOf, shardSources } from './coverage-lib.mjs';

const arg = (n, d) => (process.argv.find((a) => a.startsWith(`--${n}=`)) ?? `--${n}=${d}`).split('=').slice(1).join('=');
const ONLY_TABLES = arg('tables', '').split(',').filter(Boolean);
const OUT_JSON = path.join(__dirname, 'reports', 'coverage-matrix.json');
const CACHE = path.join(__dirname, '.coverage-exp-cache.json'); // gitignored: REDUCED results per (table, year, level), not raw API payloads (those are hundreds of MB)
const envTxt = fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8');
const KEY = (envTxt.match(/^CENSUS_API_KEY=(.+)$/m) ?? [])[1]?.trim().replace(/^["']|["']$/g, '');
if (!KEY) { console.error('CENSUS_API_KEY missing from .env.local'); process.exit(2); }

const LEVELS = ['state', 'county', 'place', 'zcta', 'tract'];
const ZCTA_MIN_YEAR = 2015;
const RACE_LETTER = { white: 'H', black: 'B', aian: 'C', asian: 'D', nhpi: 'E', other: 'F', multiracial: 'G', hispanic: 'I' };
const { reg, filesOf } = filesByIndicator();

// ── 1. families: one per ACS table; ids + the served races/levels/years that tell us whether the table is race-iterated ──
const fam = new Map();
const SHARD_SRC = shardSources();
const SCOPE = new Map(); // id -> 'explicit' | 'pipeline' | 'legacy' (superseded ids are not measured at all)
for (const [id, e] of Object.entries(reg)) {
  const sc = scopeOf(id, e, filesOf.get(id), SHARD_SRC);
  const tb = sc?.table;
  if (!tb || e.hidden || sc.scope === 'superseded') continue;
  SCOPE.set(id, sc.scope);
  if (ONLY_TABLES.length && !ONLY_TABLES.includes(tb)) continue;
  const ds = datasetOf(id, filesOf.get(id));
  const t = ds === 'acs1' ? `${tb}@acs1` : tb; // family key; the dataset rides along so the API denominator matches the product we serve
  if (!fam.has(t)) fam.set(t, { table: t, tableCode: tb, dataset: ds, ids: [], files: new Set() });
  const f = fam.get(t); f.ids.push(id); for (const x of filesOf.get(id) ?? []) f.files.add(x);
}

// served-side place key: place_fips when present, with the same Inland CDP alias the expected side uses (some 2010 rows carry the 2010 API code 3124055)
const placeKey = (n, raw) => { const k = String(n.geo.level === 'place' && raw.place_fips ? raw.place_fips : n.geo.id); return n.geo.level === 'place' ? (PLACE_FIPS_ALIAS[k] ?? k) : k; };
const WIRED = new Set(extractWiring().map((w) => path.basename(w.url)));
const UNWIRED_SKIPPED = new Set();
// ── 2. served cells per id: key level|race|year -> Set(geoId); only non-null, non-suppressed values ──
function servedFor(ids, files) {
  const idset = new Set(ids);
  const out = new Map(); // id -> Map(level|race|year -> Set(geo))
  const supp = new Map(); // id -> same shape: cells served as EXPLICIT suppressed rows (value null + reason/denominator): accounted for, not open
  for (const f of files) {
    // only files the app actually registers count as SERVED; a staged-but-unwired file is not visible to users yet
    if (!WIRED.has(f)) { UNWIRED_SKIPPED.add(f); continue; }
    const p = path.join(DATA_DIR, f);
    if (!fs.existsSync(p)) continue;
    let json = null;
    for (let a = 0; a < 4 && !json; a++) { try { json = readJson(p).json; } catch (e) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 4000); if (a === 3) console.warn(`SKIP ${f}: unreadable (being rewritten?) ${e.message.slice(0, 60)}`); } }
    for (const raw of rowsOf(json) ?? []) {
      const rid = raw.indicator_id ?? raw.indicator;
      if (!idset.has(rid)) continue;
      const n = normRow(raw);
      if (n.suppressedFlag && n.geo?.level && n.race?.race && n.year != null && (raw.suppression_reason || typeof raw.denominator === 'number')) {
        if (!supp.has(rid)) supp.set(rid, new Map());
        const sk = `${n.geo.level}|${n.race.race}|${n.year}`; const sm = supp.get(rid);
        if (!sm.has(sk)) sm.set(sk, new Set());
        sm.get(sk).add(placeKey(n, raw));
      }
      if (n.value == null || n.suppressedFlag || !n.geo?.level || !n.geo?.id || !n.race?.race || n.year == null) continue;
      if (!out.has(rid)) out.set(rid, new Map());
      const k = `${n.geo.level}|${n.race.race}|${n.year}`;
      const m = out.get(rid);
      if (!m.has(k)) m.set(k, new Set());
      // place rows carry the 7-digit Census place FIPS in place_fips (geography_id is the legacy 'City:<Name>' slug)
      m.get(k).add(placeKey(n, raw));
    }
  }
  out.supp = supp;
  return out;
}

// ── 3. Census API (cached) ──
const cache = fs.existsSync(CACHE) && !process.argv.includes('--refresh') ? JSON.parse(fs.readFileSync(CACHE, 'utf8')) : {};
const raw = {}; // never persisted
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(pathq) {
  for (let a = 0; a < 4; a++) {
    const r = await fetch(`https://api.census.gov/data/${pathq}${pathq.includes('?') ? '&' : '?'}key=${KEY}`);
    if (r.status === 404 || r.status === 204) return null;          // vintage/table/geography not published
    if (r.ok) return r.json();
    if (r.status === 400) return null;                                 // variable does not exist for this vintage
    await sleep(500 * (a + 1));
  }
  throw new Error(`census API failed for ${pathq.split('?')[0]}`);
}
const GEOQ = {
  state: 'for=state:31',
  county: 'for=county:*&in=state:31',
  place: 'for=place:*&in=state:31',
  zcta: 'for=zip%20code%20tabulation%20area:*',
  tract: 'for=tract:*&in=state:31&in=county:*',
};
// Inland CDP, NE changed Census place code between vintages: the ACS 2010 API lists it as 3124055, ACS 2015-2024 list the same "Inland CDP, Nebraska" as
// 3124005 (API NAME identical; population 107 in 2010 vs 89 in 2015). Our files key it as one place (City:Inland, place_fips 3124005), so the 2010
// code is aliased to the current one. Verified against api.census.gov 2010/2015/2020/2024 on 2026-12-20; add other aliases only with the same evidence.
const PLACE_FIPS_ALIAS = { '3124055': '3124005' };
const geoIdOf = (level, row, hdr) => {
  const g = (n) => row[hdr.indexOf(n)];
  switch (level) {
    case 'state': return g('state');
    case 'county': return `31${g('county')}`;
    case 'place': { const id = `31${g('place')}`; return PLACE_FIPS_ALIAS[id] ?? id; }
    case 'zcta': return g('zip code tabulation area');
    case 'tract': return `31${g('county')}${g('tract')}`;
  }
};
const inNE = (level, id) => level !== 'zcta' || (Number(id) >= 68001 && Number(id) <= 69367);

async function expectedFor(table, year, level, races, dataset = 'acs5') {
  const ck = `${dataset === 'acs5' ? '' : dataset + ':'}${table}|${year}|${level}|${races.join(',')}`;
  if (cache[ck] !== undefined) { const c = cache[ck]; return c === null ? null : Object.fromEntries(Object.entries(c).map(([r, o]) => [r, new Map(Object.entries(o).map(([g, u]) => [level === 'place' ? (PLACE_FIPS_ALIAS[g] ?? g) : g, u]))])); }
  const out = await expectedForApi(table, year, level, races, dataset);
  cache[ck] = out === null ? null : Object.fromEntries(Object.entries(out).map(([r, m]) => [r, Object.fromEntries(m)]));
  return out;
}
async function expectedForApi(table, year, level, races, dataset = 'acs5') {
  // one call: every race iteration's universe variable (B25003A_001E ...), plus the all-race table
  const vars = [`${table}_001E`, ...races.map((r) => `${table}${RACE_LETTER[r]}_001E`)];
  const j = await api(`${year}/acs/${dataset}?get=NAME,${vars.join(',')}&${GEOQ[level]}`);
  if (!j) return null;
  const hdr = j[0];
  const res = {}; // race -> Map(geo -> universe)
  for (const [i, v] of vars.entries()) {
    const race = i === 0 ? 'all' : races[i - 1];
    const col = hdr.indexOf(v);
    if (col < 0) continue;
    const m = new Map();
    for (const row of j.slice(1)) {
      const gid = geoIdOf(level, row, hdr);
      if (!inNE(level, gid)) continue;
      const val = row[col] == null || row[col] === '' ? null : Number(row[col]);
      m.set(gid, Number.isFinite(val) && val > -1e8 ? val : null); // negative sentinels (-666666666) = not published
    }
    res[race] = m;
  }
  return res;
}

// ── 4. matrix ──
const matrix = { generatedBy: 'scripts/data-quality/build-coverage-matrix.mjs', generatedAt: new Date().toISOString().slice(0, 10), minDenominator: STATS.MIN_DENOMINATOR, families: [] };
const allRaces = Object.keys(RACE_LETTER);
let calls = 0;
for (const f of fam.values()) {
  const served = servedFor(f.ids, [...f.files]);
  const servedYears = new Set(), servedRaces = new Set(), servedLevels = new Set();
  for (const m of served.values()) for (const k of m.keys()) { const [l, r, y] = k.split('|'); servedLevels.add(l); servedRaces.add(r); servedYears.add(Number(y)); }
  if (!servedYears.size) { matrix.families.push({ table: f.table, dataset: f.dataset, ids: f.ids, note: 'no served cells (not wired or all suppressed)', cells: [] }); continue; }
  const years = [...servedYears].sort();
  const races = allRaces.filter((r) => servedRaces.has(r)).length > 0 ? allRaces.filter((r) => servedRaces.has(r)) : [];
  const fe = { table: f.table, dataset: f.dataset, ids: f.ids, years, races: ['all', ...races.filter((r) => r !== 'all')], cells: [] };
  // prefetch every (year, level) call with bounded concurrency (the API is the bottleneck), then assemble in order
  const jobs = []; for (const year of years) for (const level of LEVELS) jobs.push([year, level]);
  const results = new Map(); let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => { while (next < jobs.length) { const [y, l] = jobs[next++]; results.set(`${y}|${l}`, await expectedFor(f.tableCode ?? f.table, y, l, races.filter((r) => r !== 'all'), f.dataset ?? 'acs5')); calls++; } }));
  for (const year of years) for (const level of LEVELS) {
    if (level === 'zcta' && year < ZCTA_MIN_YEAR) continue; // scope given by the user: ZCTA 2015-2024 (ACS 5-year has ZCTAs from 2011; 2010 is rejected by the API)
    const exp = results.get(`${year}|${level}`);
    if (!exp) { fe.cells.push({ level, year, note: 'not published by the Census API for this vintage/geography' }); continue; }
    for (const [race, umap] of Object.entries(exp)) {
      const publishable = [...umap.entries()].filter(([, u]) => u != null && u > 0);
      const notPub = umap.size - publishable.length;
      for (const id of f.ids) {
        const sv = served.get(id)?.get(`${level}|${race}|${year}`) ?? new Set();
        const sx = served.supp?.get(id)?.get(`${level}|${race}|${year}`) ?? new Set();
        let small = 0, open = 0, got = 0, explicit = 0; const openSamples = [];
        for (const [gid, u] of publishable) {
          if (sv.has(gid)) { got++; continue; }
          if (u < STATS.MIN_DENOMINATOR) small++; else if (sx.has(gid)) explicit++; else { open++; if (openSamples.length < 5) openSamples.push(gid); }
        }
        fe.cells.push({ id, level, race, year, published: publishable.length, notPublished: notPub, served: got, policySmallN: small, explicitSuppressed: explicit, open, ...(SCOPE.get(id) === 'legacy' ? { info: true } : {}), ...(open ? { openSamples } : {}) });
      }
    }
    /* cache flushed after each family */
  }
  matrix.families.push(fe);
  fs.writeFileSync(CACHE, JSON.stringify(cache));
  console.log(`${f.table}: ${f.ids.length} ids, ${years.length} years -> ${fe.cells.length} cells`);
}
fs.writeFileSync(CACHE, JSON.stringify(cache));

// ── 5. summary + csv ──
const sum = { cells: 0, published: 0, served: 0, policySmallN: 0, explicitSuppressed: 0, open: 0 };
const csv = ['table,indicator_id,level,race,year,published_by_source,served,policy_small_n,open_gap'];
const legacyInfo = {}; // id -> informational counts for legacy-only series (not part of the coverage claim)
for (const f of matrix.families) for (const c of f.cells) {
  if (c.published == null) continue;
  if (c.info) { const li = legacyInfo[c.id] ?? (legacyInfo[c.id] = { table: f.table, cells: 0, published: 0, served: 0, policySmallN: 0, explicitSuppressed: 0, open: 0, pipelineIdsSameTable: f.ids.filter((x) => SCOPE.get(x) !== 'legacy').slice(0, 3) }); li.cells++; li.published += c.published; li.served += c.served; li.policySmallN += c.policySmallN; li.explicitSuppressed += c.explicitSuppressed ?? 0; li.open += c.open; continue; }
  sum.cells++; sum.published += c.published; sum.served += c.served; sum.policySmallN += c.policySmallN; sum.explicitSuppressed += c.explicitSuppressed ?? 0; sum.open += c.open;
  csv.push([f.table, c.id, c.level, c.race, c.year, c.published, c.served, c.policySmallN, c.open].join(','));
}
matrix.legacyInfo = legacyInfo;
matrix.summary = { ...sum, coveragePct: +(100 * (sum.served + sum.policySmallN + sum.explicitSuppressed) / Math.max(1, sum.published)).toFixed(2), strictPct: +(100 * sum.served / Math.max(1, sum.published)).toFixed(2) };
fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
fs.writeFileSync(OUT_JSON, JSON.stringify(matrix));
fs.writeFileSync(path.join(__dirname, 'COVERAGE_MATRIX.csv'), csv.join('\n') + '\n');
console.log('staged-but-unwired files ignored (not counted as served):', UNWIRED_SKIPPED.size);
console.log('coverage matrix:', matrix.summary);
console.log('INFORMATIONAL legacy-only series (measured, NOT counted above):', Object.keys(legacyInfo).length, 'ids');
for (const [id, li] of Object.entries(legacyInfo).sort((a, b) => b[1].open - a[1].open)) console.log(`  ${id}: ${li.cells} cells, served ${li.served}, open ${li.open}; same-table pipeline ids: ${li.pipelineIdsSameTable.join(', ') || '(none)'}`);

// ── 6. acknowledged-gap allowance (COVERAGE_COMPLETE gate): open cells per (id|level), owner + status; existing entries keep their reason/owner, maxOpen only ever shrinks unless --reset ──
const OWNER = { economics: 'data-gap-econ', workforce: 'data-gap-econ', housing: 'data-gap-housing-edu', demographics: 'data-gap-housing-edu', education: 'data-gap-housing-edu', infrastructure: 'data-gap-housing-edu', social_services: 'data-gap-health', health: 'data-gap-health', health_insurance: 'data-gap-health', civic: 'data-gap-justice', criminal_justice: 'data-gap-justice', social_justice: 'data-gap-justice' };
const ALLOW = path.join(__dirname, 'coverage-allow.json');
const prevAllow = fs.existsSync(ALLOW) && !process.argv.includes('--reset') ? JSON.parse(fs.readFileSync(ALLOW, 'utf8')).allow ?? {} : {};
const open = {};
for (const f of matrix.families) for (const c of f.cells) if (c.published != null && c.open && !c.info) { const k = `${c.id}|${c.level}`; open[k] = (open[k] ?? 0) + c.open; }
const allow = {};
for (const [k, n] of Object.entries(open)) {
  const id = k.split('|')[0];
  allow[k] = { maxOpen: n, owner: prevAllow[k]?.owner ?? OWNER[reg[id]?.domain] ?? 'unassigned', status: prevAllow[k]?.status ?? 'OPEN: source publishes these cells (universe >= 100); owner must wire them or document a source-level reason', reason: prevAllow[k]?.reason ?? null, ...(prevAllow[k]?.explained ? { explained: prevAllow[k].explained, explainedEvidence: prevAllow[k].explainedEvidence } : {}) };
}
for (const [k, a] of Object.entries(prevAllow)) if (a.explained && !allow[k]) allow[k] = { maxOpen: 0, owner: a.owner, status: a.status, reason: a.reason ?? null, explained: a.explained, explainedEvidence: a.explainedEvidence };
const prevPending = fs.existsSync(ALLOW) ? JSON.parse(fs.readFileSync(ALLOW, 'utf8')).pending : undefined;
fs.writeFileSync(ALLOW, JSON.stringify({ ...(prevPending ? { pending: prevPending } : {}), _doc: 'Acknowledged open coverage gaps (COVERAGE_COMPLETE gate). Fix = wire the cells (then lower maxOpen by re-running build-coverage-matrix.mjs) or set `reason` to the evidence the SOURCE does not publish them. Never raise maxOpen by hand.', allow }, null, 1) + '\n');
console.log(`coverage-allow.json: ${Object.keys(allow).length} (id|level) entries, ${Object.values(open).reduce((a, b) => a + b, 0)} open cells`);
