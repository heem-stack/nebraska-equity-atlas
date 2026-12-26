#!/usr/bin/env node
/**
 * 05-build-pooled-series.mjs -- pooled rural / urban Nebraska series BY RACE (topic-rural-data, Phase 1 tranche B: STAGING ONLY).
 *
 * WHY: race-specific values for rural counties, villages and ZIPs are thin (too few residents of the group). A pooled area adds
 * the numerators and denominators of every member county (or tract) so the group has enough people for a reliable estimate.
 * Rules (reliability-standard.md section 6 step 2): pools are defined in advance by geo_rural_classification.json (`pools`), numerators
 * and denominators are SUMMED (never percentages averaged), ACS margins of error are aggregated as the square root of the summed
 * squared MOEs (Census zero-estimate rule: only the largest zero-MOE counts), proportions use the ACS proportion MOE formula, the 2020
 * Decennial counts are exact. Every row is a POOLED AREA ("region" level, ids rural_pool:<key>), never a local value, and is classified
 * with lib/reliability.ts (bundled at run time: no second implementation).
 *
 * Outputs (written only by this script):
 *   public/data/geo_indicators_rural_pooled_acs5.json    ACS 5-year (every vintage 2010-2024), county pools and tract pools
 *   public/data/geo_indicators_rural_pooled_dec.json   Decennial 2010 and 2020 exact counts and shares
 *   scripts/data-pull/manifests/rural.json, rural_indicator_metadata.json
 *   scripts/data-pull/rural/reports/pooled-build.json  (counts, incomplete cells)
 *
 *   node scripts/data-pull/rural/05-build-pooled-series.mjs [--years 2024,2019,2014]
 * Keys: CENSUS_API_KEY is read in-process from .env.local and never printed or written. Raw responses are cached key-free.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { ROOT, CACHE, RAW, census, loadEnvLocal } from './lib/fetch.mjs';
import { withHeavyLock, writeIfChanged, writeAtomic, stage, stageLog, sha1 } from './lib/heavy.mjs';

if (!process.env.RURAL_HEAVY_HELD) {
  // take the machine-wide heavy lock, then re-run this script as the lock holder (protocol rule 1; the full 15-vintage rebuild is a heavy job)
  const { spawnSync } = await import('node:child_process');
  const code = await withHeavyLock('05-build-pooled-series ' + process.argv.slice(2).join(' '), async () => spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, RURAL_HEAVY_HELD: '1' } }).status);
  process.exit(code ?? 1);
}
loadEnvLocal();
const argv = process.argv.slice(2);
const YEARS = (argv.includes('--years') ? argv[argv.indexOf('--years') + 1] : '2024,2023,2022,2021,2020,2019,2018,2017,2016,2015,2014,2013,2012,2011,2010').split(',').map(Number);

// ---- reliability lib (single implementation) -------------------------------------------------------------------------------------
const esbuild = createRequire(import.meta.url)(path.join(ROOT, 'node_modules', 'esbuild'));
const bundle = path.join(CACHE, 'reliability.bundle.cjs');
esbuild.buildSync({ entryPoints: [path.join(ROOT, 'lib', 'reliability.ts')], bundle: true, format: 'cjs', platform: 'node', outfile: bundle, logLevel: 'silent' });
const REL = createRequire(import.meta.url)(bundle);

const CLASS = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/geo_rural_classification.json'), 'utf8'));
const POOLS = CLASS.pools;

// ---- race groups (same mapping as scripts/data-pull/_shared-hde/catalog.mjs LETTERS) ---------------------------------------------
const RACES = [
  { g: 'black', L: 'B', label: 'Black', basis: 'Black or African American alone (any ethnicity)' },
  { g: 'aian', L: 'C', label: 'Native American', basis: 'American Indian and Alaska Native alone (any ethnicity)' },
  { g: 'asian', L: 'D', label: 'Asian American', basis: 'Asian alone (any ethnicity)' },
  { g: 'nhpi', L: 'E', label: 'Pacific Islander', basis: 'Native Hawaiian and Other Pacific Islander alone (any ethnicity)' },
  { g: 'other', L: 'F', label: 'Other', basis: 'Some Other Race alone (any ethnicity)' },
  { g: 'multiracial', L: 'G', label: 'Mixed/other', basis: 'Two or More Races (any ethnicity)' },
  { g: 'white', L: 'H', label: 'White', basis: 'White alone, not Hispanic or Latino' },
  { g: 'hispanic', L: 'I', label: 'Latino', basis: 'Hispanic or Latino (any race)' },
];
const SUM_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G']; // mutually exclusive, sum to the all-race total
const ALL_BASIS = 'All residents (all races and ethnicities)';

// ---- ACS measure specs ------------------------------------------------------------------------------------------------------------
// each table: label selectors on the variable label; `expect` asserts how many leaf variables each selector must match
const TABLES = {
  B01001: { base: true, sel: { total: { re: /^Total:?$/, n: 1 } } },
  B17001: { base: true, sel: { total: { re: /^Total:?$/, n: 1 }, below: { re: /^Total:?!!Income in the past 12 months below poverty level:?$/, n: 1 } } },
  C27001: { base: false, sel: { total: { re: /^Total:?$/, n: 1 }, uninsured: { re: /No health insurance coverage$/, n: 3 } } },
  C23002: { base: false, sel: { total: { re: /^Total:?$/, n: 1 }, employed: { re: /!!Employed$/, n: 4 }, unemployed: { re: /!!Unemployed$/, n: 4 } } },
  B25003: { base: true, sel: { total: { re: /^Total:?$/, n: 1 }, owner: { re: /!!Owner occupied$/, n: 1 }, renter: { re: /!!Renter occupied$/, n: 1 } } },
  C15002: { base: false, sel: { total: { re: /^Total:?$/, n: 1 }, bach: { re: /Bachelor's degree or higher$/, n: 2 }, lths: { re: /Less than high school (diploma|graduate)$/, n: 2 } } },
  B28009: { base: false, minYear: 2017, sel: { total: { re: /^Total:?$/, n: 1 }, broadband: { re: /With a broadband Internet subscription$/, n: 1 }, noint: { re: /(Without an Internet subscription|!!No Computer)$/, n: 2 } } },
};
import { IND } from './lib/indicators.mjs';

// ---- ACS fetch + parse ------------------------------------------------------------------------------------------------------------
const NULL_E = (e) => e === null || e === undefined || e === '' || !Number.isFinite(+e) || +e <= -222222222;
async function groupVars(year, table, letter) {
  const g = table + (letter || '');
  const j = await census(`${year}/acs/acs5/groups/${g}.json`, { cacheName: `grp_${year}_${g}.json` });
  const out = {};
  for (const [k, v] of Object.entries(j.variables)) if (/_\d{3}E$/.test(k)) out[k] = String(v.label).replace(/^Estimate!!/, '');
  return out;
}
/** returns Map geoid -> { varCode: {e, m} } for one table-letter-year-level */
async function fetchTable(year, table, letter, level) {
  const g = table + (letter || '');
  const geo = level === 'county' ? 'for=county:*&in=state:31' : 'for=tract:*&in=state:31&in=county:*';
  const j = await census(`${year}/acs/acs5?get=NAME,group(${g})&${geo}`, { cacheName: `acs5_${year}_${g}_${level}.json` });
  const [h, ...rows] = j;
  const idx = Object.fromEntries(h.map((k, i) => [k, i]));
  const m = new Map();
  for (const r of rows) {
    const geoid = level === 'county' ? r[idx.state] + r[idx.county] : r[idx.state] + r[idx.county] + r[idx.tract];
    const o = {};
    for (const k of h) if (/_\d{3}E$/.test(k)) { const base = k.slice(0, -1); o[k] = { e: NULL_E(r[idx[k]]) ? null : +r[idx[k]], m: r[idx[base + 'M']] === undefined || r[idx[base + 'M']] === null ? null : +r[idx[base + 'M']] }; }
    m.set(geoid, o);
  }
  return m;
}
function pickVars(vars, table, tableSpec) {
  const sel = {};
  for (const [name, { re, n }] of Object.entries(tableSpec.sel)) {
    const hit = Object.entries(vars).filter(([, lab]) => re.test(lab)).map(([k]) => k);
    if (hit.length !== n) throw new Error(`${table}: selector ${name} matched ${hit.length} variables, expected ${n}: ${hit.join(',')}`);
    sel[name] = hit;
  }
  // overlap guard: no variable may belong to two selectors that are summed together (employed/unemployed are disjoint by label)
  return sel;
}

