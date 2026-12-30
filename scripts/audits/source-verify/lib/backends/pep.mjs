// source-verify / lib / backends / pep.mjs   (Wave 2C)
// Census Population Estimates Program (PEP). Three API families are re-derived exhaustively (one call per endpoint and level returns every geography and period):
//   vintage 2019 population by race / origin  (api.census.gov/data/2019/pep/charagegroups, AGEGROUP=0 SEX=0): pep_v2019_population, _share, _alone_or_in_combination (state + county, 2010-2019)
//   vintage 2019 total population + density   (api.census.gov/data/2019/pep/population: state, county, place): pep_v2019_population (all), pep_v2019_population_density
//   vintage 2019 components of change         (api.census.gov/data/2019/pep/components, PERIOD_CODE 2..10 = July-June years 2011-2019): pep_components_* and the deaths / death rate of nea_vital_pep_*
//   vintage 2025 characteristics (pep/charv)  state: the demographics.pep_* staging series (population by race, share, age shares 65+ and under 18)
// Generators: scripts/data-pull/demographics/pull_pep.mjs, pep_charv.mjs; vital_deaths/pull_pep_deaths.py. NOT reachable through an API (reason bulk_file_not_api, the standing
// API-only rule): the 2020-2025 components of change (co-est2025-alldata.csv: the API publishes no components after vintage 2019), the 2021-2024 deaths (co-est2024-alldata.csv) and the
// births / crude birth rate of nea_births_pep_* (the newest vintage per period from the co-est files: values differ from the vintage-2019 API, e.g. Nebraska 2011 25,717 vs 25,722).
// Never writes public/data, never applies a fix.
import fs from 'node:fs';
import path from 'node:path';
import { PUBLIC_DATA } from '../paths.mjs';
import { smallGet, num, emit } from './small-common.mjs';

export const SYSTEM = 'census-pep';
const API = 'https://api.census.gov/data';
const KEY = { name: 'key', env: 'CENSUS_API_KEY' };
const GEOQ = { state: 'for=state:31', county: 'for=county:*&in=state:31', place: 'for=place:*&in=state:31' };
// served race group -> [RACE, HISP] of pep/charagegroups (pull_pep.mjs GROUPS / AOIC)
const GROUPS = { all: ['0', '0'], white: ['1', '1'], black: ['2', '0'], aian: ['3', '0'], asian: ['4', '0'], nhpi: ['5', '0'], multiracial: ['6', '0'], hispanic: ['0', '2'] };
const AOIC = { white: ['7', '0'], black: ['8', '0'], aian: ['9', '0'], asian: ['10', '0'], nhpi: ['11', '0'] };
const COMP = { pep_components_births: 'BIRTHS', pep_components_deaths: 'DEATHS', pep_components_natural_increase: 'NATURALINC', pep_components_international_migration: 'INTERNATIONALMIG', pep_components_domestic_migration: 'DOMESTICMIG', pep_components_net_migration: 'NETMIG', nea_vital_pep_deaths: 'DEATHS', nea_vital_pep_death_rate: 'RDEATH' };
const V25 = { white: ['002', '1'], black: ['004', '0'], aian: ['006', '0'], asian: ['012', '0'], nhpi: ['050', '0'], multiracial: ['102', '0'], hispanic: ['001', '2'], all: ['001', '0'] };
const SERIES = ['pep_v2019_population', 'pep_v2019_population_share', 'pep_v2019_population_alone_or_in_combination', 'pep_v2019_population_density', ...Object.keys(COMP), 'nea_births_pep_births_count', 'nea_births_pep_crude_birth_rate',
  'demographics.pep_population_total', 'demographics.pep_population_share', 'demographics.pep_pct_65plus_by_race', 'demographics.pep_pct_under18_by_race', 'nea_demographics_pep_population'];