/** sum components -> {value, moe, parts, missing} using Census zero rule; component = {e,m}; MOE sentinel -555555555 (controlled) = 0 */
function aggregate(comps) {
  const parts = [];
  let missing = 0; let ctrl = 0;
  for (const c of comps) {
    if (!c || c.e === null) { missing++; continue; }
    let m = c.m;
    if (m === null || m === undefined) { missing++; continue; }
    if (m < 0) { m = 0; ctrl++; } // -555555555: estimate controlled to the Population Estimates, MOE not applicable (zero contribution)
    parts.push({ value: c.e, moe: m });
  }
  if (missing) return { value: null, moe: null, missing };
  const a = REL.aggregateEstimates(parts, { zeroRule: true });
  return { value: a.value, moe: a.moe, missing: 0, n_components: parts.length, controlled: parts.length > 0 && ctrl === parts.length };
}

const LEVELS = ['county', 'tract'];
const PARTS = path.join(CACHE, 'parts'); fs.mkdirSync(PARTS, { recursive: true });
const codeHash = sha1([fs.readFileSync(new URL(import.meta.url)), fs.readFileSync(new URL('./lib/indicators.mjs', import.meta.url)), fs.readFileSync(path.join(ROOT, 'lib', 'reliability.ts')), JSON.stringify(CLASS.pools)].join('|'));
const inputKey = (year) => sha1(codeHash + '|' + fs.readdirSync(RAW).filter((f) => f.startsWith(`acs5_${year}_`) || f.startsWith(`grp_${year}_`)).sort().map((f) => `${f}:${fs.statSync(path.join(RAW, f)).size}`).join(','));
let reused = 0;
const TRACT_FIRST_VINTAGE = 2011; // ACS 2006-2010 (vintage 2010) is published on 2000 census tracts: no tract pools
const ALL20 = Object.keys(CLASS.tracts); const ALL10 = Object.keys(CLASS.tracts_2010);
const acsRows = []; const incomplete = []; const info = { vintages: {} };

function emit(row) { acsRows.push(row); }

function classify(row, extra = {}) {
  const input = {
    value: row.value, moe: row.moe, moe_level: 0.90, unit: row.unit === 'percent' ? 'percent_0_100' : row.unit,
    source_family: extra.family || 'acs', geography_level: 'region', race: row.race_group, year: row.year,
    group_population: row.group_population, n_numerator: row.numerator, n_denominator: row.denominator,
    suppressed: row.suppressed, suppression_reason: row.suppression_reason, zero_is_exact: extra.exact || false,
  };
  const r = REL.classifyReliability(input);
  row.reliability_status = r.status; row.reliability_reason = r.reason; row.reliability_code = r.reason_code;
  row.cv = r.cv == null ? null : +r.cv.toFixed(4);
  row.ci95_low = r.ci95 ? +r.ci95[0].toFixed(4) : null; row.ci95_high = r.ci95 ? +r.ci95[1].toFixed(4) : null;
  row.effective_n = r.effective_n == null ? null : +r.effective_n.toFixed(1);
  if (r.caveats && r.caveats.length) row.reliability_caveats = r.caveats;
  return r;
}

for (const year of YEARS) {
  const partFile = path.join(PARTS, `acs_${year}.json`); const key = inputKey(year);
  if (fs.existsSync(partFile)) { const part = JSON.parse(fs.readFileSync(partFile, 'utf8')); if (part.key === key) { for (const r of part.rows) acsRows.push(r); incomplete.push(...part.incomplete); info.vintages[year] = part.vint; reused++; console.log('ACS', year, 'unchanged inputs: reused', part.rows.length, 'rows'); continue; } }
  const rowsStart = acsRows.length; const incStart = incomplete.length;
  const vint = (info.vintages[year] = { tables: {}, skipped: [] });
  // 1. fetch everything for this vintage
  const data = {}; // data[level][table][letter|'base'] = Map
  const sel = {};
  for (const level of LEVELS) data[level] = {};
  for (const [table, spec] of Object.entries(TABLES)) {
    if (spec.minYear && year < spec.minYear) { vint.skipped.push(`${table}: first published ACS 5-year ${spec.minYear}`); continue; }
    try {
      const letters = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'];
      sel[table] = {};
      for (const L of letters) sel[table][L] = pickVars(await groupVars(year, table, L), table + L, spec);
      if (spec.base) sel[table].base = pickVars(await groupVars(year, table, ''), table, spec);
      for (const level of LEVELS) {
        data[level][table] = {};
        if (level === 'tract' && year < TRACT_FIRST_VINTAGE) continue;
        for (const L of letters) data[level][table][L] = await fetchTable(year, table, L, level);
        if (spec.base) data[level][table].base = await fetchTable(year, table, '', level);
      }
      vint.tables[table] = 'ok';
    } catch (e) { vint.skipped.push(`${table}: ${e.message.slice(0, 120)}`); delete data.county[table]; delete data.tract[table]; }
  }
  // tract geography of this vintage: the pools hold 2020-tract members (ACS 2018-2022 on) and 2010-tract members (2011-2021); pick the list the data covers completely
  let tractVersion = null; let tractVersionNote = null;
  const tIds = data.tract.B01001?.base ? new Set(data.tract.B01001.base.keys()) : null;
  if (year < TRACT_FIRST_VINTAGE) tractVersionNote = `ACS ${year - 4}-${year} is published on 2000 census tracts; the pools are defined on 2010 and 2020 tracts (no 2000-tract classification built)`;
  else if (tIds) {
    if (ALL20.every((g) => tIds.has(g))) tractVersion = '2020';
    else if (ALL10.every((g) => tIds.has(g))) tractVersion = '2010';
    else tractVersionNote = `tract ids of ACS ${year - 4}-${year} cover neither the 2020 nor the 2010 tract list (${ALL10.filter((g) => !tIds.has(g)).length} of 532 2010 tracts missing)`;
  } else tractVersionNote = 'tract table not available';
  vint.tract_version = tractVersion; if (tractVersionNote) vint.skipped.push('tract pools: ' + tractVersionNote);
  const membersOf = (pool) => (pool.level === 'tract' ? (tractVersion === '2010' ? pool.members_2010 : pool.members) : pool.members);
  // 2. aggregate
  const compsFor = (level, table, race, selName, members) => {
    // returns components list for (race x selector x members); 'all' uses the base table when present else the sum of letters A-G
    const comps = [];
    const letters = race === 'all' ? (TABLES[table].base ? ['base'] : SUM_LETTERS) : [RACES.find((r) => r.g === race).L];
    for (const L of letters) {
      const vars = sel[table][L][selName];
      const mp = data[level][table][L];
      for (const gid of members) { const rec = mp.get(gid); if (!rec) { comps.push(null); continue; } for (const v of vars) comps.push(rec[v] || null); }
    }
    return comps;
  };
  const stateCache = new Map();
  const sumFor = (poolKey, table, race, names) => {
    const key = `${poolKey}|${table}|${race}|${names.join('+')}|${tractVersion}`;
    if (stateCache.has(key)) return stateCache.get(key);
    const pool = POOLS[poolKey];
    const comps = names.flatMap((n) => compsFor(pool.level, table, race, n, membersOf(pool)));
    const r = aggregate(comps);
    r.n_members = membersOf(pool).length;
    stateCache.set(key, r);
    return r;
  };
  const raceList = [...RACES.map((r) => r.g), 'all'];
  const label = (g) => (g === 'all' ? 'All' : RACES.find((r) => r.g === g).label);
  const basis = (g) => (g === 'all' ? ALL_BASIS : RACES.find((r) => r.g === g).basis);
  const POPKEY = (p, r) => sumFor(p, 'B01001', r, ['total']);
  for (const [poolKey, pool] of Object.entries(POOLS)) {
    if (pool.level === 'tract' && !tractVersion) continue; // reason recorded in the vintage report
    for (const race of raceList) {
      const popGroup = data[pool.level].B01001 ? POPKEY(poolKey, race) : null; // group population in the pooled area (ACS B01001 race table)
      for (const ind of IND) {
        if (!data[pool.level][ind.table]) continue; // table not published in this vintage
        const N = sumFor(poolKey, ind.table, race, ind.num);
        const D = ind.den ? sumFor(poolKey, ind.table, race, ind.den) : null;
        const base = {
          indicator_id: `rural_pool_${ind.id}`, label: ind.label, domain: ind.domain, race_group: race, raceth_label: label(race), race_basis: basis(race),
          unit: ind.unit, year, geography_level: 'region', geography_id: `rural_pool:${poolKey}`, geography_name: pool.label,
          pooled: true, pool_key: poolKey, pool_level: pool.level, pool_role: pool.role, n_members: membersOf(pool).length, ...(pool.level === 'tract' ? { pool_tract_vintage: tractVersion } : {}),
          source: `ACS ${year - 4}-${year} 5-year estimates, summed over the pool's ${pool.level === 'county' ? 'counties' : 'census tracts'} (pooled area, not a local value)`,
          group_population: popGroup && popGroup.value !== null ? popGroup.value : null,
        };
        if (N.value === null || (D && D.value === null)) { incomplete.push({ year, pool: poolKey, race, indicator: ind.id, missing: N.missing + (D ? D.missing : 0) }); emit({ ...base, value: null, moe: null, suppressed: true, suppression_reason: 'incomplete_components' }); continue; }
        let row;
        if (!D) {
          row = { ...base, value: N.value, moe: +N.moe.toFixed(2), suppressed: false, suppression_reason: null, decimals: 0 };
          if (N.controlled) row.estimate_controlled = true;
        } else if (D.value === 0) {
          row = { ...base, value: null, moe: null, numerator: N.value, denominator: 0, suppressed: true, suppression_reason: 'zero_denominator', decimals: 1 };
        } else {
          const p = N.value / D.value;
          const moeP = REL.shareMoe(N.value, N.moe, D.value, D.moe);
          row = { ...base, value: +(100 * p).toFixed(4), moe: +(100 * moeP).toFixed(3), numerator: N.value, numerator_moe: +N.moe.toFixed(2), denominator: D.value, denominator_moe: +D.moe.toFixed(2), suppressed: false, suppression_reason: null, decimals: 1 };
        }
        classify(row, row.estimate_controlled ? { family: 'pep' } : {});
        emit(row);
      }
      // composition and state-share indicators (population based)
      if (data[pool.level].B01001) {
        const tot = sumFor(poolKey, 'B01001', 'all', ['total']); const st = sumFor('nebraska', 'B01001', race, ['total']);
        const mk = (id, label, N_, D_, domain = 'demographics') => {
          if (N_.value === null || D_.value === null) return;
          const base = { indicator_id: `rural_pool_${id}`, label, domain, race_group: race, raceth_label: label_(race), race_basis: basis(race), unit: 'percent', year, geography_level: 'region', geography_id: `rural_pool:${poolKey}`, geography_name: pool.label, pooled: true, pool_key: poolKey, pool_level: pool.level, pool_role: pool.role, n_members: membersOf(pool).length, ...(pool.level === 'tract' ? { pool_tract_vintage: tractVersion } : {}), source: `ACS ${year - 4}-${year} 5-year estimates, summed over the pool's ${pool.level === 'county' ? 'counties' : 'census tracts'} (pooled area, not a local value)`, group_population: N_.value };
          if (D_.value === 0) return;
          const p = N_.value / D_.value; const moeP = REL.shareMoe(N_.value, N_.moe, D_.value, D_.moe);
          const row = { ...base, value: +(100 * p).toFixed(4), moe: +(100 * moeP).toFixed(3), numerator: N_.value, numerator_moe: +N_.moe.toFixed(2), denominator: D_.value, denominator_moe: +D_.moe.toFixed(2), suppressed: false, suppression_reason: null, decimals: 1 };
          classify(row); emit(row);
        };
        const label_ = label;
        if (race !== 'all') mk('population_share_of_area', "Group's share of the pooled area's population", popGroup, tot);
        if (poolKey !== 'nebraska') mk('share_of_state_group', "Share of the state's group population who live in the pooled area", popGroup, st);
      }
    }
  }
  writeAtomic(partFile, JSON.stringify({ key, rows: acsRows.slice(rowsStart), incomplete: incomplete.slice(incStart), vint }));
  stage('acs ' + year);
  console.log('ACS', year, 'rows so far', acsRows.length, vint.skipped.length ? 'skipped: ' + vint.skipped.join('; ') : '');
}