export const PEP_SERIES = SERIES;
export const claims = (id) => SERIES.includes(id);
const shortPlace = (n) => n.replace(/, Nebraska$/, '').replace(/ (city|village|town|CDP|borough|municipality)$/i, '');
let bridge = null;
const loadBridge = () => bridge ??= new Map(JSON.parse(fs.readFileSync(path.join(PUBLIC_DATA, 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, '')).map((b) => [b.place_fips, b]));
const cityIdOf = (fips, name) => { const b = loadBridge().get(fips); return b ? b.city_id : 'City:' + shortPlace(name); };
const objs = (t) => { const h = t[0]; return t.slice(1).map((r) => Object.fromEntries(h.map((c, i) => [c, r[i]]))); };

// ---------------------------------------------------------------- origin access (cached read-through)
export const urls = {
  charagegroups: (level) => `${API}/2019/pep/charagegroups?get=NAME,POP,DATE_CODE,RACE,HISP&${GEOQ[level]}&AGEGROUP=0&SEX=0`,
  population: (level) => `${API}/2019/pep/population?get=NAME,POP,DENSITY,DATE_CODE&${GEOQ[level]}`,
  components: (level) => `${API}/2019/pep/components?get=NAME,BIRTHS,DEATHS,NATURALINC,INTERNATIONALMIG,DOMESTICMIG,NETMIG,RDEATH,PERIOD_CODE,PERIOD_DESC&${GEOQ[level]}`,
  charv: () => `${API}/2025/pep/charv?get=NAME,POP,YEAR,MONTH,POPGROUP,HISP,SEX,AGE&for=state:31&MONTH=7&SEX=0&AGE=0000&UNIVERSE=R`,
  charvAges: () => `${API}/2025/pep/charv?get=POP,YEAR,POPGROUP,HISP,AGE&for=state:31&MONTH=7&SEX=0&UNIVERSE=R`,
};
export function makeGetter({ rec } = {}) {
  const memo = new Map();
  return async (kind, level) => {
    const k = `${kind}|${level || ''}`;
    if (memo.has(k)) return memo.get(k);
    const vintage = kind.startsWith('charv') ? '2025' : '2019';
    const r = await smallGet({ source: 'census', vintage, url: urls[kind](level), keyParam: KEY, gapMs: 270, rateBucket: 'census' });
    rec?.noteOrigin(SYSTEM, `${vintage}/pep/${kind}`, vintage, r.fetched_at, r.from);
    const out = r.status === 'missing' ? { missing: true } : r.status === 'blocked' ? { blocked: true } : r.status !== 'ok' || !Array.isArray(r.body) ? { nf: true } : { rows: objs(r.body) };
    memo.set(k, out);
    return out;
  };
}

// ---------------------------------------------------------------- tables built from the responses
const gidOf = (level, x) => (level === 'state' ? '31' : level === 'county' ? '31' + x.county : cityIdOf('31' + x.place, x.NAME));
/** charagegroups rows -> Map(`${gid}|${year}` -> Map(`${RACE}|${HISP}` -> POP)); year = 2007 + DATE_CODE (codes under 3 are the census base / April 2010 estimates, not staged) */
export function indexChar(rows, level) {
  const m = new Map();
  for (const x of rows) { const dc = Number(x.DATE_CODE); if (dc < 3) continue; const k = `${gidOf(level, x)}|${2007 + dc}`; const a = m.get(k) ?? m.set(k, new Map()).get(k); a.set(`${x.RACE}|${x.HISP}`, num(x.POP)); }
  return m;
}
/** population rows -> Map(`${gid}|${year}` -> { pop, density }) */
export function indexPop(rows, level) {
  const m = new Map();
  for (const x of rows) { const dc = Number(x.DATE_CODE); if (dc < 3) continue; m.set(`${gidOf(level, x)}|${2007 + dc}`, { pop: num(x.POP), density: num(x.DENSITY) }); }
  return m;
}
/** components rows -> Map(`${gid}|${year}` -> row); year = 2009 + PERIOD_CODE (period 2 = 7/1/2010-6/30/2011 -> 2011) */
export function indexComp(rows, level) {
  const m = new Map();
  for (const x of rows) { const pc = Number(x.PERIOD_CODE); if (pc < 2) continue; m.set(`${gidOf(level, x)}|${2009 + pc}`, x); }
  return m;
}
const ageOf = (code) => (code === '0001' ? 0 : code === '8599' ? 85 : Number(code) / 100);
/** charvAges rows -> Map(`${POPGROUP}|${HISP}|${YEAR}` -> { all, byAge: Map(age -> POP) }); AGE 0001 = under 1, 0100 = age 1 ... 8599 = 85 and over */
export function indexAges(rows) {
  const m = new Map();
  for (const x of rows) {
    if (!/^\d{4}$/.test(x.AGE)) continue;
    const k = `${x.POPGROUP}|${x.HISP}|${x.YEAR}`; const a = m.get(k) ?? m.set(k, { all: null, byAge: new Map() }).get(k);
    if (x.AGE === '0000') a.all = num(x.POP); else a.byAge.set(ageOf(x.AGE), num(x.POP) ?? 0);
  }
  return m;
}
/** age profile of a served race group: black / hispanic as published (any origin / Hispanic), white = White alone minus White alone Hispanic (the API publishes no age detail for HISP=1) */
export function ageProfile(idx, race, year) {
  const g = (pg, hi) => idx.get(`${pg}|${hi}|${year}`);
  if (race === 'white') {
    const a = g('002', '0'), h = g('002', '2'); if (!a || !h) return null;
    const byAge = new Map(); for (const [age, v] of a.byAge) byAge.set(age, v - (h.byAge.get(age) || 0));
    return { all: a.all - h.all, byAge };
  }
  const p = V25[race]; return p ? g(p[0], p[1]) ?? null : null;
}
const shareAges = (prof, lo, hi) => { let t = 0; for (const [age, v] of prof.byAge) if (age >= lo && age <= hi) t += v; return prof.all > 0 ? (100 * t) / prof.all : null; };

const BULK = 'bulk_file_not_api';
const O = (value, transform = null, extra = {}) => ({ found: value !== null && value !== undefined, value: value ?? null, transform, directlyPublished: !transform, suppressByRule: null, ...extra });

export async function verifyServed({ byLevel, idIn, meta, levels, years, rec, getter }) {
  const memo = new Map();
  const get = async (kind, level) => { const k = `${kind}|${level || ''}`; if (!memo.has(k)) { const t = await getter(kind, level); memo.set(k, t.rows ? { t, ...(kind === 'charagegroups' ? { idx: indexChar(t.rows, level) } : kind === 'population' ? { idx: indexPop(t.rows, level) } : kind === 'components' ? { idx: indexComp(t.rows, level) } : kind === 'charv' ? { idx: new Map(t.rows.map((x) => [`${x.POPGROUP}|${x.HISP}|${x.YEAR}`, num(x.POP)])) } : { idx: indexAges(t.rows) }) } : { t }); } return memo.get(k); };
  for (const level of levels.filter((l) => ['state', 'county', 'place'].includes(l))) {
    const L = byLevel.get(level); if (!L) continue;
    for (const year of [...L.keys()].sort()) {
      if (years && !years.includes(String(year))) continue;
      for (const [id, rows] of L.get(year)) {
        if (!idIn.has(id)) continue;
        const decimals = meta.get(id)?.decimals ?? null;
        for (const r of rows) {
          const yr = String(year);
          const unv = (reason) => rec.unverifiableCell({ id, level, year: yr, served: r, reason });
          const blockedOf = (g) => (g.idx ? null : g.t.missing ? 'cache_miss_offline' : g.t.blocked ? 'source_blocked' : 'origin_not_published');
          let o = null;
          if (/^nea_births_pep_/.test(id)) { unv(BULK); continue; }
          if (id in COMP) {
            if (!['state', 'county'].includes(level) || year >= 2020) { unv(BULK); continue; }   // the API publishes components for vintage 2019 only (July-June 2011-2019)
            const g = await get('components', level); const b = blockedOf(g);
            if (b) { emit({ rec, id, level, year: yr, r, decimals, origin: null, blocked: b }); continue; }
            const x = g.idx.get(`${r.gid}|${year}`); o = O(x ? num(x[COMP[id]]) : null);
            if (id === 'nea_vital_pep_death_rate' && o.found && typeof r.value === 'number') {   // the API prints RDEATH to 8 decimals, the county totals file the generator read to 10: a difference inside half a unit of the origin's own precision is the same published number
              const d = (String(x[COMP[id]]).split('.')[1] || '').length; const diff = Math.abs(r.value - o.value);
              if (diff > 0 && diff <= 0.5 * 10 ** -d + 1e-12) o = O(r.value, `origin_published_to_${d}_decimals`);
            }
            emit({ rec, id, level, year: yr, r, decimals, origin: o, root: x ? null : 'period_not_in_origin', request: `api.census.gov 2019/pep/components ${level} ${r.gid} PERIOD_CODE=${year - 2009} ${COMP[id]}` }); continue;
          }
          if (id === 'pep_v2019_population_density') {
            const g = await get('population', level); const b = blockedOf(g);
            if (b) { emit({ rec, id, level, year: yr, r, decimals, origin: null, blocked: b }); continue; }
            const x = g.idx.get(`${r.gid}|${year}`); o = O(x ? x.density : null);
            emit({ rec, id, level, year: yr, r, decimals, origin: o, root: x ? null : 'area_not_in_origin', request: `api.census.gov 2019/pep/population ${level} ${r.gid} DATE_CODE=${year - 2007} DENSITY` }); continue;
          }
          if (id.startsWith('pep_v2019_population')) {
            if (level === 'place') {
              if (id !== 'pep_v2019_population') { unv('no_origin_rule_for_cell'); continue; }
              const g = await get('population', level); const b = blockedOf(g);
              if (b) { emit({ rec, id, level, year: yr, r, decimals, origin: null, blocked: b }); continue; }
              const x = g.idx.get(`${r.gid}|${year}`);
              emit({ rec, id, level, year: yr, r, decimals, origin: O(x ? x.pop : null), root: x ? null : 'area_not_in_origin', request: `api.census.gov 2019/pep/population place ${r.gid} DATE_CODE=${year - 2007} POP` }); continue;
            }
            const g = await get('charagegroups', level); const b = blockedOf(g);
            if (b) { emit({ rec, id, level, year: yr, r, decimals, origin: null, blocked: b }); continue; }
            const m = g.idx.get(`${r.gid}|${year}`);
            const grp = (id === 'pep_v2019_population_alone_or_in_combination' ? AOIC : GROUPS)[r.race];
            if (!grp) { unv('no_origin_rule_for_cell'); continue; }
            const v = m ? m.get(grp.join('|')) : undefined;
            if (id === 'pep_v2019_population_share') {
              const all = m ? m.get('0|0') : undefined;
              o = v === undefined || v === null || !(all > 0) ? O(null) : all >= 100 ? O((100 * v) / all, 'share_pct_race_over_total') : O((100 * v) / all, 'share_pct_race_over_total', { suppressByRule: 'low_n' });
            } else o = O(v ?? null);
            emit({ rec, id, level, year: yr, r, decimals, origin: o, root: m ? null : 'area_not_in_origin', request: `api.census.gov 2019/pep/charagegroups ${level} ${r.gid} DATE_CODE=${year - 2007} RACE=${grp[0]} HISP=${grp[1]}` }); continue;
          }
          if (id === 'demographics.pep_population_total' || id === 'demographics.pep_population_share') {
            const g = await get('charv', 'state'); const b = blockedOf(g);
            if (b) { emit({ rec, id, level, year: yr, r, decimals, origin: null, blocked: b }); continue; }
            const p = V25[r.race]; if (!p || level !== 'state') { unv('no_origin_rule_for_cell'); continue; }
            const n = g.idx.get(`${p[0]}|${p[1]}|${year}`) ?? null, tot = g.idx.get(`001|0|${year}`);
            o = id.endsWith('total') ? O(n) : (n !== null && tot > 0 && r.race !== 'all' ? O((100 * n) / tot, 'share_pct_race_over_total') : O(null));
            let root = null;   // diagnosis (never an excuse): does the served value follow the non-Hispanic race-alone basis instead of any origin?
            if (o.found && typeof r.value === 'number' && p[1] === '0') { const alt = g.idx.get(`${p[0]}|1|${year}`); const av = alt == null ? null : id.endsWith('total') ? alt : tot > 0 ? (100 * alt) / tot : null; if (av !== null && Math.abs(av - r.value) <= 0.5 * 10 ** -Math.max(decimals ?? 0, 4)) root = 'served_is_race_alone_non_hispanic_basis_while_the_series_other_races_use_any_origin'; }
            emit({ rec, id, level, year: yr, r, decimals, origin: o, root, request: `api.census.gov 2025/pep/charv state:31 YEAR=${year} POPGROUP=${p[0]} HISP=${p[1]}` }); continue;
          }
          if (id === 'demographics.pep_pct_65plus_by_race' || id === 'demographics.pep_pct_under18_by_race') {
            const g = await get('charvAges', 'state'); const b = blockedOf(g);
            if (b) { emit({ rec, id, level, year: yr, r, decimals, origin: null, blocked: b }); continue; }
            if (level !== 'state') { unv('no_origin_rule_for_cell'); continue; }
            const prof = ageProfile(g.idx, r.race, year); const is65 = id.includes('65plus');
            const v = prof ? (is65 ? shareAges(prof, 65, 85) : shareAges(prof, 0, 17)) : null;
            o = v !== null ? O(v, 'share_pct_age_group_over_total') : O(null);
            // diagnosis (never an excuse): which cut-off reproduces the served value
            let root = null;
            if (prof && v !== null && typeof r.value === 'number' && Math.abs(v - r.value) > 0.005) { for (const [lo, hi, nm] of is65 ? [[60, 85, '60_plus'], [67, 85, '67_plus']] : [[0, 14, 'under_15'], [0, 15, 'under_16'], [0, 19, 'under_20']]) { const w = shareAges(prof, lo, hi); if (w !== null && Math.abs(w - r.value) <= 0.005) { root = `served_equals_share_${nm}_not_${is65 ? '65_plus' : 'under_18'}`; break; } } if (!root && r.race === 'white') root = 'white_non_hispanic_age_detail_not_published_served_value_not_reproduced'; }
            emit({ rec, id, level, year: yr, r, decimals, origin: o, root, request: `api.census.gov 2025/pep/charv state:31 YEAR=${year} race=${r.race} AGE ${is65 ? '>=65' : '<18'}` }); continue;
          }
          unv('no_origin_rule_for_cell');
        }
      }
    }
  }
}

export async function runBackend({ idIn, meta, byLevel, levels, years, rec, log }) {
  const getter = makeGetter({ rec });
  await verifyServed({ byLevel, idIn, meta, levels, years, rec, getter });
  log('pep: done');
}

// ---------------------------------------------------------------- breadcrumb recipes
export function recipeFor(id, entry) {
  if (!claims(id)) return null;
  const dec = Number.isInteger(entry.decimals) ? entry.decimals : 0;
  const common = {
    source: { system: SYSTEM, api: 'api.census.gov/data/{vintage}/pep/{charagegroups|population|components|charv}', dataset: 'PEP' },
    vintage: { rule: 'served year = the PEP estimate year (July 1); components: the July-June period ending in the served year; the newest vintage that covers the period is the origin' },
    rounding: { decimals: dec, tolerance: 'half a unit of the larger of the registry decimals and the decimals the served value is written with' },
    precision: { basis: 'published_margin_or_none', fields: [], note: 'PEP estimates carry no published margin of error' },
  };
  const key = (extra) => ({ credential_param: 'key', note: 'one call per endpoint and level returns every geography and period; the credential is appended by the cache layer to the outgoing request only', ...extra });
  if (id.startsWith('nea_births_pep_')) return { ...common, request: { template: 'https://www2.census.gov/programs-surveys/popest/datasets/{period}/counties/totals/co-est{vintage}-alldata.csv', note: 'BULK FILE, not an API: the newest vintage per period is used (BIRTHS / RBIRTH columns); reported bulk_file_not_api by the verifier' }, geography: { levels: ['state', 'county'] }, selection: { columns: id.endsWith('count') ? 'BIRTHS{year}' : 'RBIRTH{year}', rows: 'STATE=31, COUNTY 000 (state) or each county' }, transform: { id: 'published_value', formula: 'the published column of the county totals file' }, generator: ['scripts/data-pull/vital_births/pull_nchs_births.py'] };
  if (id.startsWith('nea_vital_pep_')) return { ...common, request: { template: 'https://api.census.gov/data/2019/pep/components?get=NAME,DEATHS,RDEATH,PERIOD_CODE&for={state:31|county:*&in=state:31} (2011-2019); co-est2024-alldata.csv bulk file for 2021-2024', ...key({}) }, geography: { levels: ['state', 'county'] }, selection: { fields: [id.endsWith('deaths') ? 'DEATHS' : 'RDEATH'], periods: 'PERIOD_CODE 2..10 = July-June 2011-2019 (API); 2021-2024 from the vintage-2024 county totals file (bulk)' }, transform: { id: 'published_value', formula: 'the published DEATHS (count) or RDEATH (deaths per 1,000 average residents) of the July-June period' }, generator: ['scripts/data-pull/vital_deaths/pull_pep_deaths.py'] };
  if (id in COMP) return { ...common, request: { template: 'https://api.census.gov/data/2019/pep/components?get=NAME,BIRTHS,DEATHS,NATURALINC,INTERNATIONALMIG,DOMESTICMIG,NETMIG,PERIOD_CODE&for={state:31|county:*&in=state:31} (2011-2019); co-est2025-alldata.csv bulk file for 2020-2025', ...key({}) }, geography: { levels: ['state', 'county'] }, selection: { field: COMP[id], periods: 'PERIOD_CODE 2..10 = July-June 2011-2019 (API); 2020-2025 from the vintage-2025 county totals file (bulk, no API after vintage 2019)' }, transform: { id: 'published_value', formula: 'the published component of change for the July-June period' }, generator: ['scripts/data-pull/demographics/pull_pep.mjs'] };
  if (id === 'pep_v2019_population_density') return { ...common, request: { template: 'https://api.census.gov/data/2019/pep/population?get=NAME,POP,DENSITY,DATE_CODE&for={state:31|county:*&in=state:31|place:*&in=state:31}', ...key({}) }, geography: { levels: ['state', 'county', 'place'] }, selection: { field: 'DENSITY', dates: 'DATE_CODE 3..12 = July 1 2010-2019' }, transform: { id: 'published_value', formula: 'DENSITY (people per square mile of land), rounded to 2 decimals' }, generator: ['scripts/data-pull/demographics/pull_pep.mjs'] };
  if (id.startsWith('pep_v2019_')) {
    const share = id.endsWith('share');
    return { ...common, request: { template: 'https://api.census.gov/data/2019/pep/{charagegroups?get=NAME,POP,DATE_CODE,RACE,HISP&AGEGROUP=0&SEX=0|population?get=NAME,POP,DENSITY,DATE_CODE}&for={state:31|county:*&in=state:31|place:*&in=state:31}', ...key({}) }, geography: { levels: id === 'pep_v2019_population' ? ['state', 'county', 'place'] : ['state', 'county'] }, selection: { fields: ['POP'], race: 'RACE / HISP of the race group (white = RACE 1 HISP 1; hispanic = RACE 0 HISP 2; alone-or-in-combination groups RACE 7..11)', dates: 'DATE_CODE 3..12 = July 1 2010-2019' }, transform: share ? { id: 'share_pct', formula: '100 x race population / all-race population; hidden (low_n) when the all-race population is under 100; rounded to 2 decimals' } : { id: 'published_value', formula: 'POP as published' }, generator: ['scripts/data-pull/demographics/pull_pep.mjs'] };
  }
  return { ...common, request: { template: 'https://api.census.gov/data/2025/pep/charv?get=NAME,POP,YEAR,MONTH,POPGROUP,HISP,SEX,AGE&for=state:31&MONTH=7&SEX=0&UNIVERSE=R[&AGE=0000]', ...key({}) }, geography: { levels: ['state'] }, selection: { fields: ['POP'], popgroup: 'POPGROUP / HISP of the race group (white 002/1, black 004/0, aian 006/0, asian 012/0, nhpi 050/0, multiracial 102/0, hispanic 001/2)', age: /65plus/.test(id) ? 'AGE >= 65' : /under18/.test(id) ? 'AGE < 18' : '0000 (all ages)' }, transform: /total|nea_demographics/.test(id) ? { id: 'published_value', formula: 'POP as published' } : { id: 'share_pct', formula: '100 x population of the group / population of the same race group (or of all races for the race share)' }, generator: ['scripts/data-pull/demographics/pep_charv.mjs (legacy staging series; no generator of its own in the repo)'] };
}