// ---- Decennial 2010 and 2020 (exact counts) -----------------------------------------------------------------------------------------
const DECV = {
  2020: { dataset: '2020/dec/dhc', vars: { all: 'P3_001N', black: 'P3_003N', aian: 'P3_004N', asian: 'P3_005N', nhpi: 'P3_006N', other: 'P3_007N', multiracial: 'P3_008N', white: 'P5_003N', hispanic: 'P5_010N' }, tables: 'DHC P3 and P5', cache: 'dhc2020_p3p5' },
  2010: { dataset: '2010/dec/sf1', vars: { all: 'P003001', black: 'P003003', aian: 'P003004', asian: 'P003005', nhpi: 'P003006', other: 'P003007', multiracial: 'P003008', white: 'P005003', hispanic: 'P005010' }, tables: 'SF1 P3 and P5', cache: 'sf1_2010_p3p5' },
};
const decData = {};
for (const [yr, cfg] of Object.entries(DECV)) {
  decData[yr] = {};
  for (const level of LEVELS) {
    const vars = [...new Set(Object.values(cfg.vars))];
    const geo = level === 'county' ? 'for=county:*&in=state:31' : 'for=tract:*&in=state:31&in=county:*';
    const j = await census(`${cfg.dataset}?get=NAME,${vars.join(',')}&${geo}`, { cacheName: `${cfg.cache}_${level}.json` });
    const [h, ...rows] = j; const idx = Object.fromEntries(h.map((k, i) => [k, i]));
    const m = new Map();
    for (const r of rows) m.set(level === 'county' ? r[idx.state] + r[idx.county] : r[idx.state] + r[idx.county] + r[idx.tract], Object.fromEntries(vars.map((v) => [v, +r[idx[v]]])));
    decData[yr][level] = m;
  }
}
const decRows = [];
const decMembers = (pool, yr) => (pool.level === 'tract' && +yr === 2010 ? pool.members_2010 : pool.members);
const decSum = (yr, poolKey, race) => { const pool = POOLS[poolKey]; let s = 0; for (const g of decMembers(pool, yr)) { const rec = decData[yr][pool.level].get(g); if (!rec) throw new Error('decennial record missing ' + g); s += rec[DECV[yr].vars[race]]; } return s; };
for (const yr of [2010, 2020]) {
  for (const [poolKey, pool] of Object.entries(POOLS)) {
    for (const race of [...RACES.map((r) => r.g), 'all']) {
      const n = decSum(yr, poolKey, race); const tot = decSum(yr, poolKey, 'all'); const st = decSum(yr, 'nebraska', race);
      const lab = race === 'all' ? 'All' : RACES.find((r) => r.g === race).label;
      const bas = race === 'all' ? ALL_BASIS : RACES.find((r) => r.g === race).basis;
      const base = { domain: 'demographics', race_group: race, raceth_label: lab, race_basis: bas + ` (${yr} Census; White = non-Hispanic White alone)`, year: +yr, geography_level: 'region', geography_id: `rural_pool:${poolKey}`, geography_name: pool.label, pooled: true, pool_key: poolKey, pool_level: pool.level, pool_role: pool.role, n_members: decMembers(pool, yr).length, ...(pool.level === 'tract' ? { pool_tract_vintage: +yr === 2010 ? '2010' : '2020' } : {}), source: `${yr} Census ${DECV[yr].tables}, exact counts summed over the pool (pooled area, not a local value)`, group_population: n, suppressed: false, suppression_reason: null };
      const r1 = { ...base, indicator_id: 'rural_pool_dec_population', label: 'Population, decennial Census count (pooled area)', unit: 'count', value: n, moe: null, decimals: 0 };
      classify(r1, { family: 'decennial', exact: true }); decRows.push(r1);
      if (race !== 'all' && tot > 0) { const r2 = { ...base, indicator_id: 'rural_pool_dec_population_share_of_area', label: "Group's share of the pooled area's population, decennial Census (pooled area)", unit: 'percent', value: +(100 * n / tot).toFixed(4), moe: null, numerator: n, denominator: tot, decimals: 1 }; classify(r2, { family: 'decennial', exact: true }); decRows.push(r2); }
      if (poolKey !== 'nebraska' && st > 0) { const r3 = { ...base, indicator_id: 'rural_pool_dec_share_of_state_group', label: "Share of the state's group population who live in the pooled area, decennial Census (pooled area)", unit: 'percent', value: +(100 * n / st).toFixed(4), moe: null, numerator: n, denominator: st, decimals: 1 }; classify(r3, { family: 'decennial', exact: true }); decRows.push(r3); }
    }
  }
}

// ---- write -----------------------------------------------------------------------------------------------------------------------
const DATA = path.join(ROOT, 'public', 'data');
const canon = (rows) => rows.sort((a, b) => (a.indicator_id + a.pool_key + a.race_group + a.year).localeCompare(b.indicator_id + b.pool_key + b.race_group + b.year));
// Staged-row slimming (shard headroom is tight; Cloudflare Pages serves files up to 25 MiB): drop fields that are constants of the pool or the indicator
// (they live in geo_rural_classification.json `pools` and in rural_indicator_metadata.json), shorten the source to a slug, omit nulls.
const SLIM_DROP = new Set(['race_basis', 'pool_role', 'pool_level', 'decimals']);
const slim = (r, srcSlug) => { const o = {}; for (const [k, v] of Object.entries(r)) { if (SLIM_DROP.has(k) || v === null || v === undefined) continue; o[k] = v; } o.source = srcSlug; o.value = r.value; o.moe = r.moe ?? null; return o; };
const acsSlim = canon(acsRows).map((r) => slim(r, 'acs5_pooled_rural')); const decSlim = canon(decRows).map((r) => slim(r, 'census_decennial_pooled_rural'));
const ACS_SPLIT = 2017; // two files so that each stays well under 25 MiB
const acsA = acsSlim.filter((r) => r.year < ACS_SPLIT), acsB = acsSlim.filter((r) => r.year >= ACS_SPLIT);
const outRes = [writeIfChanged(path.join(DATA, 'geo_indicators_rural_pooled_acs5_2010_2016.json'), JSON.stringify(acsA))];
outRes.push(writeIfChanged(path.join(DATA, 'geo_indicators_rural_pooled_acs5_2017_2024.json'), JSON.stringify(acsB)));
outRes.push(writeIfChanged(path.join(DATA, 'geo_indicators_rural_pooled_dec.json'), JSON.stringify(decSlim)));
for (const f of ['geo_indicators_rural_pooled_acs5.json', 'geo_indicators_rural_pooled_dec2020.json']) { const o = path.join(DATA, f); if (fs.existsSync(o)) fs.unlinkSync(o); } // superseded files
const tally = (rows) => rows.reduce((a, r) => { const k = r.suppressed ? 'suppressed' : r.reliability_status; a[k] = (a[k] || 0) + 1; return a; }, {});
const byYear = {}; for (const r of acsRows) byYear[r.year] = (byYear[r.year] || 0) + 1;
stage('decennial and write');
const report = { built_at: new Date().toISOString(), outputs: outRes, vintages_reused_from_cache: reused, stage_timings: stageLog(), peak_rss_mb: Math.round(process.resourceUsage().maxRSS / 1024), years: YEARS, acs_rows: acsRows.length, acs_rows_by_vintage: byYear, dec_rows: decRows.length, acs_status: tally(acsRows), dec_status: tally(decRows), incomplete_cells: incomplete.length, incomplete_examples: incomplete.slice(0, 10), vintages: info.vintages };
fs.mkdirSync(path.join(ROOT, 'scripts/data-pull/rural/reports'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'scripts/data-pull/rural/reports/pooled-build.json'), JSON.stringify(report, null, 1));
console.log(JSON.stringify({ acs_rows: acsRows.length, by_vintage: byYear, dec_rows: decRows.length, acs_status: report.acs_status, dec_status: report.dec_status, incomplete: incomplete.length }, null, 1));
for (const [y, v] of Object.entries(info.vintages)) if (v.skipped.length) console.log(y, 'skipped:', v.skipped.join(' | '));
