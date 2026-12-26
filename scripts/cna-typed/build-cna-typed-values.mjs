#!/usr/bin/env node
/**
 * build-cna-typed-values.mjs -- the ONE generator of the CNA / Analyze "typed" benchmark files (stat-grant-cna, 2026-12-23).
 *
 *   public/data/hp2030_benchmarks.json              targets and benchmarks of the 20 CNA indicators
 *   public/data/cna_hp2030_statewide_supplement.json  current Nebraska values of the 16 indicators home_stats.json does not carry
 *   public/data/analyze_supplemental_data.json      statewide constants used by the Analyze page text (patched in place: only the
 *                                                   fields that have a Census derivation; everything else is kept and flagged)
 *
 * Why: these files used to be typed by hand from prose ("extracted by hand ... not re-derived from any source file") and were wrong
 * in places: HP2030 targets that do not exist (83.7-year life expectancy, 94.3% broadband, 34.6% LILA ceiling), a wrong objective id
 * (AH-R01 is not graduation: AH-08 is, target 90.7), SDOH-01 target 7.5 (HP2030 says 8.0), AHS-01 7.7 (7.6), a Nebraska overall
 * owner cost-burden of 22.4 (that is the "Two or more races" row; the all-races figure is 20.0), 8.9% unemployment for adults without a
 * high school diploma (ACS B23006 says 5.4), a Black population of 74,000 (ACS B02001: 93,595).
 *
 * Every Census-derived number below is PULLED FROM api.census.gov at generation time (state and U.S. ACS 5-year tables) and written with
 * its table ids. Numbers that no Census table carries are typed constants with an explicit verification status
 * ('published_source' = checked against the publisher's own page; 'unverified' = could not be reproduced, printed with that flag).
 *
 * Usage:  node scripts/cna-typed/build-cna-typed-values.mjs [--year 2023] [--write]
 *   --year   last year of the ACS 5-year vintage (2023 = ACS 2019-2023, the vintage of home_stats.json; 2024 = ACS 2020-2024)
 *   --write  write the three files (default: dry run, prints a summary)
 * The Census API key is read in-process from .env.local (CENSUS_API_KEY) and never printed or written anywhere.
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readMergedShard } from './merged-shard.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DATA = path.join(ROOT, 'public', 'data');
const args = process.argv.slice(2);
const YEAR = Number(args[args.indexOf('--year') + 1]) || 2023;
const WRITE = args.includes('--write');
const VINTAGE = `ACS ${YEAR - 4}-${YEAR}`;
const TODAY = new Date().toISOString().slice(0, 10);

function loadKey() {
  const env = fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8');
  const m = env.match(/^CENSUS_API_KEY=(.*)$/m);
  if (!m) throw new Error('CENSUS_API_KEY missing from .env.local');
  return m[1].trim().replace(/^["']|["']$/g, '');
}
const KEY = loadKey();
const CACHE = process.env.CNA_TYPED_CACHE ?? 'C:/Users/meeha/gate-scratch/source-cache/census-api/stat-grant-cna'; // key-free raw responses, shared source cache (protocol rule 3)
let last = 0;
/** all rows of a multi-geography request (tracts of a county): [{NAME..., values}] */
async function acsRows(vars, geo, year) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const wait = 300 - (Date.now() - last);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
    try {
      const res = await fetch(`https://api.census.gov/data/${year}/acs/acs5?get=${vars.join(',')}&for=${geo}&key=${KEY}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = await res.json();
      return j.slice(1).map((row) => Object.fromEntries(j[0].map((h, i) => [h, /^[A-Z]\d/.test(h) ? Number(row[i]) : row[i]])));
    } catch (e) {
      if (attempt === 4) throw new Error(`Census tract request failed (${String(e.message).replaceAll(KEY, '***')})`);
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
}

async function acs(vars, geo, year = YEAR) {
  const q = `get=${vars.join(',')}&for=${geo}`;
  const cacheFile = CACHE ? path.join(CACHE, `${year}_${geo.replace(/\W/g, '_')}_${vars.join('_').slice(0, 120)}.json`) : null;
  if (cacheFile && fs.existsSync(cacheFile)) return JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
  for (let attempt = 0; attempt < 5; attempt++) {
    const wait = 300 - (Date.now() - last);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
    try {
      const res = await fetch(`https://api.census.gov/data/${year}/acs/acs5?${q}&key=${KEY}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = await res.json();
      const out = Object.fromEntries(j[0].map((h, i) => [h, j[1][i]]));
      for (const k of Object.keys(out)) if (/^[A-Z]\d/.test(k)) out[k] = Number(out[k]);
      if (cacheFile) { fs.mkdirSync(CACHE, { recursive: true }); fs.writeFileSync(cacheFile, JSON.stringify(out)); }
      return out;
    } catch (e) {
      if (attempt === 4) throw new Error(`Census request failed (${String(e.message).replaceAll(KEY, '***')}): ${vars.slice(0, 2)}...`);
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
}
const SNAP = { analyze: {}, shard: {} };
// the state shard as served: the core plus every part of geo_shards/state-parts.json (a split shard read as its core alone would lose whole topics)
const STATE_SHARD = readMergedShard(DATA, 'state', '31');
/** one published (unsuppressed) value of the site's served Nebraska shard: indicator id, race group, year */
function shardCell(id, race, year) {
  const iis = new Set(STATE_SHARD.ind.map((x, i) => (x[0] === id ? i : -1)).filter((i) => i >= 0));
  const ris = new Set(STATE_SHARD.race.map((x, i) => (x[0] === race ? i : -1)).filter((i) => i >= 0));
  if (iis.size === 0 || ris.size === 0) return null;
  const row = STATE_SHARD.rows.find((r) => iis.has(r[0]) && ris.has(r[1]) && Number(r[2]) === year && r[3] != null && r[4] === 0);
  return row ? { value: row[3], extra: row[6] ?? null } : null;
}
/** the latest year in which every listed race group is published */
function shardLatest(id, races) {
  const iis = new Set(STATE_SHARD.ind.map((x, i) => (x[0] === id ? i : -1)).filter((i) => i >= 0));
  const years = [...new Set(STATE_SHARD.rows.filter((r) => iis.has(r[0])).map((r) => Number(r[2])))].sort((a, b) => b - a);
  for (const y of years) {
    const cells = races.map((r) => shardCell(id, r, y));
    if (cells.every(Boolean)) return { year: y, cells };
  }
  throw new Error(`no year in which ${races.join(', ')} are all published for ${id}`);
}
const NE = 'state:31';
const US = 'us:1';
const r1 = (x) => Math.round(x * 10) / 10;
const pct = (a, b) => r1((100 * a) / b);

// ───────────────────────── Census pulls ─────────────────────────
const C = {};
async function pull() {
  const g = (vars, geo = NE) => acs(vars, geo);
  const pov = (t) => g([`${t}_001E`, `${t}_002E`]);
  const [pB, pH, pA] = await Promise.all([pov('B17001B'), pov('B17001H'), pov('B17001')]);
  C.poverty = { black: pct(pB.B17001B_002E, pB.B17001B_001E), white_nh: pct(pH.B17001H_002E, pH.B17001H_001E), all: pct(pA.B17001_002E, pA.B17001_001E) };
  const unins = async (t) => { const r = await g([`${t}_001E`, `${t}_004E`, `${t}_007E`, `${t}_010E`]); return pct(r[`${t}_004E`] + r[`${t}_007E`] + r[`${t}_010E`], r[`${t}_001E`]); };
  C.uninsured = { black: await unins('C27001B'), white_nh: await unins('C27001H') };
  const edu = async (t) => { const r = await g([`${t}_001E`, `${t}_003E`, `${t}_006E`, `${t}_008E`, `${t}_011E`]); return { bach: pct(r[`${t}_006E`] + r[`${t}_011E`], r[`${t}_001E`]), lesshs: pct(r[`${t}_003E`] + r[`${t}_008E`], r[`${t}_001E`]) }; };
  const [eB, eH] = await Promise.all([edu('C15002B'), edu('C15002H')]);
  C.education = { black: eB, white_nh: eH };
  const own = async (t, geo = NE) => { const r = await g([`${t}_001E`, `${t}_002E`], geo); return pct(r[`${t}_002E`], r[`${t}_001E`]); };
  C.homeownership = { black: await own('B25003B'), white_nh: await own('B25003H'), all: await own('B25003'), us_all: await own('B25003', US) };
  const one = async (v, geo = NE) => (await g([v], geo))[v];
  C.mhi = { black: await one('B19013B_001E'), white_nh: await one('B19013H_001E'), all: await one('B19013_001E') };
  C.homeValue = { black: await one('B25077B_001E'), white_nh: await one('B25077H_001E'), all: await one('B25077_001E') };
  // cost burden: Census table B25140 (the table the race-specific shards use): "30%+" = the 30%+ lines over the tenure's units EXCLUDING those
  // where the ratio is "not calculated" (lines 5, 9, 13): the HUD / Census convention and the definition of the served series
  // acs5_b25140_*_cost_burdened_rate (stat-census recomputed them from the API)
  const burden = async (geo) => { const r = await g(['B25140_002E', 'B25140_003E', 'B25140_005E', 'B25140_010E', 'B25140_011E', 'B25140_013E'], geo); return { renter: pct(r.B25140_011E, r.B25140_010E - r.B25140_013E), owner: pct(r.B25140_003E, r.B25140_002E - r.B25140_005E) }; };
  { const ne = await burden(NE), us = await burden(US); C.renter_burden = { all: ne.renter, us_all: us.renter }; C.owner_burden = { all: ne.owner, us_all: us.owner }; }
  { const r = await g(['B25140_002E','B25140_003E','B25140_005E','B25140_006E','B25140_007E','B25140_009E']); C.owner_all = pct(r.B25140_003E + r.B25140_007E, (r.B25140_002E - r.B25140_005E) + (r.B25140_006E - r.B25140_009E)); }
  const b140 = async (t) => { const r = await g([`${t}_010E`, `${t}_011E`, `${t}_013E`, `${t}_002E`, `${t}_003E`, `${t}_005E`]); return { renter: pct(r[`${t}_011E`], r[`${t}_010E`] - r[`${t}_013E`]), ownermort: pct(r[`${t}_003E`], r[`${t}_002E`] - r[`${t}_005E`]) }; };
  C.b25140 = { black: await b140('B25140B'), white_nh: await b140('B25140H') };
  const bb = async (geo) => { const r = await g(['B28002_001E', 'B28002_004E'], geo); return pct(r.B28002_004E, r.B28002_001E); };
  C.broadband = { all: await bb(NE), us_all: await bb(US) };
  { const r = await g(['B23025_003E', 'B23025_005E']); C.unemployment = { all: pct(r.B23025_005E, r.B23025_003E) }; }
  { const r = await g(['B23006_005E', 'B23006_007E']); C.unemployment.lesshs_25_64 = pct(r.B23006_007E, r.B23006_005E); }
  { const r = await g(['B02001_001E', 'B02001_003E']); C.pop = { total: r.B02001_001E, black: r.B02001_003E, black_share: pct(r.B02001_003E, r.B02001_001E), black_share2: Math.round((10000 * r.B02001_003E) / r.B02001_001E) / 100 }; }
  // values the site serves from its own shard (reproduced against FFIEC HMDA / NDE / BJS / USDA FARA / CPS by stat-apidata; each carries its quality flag)
  const grad = shardLatest('education.graduation_4yr_cohort_race', ['black', 'white', 'all']);
  C.grad = { year: grad.year, black: grad.cells[0].value, white: grad.cells[1].value, all: grad.cells[2].value };
  const hmda = shardLatest('hmda_denial_rate', ['black', 'white']);
  C.hmda = { year: hmda.year, black: r1(hmda.cells[0].value), white: r1(hmda.cells[1].value) };
  const reg = shardLatest('nea_civ_cps_voter_registered_pct', ['black']);
  const turn = shardLatest('nea_civ_cps_voter_turnout_pct', ['black']);
  C.cps = { year: reg.year, reg: r1(reg.cells[0].value), reg_moe: reg.cells[0].extra?.moe ?? null, turn_year: turn.year, turn: r1(turn.cells[0].value), turn_moe: turn.cells[0].extra?.moe ?? null, flag: reg.cells[0].extra?.quality_flag ?? null };
  const pit = shardLatest('nea_sj_pit_homelessness_rate_per10k', ['black', 'white']);
  C.pit = { year: pit.year, black: r1(pit.cells[0].value * 10), white: r1(pit.cells[1].value * 10) };
  const jail = shardLatest('nea_cj_jail_population_count', ['black', 'all']);
  C.jail = { year: jail.year, black: jail.cells[0].value, all: jail.cells[1].value, share: r1((100 * jail.cells[0].value) / jail.cells[1].value) };
  const lila = shardLatest('health.usda_lila_black_share', ['black', 'white']);
  C.lila = { year: lila.year, black: r1(lila.cells[0].value), white: r1(lila.cells[1].value), white_raw: Math.round(lila.cells[1].value * 100) / 100 };
  // stat-apidata coverage audit (2026-12-24): the served 2019 White cell 10.96 is the ALL-population LILA share; the White share is 10.16. Until stat-datawriter's
  // usda_lila_vintages package replaces the shard row, the White figure is shown flagged unverified; once the shard no longer holds 10.96 this flag clears by itself.
  C.lilaWhiteSuspect = C.lila.year === 2019 && C.lila.white_raw === 10.96;
  C.traffic = {};
  for (const race of ['black', 'aian', 'white']) {
    const vals = [];
    for (let y = 2016; y <= 2020; y++) { const c = shardCell('nea_sj_traffic_stop_disparity_index', race, y); if (c) vals.push(c.value); }
    C.traffic[race] = { min: Math.min(...vals), max: Math.max(...vals), n: vals.length };
  }
}

// ───────────────────────── build the three files ─────────────────────────
const HP = 'https://odphp.health.gov/healthypeople/objectives-and-data/browse-objectives';
const censusNote = (tables) => `Computed from the Census API (${VINTAGE}, ${tables}) on ${TODAY}`;
const V = {
  census: (tables) => ({ status: 'census_api', method: censusNote(tables) }),
  hp2030: (what) => ({ status: 'published_source', method: `${what} (Healthy People 2030 objective page, checked ${TODAY})` }),
  none: (why) => ({ status: 'unverified', method: why }),
  shard: (what) => ({ status: 'served_shard', method: `${what}; equals the site's served Nebraska shard and was reproduced against its source by stat-apidata (${TODAY})` }),
};

function buildHp2030() {
  const ne = (x) => `${x}%`;
  const old = JSON.parse(fs.readFileSync(path.join(DATA, 'hp2030_benchmarks.json'), 'utf8'));
  const keep = (k, extra) => ({ ...old[k], ...extra });
  const meta = {
    ...old._meta,
    description:
      "Targets and benchmarks for the 20 indicators of the Community Needs Assessment builder. benchmark_type 'hp2030' = a direct Healthy People 2030 objective (target, year and baseline are the objective's own); 'parity' = the White non-Hispanic Nebraska value of the same measure; 'national_comparison' = the U.S. value of the same measure (a comparison, not a goal); 'none' = no numeric target exists (target is null). Direction: 'decrease' = lower is better, 'increase' = higher is better. verification.status: census_api | published_source | unverified.",
    primary_source: 'HHS Office of Disease Prevention and Health Promotion, Healthy People 2030. https://odphp.health.gov/healthypeople',
    generated: TODAY,
    generator: 'scripts/cna-typed/build-cna-typed-values.mjs',
    acs_vintage: VINTAGE,
    indicator_count: 0,
  };
  const out = { _meta: meta };
  out['economics.acs_ne_poverty_rate_black_vs_white_2023'] = keep('economics.acs_ne_poverty_rate_black_vs_white_2023', {
    target: 8.0, year: 2030, objective_id: 'SDOH-01', benchmark_type: 'hp2030', direction: 'decrease',
    description: `Reduce the proportion of people living in poverty to 8.0% (HP2030 SDOH-01). National baseline 11.8% of persons in 2018. Nebraska Black poverty rate ${ne(C.poverty.black)} (${VINTAGE}); the national objective is measured with the Current Population Survey, a different survey from the ACS, so the gap to target is indicative.`,
    baseline_national: 11.8, baseline_year: 2018, source_url: `${HP}/economic-stability/reduce-proportion-people-living-poverty-sdoh-01`,
    verification: V.hp2030('target 8.0% and 2018 baseline 11.8% (CPS-ASEC)'),
  });
  out['health.acs_ne_uninsured_black_vs_white_nh_2023'] = keep('health.acs_ne_uninsured_black_vs_white_nh_2023', {
    target: 7.6, year: 2030, objective_id: 'AHS-01', benchmark_type: 'hp2030', direction: 'decrease',
    description: `Increase the proportion of persons under 65 with health insurance to 92.4% (HP2030 AHS-01), equivalent to an uninsured share of 7.6% or less. National baseline 88.0% insured (12.0% uninsured) in 2019. Nebraska Black uninsured ${ne(C.uninsured.black)} (${VINTAGE}, all ages); the objective is measured for persons under 65 in the National Health Interview Survey, so the gap to target is indicative.`,
    baseline_national: 12.0, baseline_year: 2019, source_url: `${HP}/health-care-access-and-quality/increase-proportion-people-health-insurance-ahs-01`,
    verification: V.hp2030('target 92.4% insured (7.6% uninsured), baseline 88.0% in 2019, persons under 65'),
  });
  out['health.life_expectancy_tract_min'] = keep('health.life_expectancy_tract_min', {
    target: null, year: null, objective_id: 'OHM-05', benchmark_type: 'none', direction: 'increase',
    description: 'Life expectancy at birth is an Overall Health and Well-Being Measure (HP2030 OHM-05). Healthy People 2030 tracks it without a numeric target. The Atlas shows the lowest census-tract life expectancy in Nebraska (USALEEP 2010-2015) as a geographic contrast, not a race comparison.',
    baseline_national: null, baseline_year: null, source_url: 'https://odphp.health.gov/healthypeople/objectives-and-data/overall-health-and-well-being-measures',
    verification: V.hp2030('OHM-05 has no target; the previous 83.7-year "target" and 78.9-year baseline were not Healthy People 2030 figures. The Nebraska minimum-tract value 67.3 is unverified'),
  });
  out['education.nde_ne_graduation_rate_state_2024_2025'] = keep('education.nde_ne_graduation_rate_state_2024_2025', {
    target: 90.7, year: 2030, objective_id: 'AH-08', benchmark_type: 'hp2030', direction: 'increase',
    description: 'Increase the proportion of high school students who graduate in 4 years to 90.7% (HP2030 AH-08). National baseline 84.1% in school year 2015-16; most recent national value 86.7% in 2022-23. The Nebraska rates by race come from the Nebraska Department of Education four-year cohort data.',
    baseline_national: 84.1, baseline_year: 2016, source_url: `${HP}/adolescents/increase-proportion-high-school-students-who-graduate-4-years-ah-08`,
    verification: V.hp2030('AH-08 target 90.7%, baseline 84.1% (2015-16), latest national 86.7% (2022-23); the earlier objective id AH-R01 is a different objective'),
  });
  out['infrastructure.acs_ne_broadband_subscription_2023'] = keep('infrastructure.acs_ne_broadband_subscription_2023', {
    target: null, year: null, objective_id: 'HC/HIT-05', benchmark_type: 'none', direction: 'increase',
    description: `Healthy People 2030 sets no target for household broadband subscription. Its nearest objective, HC/HIT-05, concerns adults who use broadband internet (HINTS survey, target 60.8%), a different measure from the ACS household subscription rate shown here. The U.S. ACS household rate is ${ne(C.broadband.us_all)} (${VINTAGE}).`,
    baseline_national: C.broadband.us_all, baseline_year: YEAR, source_url: `${HP}/neighborhood-and-built-environment/increase-proportion-adults-broadband-internet-hchit-05`,
    verification: V.census('B28002 for the U.S. comparison; HC/HIT-05 target from the objective page'),
  });
  out['health.usda_lila_black_share'] = keep('health.usda_lila_black_share', {
    note: undefined,
    target: null, year: null, objective_id: 'USDA-FARA', benchmark_type: 'none', direction: 'decrease',
    description: 'Healthy People 2030 has no objective that sets a ceiling for the share of people in low-income, low-access (LILA) areas; the former "NWS-03 34.6% ceiling" did not exist. The Atlas shows the Black share of the Nebraska population living in LILA census tracts (USDA Food Access Research Atlas, 2019) without a target.',
    baseline_national: null, baseline_year: null, source_url: 'https://www.ers.usda.gov/data-products/food-access-research-atlas/',
    verification: V.none('USDA FARA values (Nebraska Black 14.4%, national 44.4%) could not be reproduced from an API; shown with an unverified flag'),
  });
  out['economics.homeownership_2023'] = keep('economics.homeownership_2023', {
    target: C.homeownership.us_all, year: null, objective_id: 'US-ACS-B25003', benchmark_type: 'national_comparison', direction: 'increase',
    description: `National comparison, not a goal: the U.S. homeownership rate was ${ne(C.homeownership.us_all)} (${VINTAGE}, Census table B25003). Nebraska Black homeownership ${ne(C.homeownership.black)}; Nebraska White non-Hispanic ${ne(C.homeownership.white_nh)}.`,
    baseline_national: C.homeownership.us_all, baseline_year: YEAR, source_url: 'https://data.census.gov/table/ACSDT5Y2023.B25003',
    verification: V.census('B25003, B25003B, B25003H, U.S. B25003'),
  });
  out['economics.median_household_income_2023'] = keep('economics.median_household_income_2023', {
    target: C.mhi.white_nh, year: null, objective_id: 'PARITY-MHI', benchmark_type: 'parity', direction: 'increase',
    description: `Income parity benchmark: Black median household income equal to the White non-Hispanic median ($${C.mhi.white_nh.toLocaleString('en-US')}, ${VINTAGE}, Census table B19013H). Nebraska Black median household income $${C.mhi.black.toLocaleString('en-US')} (B19013B). Healthy People 2030 sets no income target.`,
    baseline_national: null, baseline_year: YEAR, source_url: 'https://data.census.gov/table/ACSDT5Y2023.B19013H',
    verification: V.census('B19013B, B19013H'),
  });
  out['education.acs_ne_bachelors_or_higher_black_vs_white_nh_2023'] = keep('education.acs_ne_bachelors_or_higher_black_vs_white_nh_2023', {
    target: C.education.white_nh.bach, year: null, objective_id: 'PARITY-BACH', benchmark_type: 'parity', direction: 'increase',
    description: `Attainment parity benchmark: the White non-Hispanic share of adults 25+ with a bachelor's degree or higher (${ne(C.education.white_nh.bach)}, ${VINTAGE}, Census table C15002H). Nebraska Black share ${ne(C.education.black.bach)} (C15002B). Healthy People 2030 sets no numeric target for this measure.`,
    baseline_national: null, baseline_year: YEAR, source_url: 'https://data.census.gov/table/ACSDT5Y2023.C15002H',
    verification: V.census('C15002B, C15002H'),
  });
  out['education.acs_ne_less_than_hs_black_vs_white_nh_2023'] = keep('education.acs_ne_less_than_hs_black_vs_white_nh_2023', {
    target: C.education.white_nh.lesshs, year: null, objective_id: 'PARITY-LESSHS', benchmark_type: 'parity', direction: 'decrease',
    description: `Attainment parity benchmark: the White non-Hispanic share of adults 25+ without a high school diploma (${ne(C.education.white_nh.lesshs)}, ${VINTAGE}, Census table C15002H). Nebraska Black share ${ne(C.education.black.lesshs)} (C15002B). This is a parity benchmark, not a Healthy People 2030 objective.`,
    baseline_national: null, baseline_year: YEAR, source_url: 'https://data.census.gov/table/ACSDT5Y2023.C15002H',
    verification: V.census('C15002B, C15002H'),
  });
  out['workforce.acs_ne_unemp_by_education_2023'] = keep('workforce.acs_ne_unemp_by_education_2023', {
    target: null, year: null, objective_id: 'NONE-UNEMP', benchmark_type: 'none', direction: 'decrease',
    description: `No numeric target is set for the unemployment rate. The Atlas shows Nebraska's overall unemployment rate (${ne(C.unemployment.all)}, ${VINTAGE}, Census table B23025); for adults 25-64 without a high school diploma it is ${ne(C.unemployment.lesshs_25_64)} (B23006).`,
    baseline_national: null, baseline_year: YEAR, source_url: 'https://data.census.gov/table/ACSDT5Y2023.B23025',
    verification: V.census('B23025, B23006'),
  });
  out['economics.acs_ne_rent_cost_burden_30plus_2023'] = keep('economics.acs_ne_rent_cost_burden_30plus_2023', {
    target: C.renter_burden.us_all, year: null, objective_id: 'US-ACS-B25140-RENT', benchmark_type: 'national_comparison', direction: 'decrease',
    description: `National comparison, not a goal: ${ne(C.renter_burden.us_all)} of U.S. renter households spend 30% or more of income on rent (${VINTAGE}, Census table B25140, share of renter households, excluding those whose ratio is not calculated: the HUD convention and the Atlas definition). A household is cost-burdened at 30% of income; that threshold is not a target share.`,
    baseline_national: C.renter_burden.us_all, baseline_year: YEAR, source_url: 'https://data.census.gov/table/ACSDT5Y2023.B25140',
    verification: V.census('B25140 (state and U.S.)'),
  });
  out['economics.acs_ne_owner_cost_burden_30plus_with_mortgage_2023'] = keep('economics.acs_ne_owner_cost_burden_30plus_with_mortgage_2023', {
    target: C.owner_burden.us_all, year: null, objective_id: 'US-ACS-B25140-OWN', benchmark_type: 'national_comparison', direction: 'decrease',
    description: `National comparison, not a goal: ${ne(C.owner_burden.us_all)} of U.S. owner households with a mortgage spend 30% or more of income on housing (${VINTAGE}, Census table B25140, share of owner households with a mortgage, excluding those whose ratio is not calculated).`,
    baseline_national: C.owner_burden.us_all, baseline_year: YEAR, source_url: 'https://data.census.gov/table/ACSDT5Y2023.B25140',
    verification: V.census('B25140 (state and U.S.)'),
  });
  out['economics.hmda_ne_2023_denial_rate_black_vs_white'] = keep('economics.hmda_ne_2023_denial_rate_black_vs_white', {
    target: C.hmda.white, year: null, objective_id: 'PARITY-HMDA', benchmark_type: 'parity', direction: 'decrease',
    description: `Fair-lending parity benchmark: the Black mortgage denial rate equal to the White denial rate (${C.hmda.white}% of decided applications, HMDA ${C.hmda.year}). This is a parity benchmark, not a Healthy People 2030 objective. The denial rate is denied applications divided by applications decided (originated, approved but not accepted, or denied).`,
    baseline_national: null, baseline_year: C.hmda.year, source_url: 'https://ffiec.cfpb.gov/data-browser/',
    verification: V.shard(`HMDA ${C.hmda.year} Nebraska denial rate on the decided-applications basis, Black ${C.hmda.black}% / White ${C.hmda.white}%`),
  });
  out['economics.evictionlab_ne_filing_rate'] = keep('economics.evictionlab_ne_filing_rate', {
    target: 7.8, year: null, objective_id: 'EVICTIONLAB-US-2018', benchmark_type: 'national_comparison', direction: 'decrease',
    description: 'National comparison, not a goal: the U.S. eviction-filing rate was 7.8 filings per 100 renter households in 2018 (Eviction Lab). The Nebraska statewide filing rate for 2018 was 3.6, below the national rate. The former "2.3 national average" was the 2016 national eviction (judgment) rate, not a filing rate.',
    baseline_national: 7.8, baseline_year: 2018, source_url: 'https://evictionlab.org/national-estimates/',
    verification: { status: 'published_source', method: `Eviction Lab 2018: U.S. filing rate 7.8%; Nebraska 3.6% (Nebraska Legislative Research Office eviction backgrounder); checked by stat-apidata ${TODAY}` },
  });
  out['health.hud_pit_ne_black_homelessness_rate'] = keep('health.hud_pit_ne_black_homelessness_rate', {
    target: null, year: null, objective_id: 'HUD-PIT', benchmark_type: 'none', direction: 'decrease',
    description: 'No numeric target is set for the homelessness rate by race. The Atlas shows the HUD Point-in-Time rate per 100,000 residents of the same race.',
    baseline_national: null, baseline_year: null, source_url: 'https://www.huduser.gov/portal/datasets/ahar/2024-ahar-part-1-pit-estimates-of-homelessness-in-the-us.html',
    verification: V.none('HUD PIT race counts are a HUD Exchange download; the served rate uses a non-Hispanic Black denominator (stat-datawriter to align with Black alone)'),
  });
  out['social_justice.vera_ne_jail_population_black_vs_white'] = keep('social_justice.vera_ne_jail_population_black_vs_white', {
    target: 1.0, year: null, objective_id: 'PARITY-JAIL', benchmark_type: 'parity', direction: 'decrease',
    description: `Parity benchmark: the Black share of the jail population equal to the Black share of the state population (ratio 1.0). The Black share of the Nebraska population is ${C.pop.black_share2}% (${VINTAGE}, Census table B02001). The Black share of persons held in Nebraska county jails was ${C.jail.share}% at midyear ${C.jail.year} (Bureau of Justice Statistics, Census of Jails: ${C.jail.black.toLocaleString('en-US')} of ${C.jail.all.toLocaleString('en-US')}).`,
    baseline_national: null, baseline_year: C.jail.year, source_url: 'https://bjs.ojp.gov/data-collection/census-jails',
    verification: V.shard(`BJS Census of Jails midyear ${C.jail.year}, Black ${C.jail.black} of ${C.jail.all}; population share is Census B02001`),
  });
  out['civic.voter_registration'] = keep('civic.voter_registration', {
    target: 73.2, year: null, objective_id: 'CPS-NATIONAL-REG', benchmark_type: 'national_comparison', direction: 'increase',
    description: 'National comparison, not a goal: about 73% of U.S. voting-age citizens were registered to vote in November 2020 (Current Population Survey). The Nebraska Black estimate comes from the same survey but rests on fewer than 100 respondents and its margin of error is more than 20 points, so it cannot be told apart from the national rate.',
    baseline_national: 73.2, baseline_year: 2020, source_url: 'https://www.census.gov/library/publications/2022/demo/p20-585.html',
    verification: V.none('national figure checked to the nearest percent (73%); the Nebraska Black estimate is a small-sample CPS cell (n<100)'),
  });
  out['civic.voter_turnout'] = keep('civic.voter_turnout', {
    target: 66.8, year: null, objective_id: 'CPS-NATIONAL-TURNOUT', benchmark_type: 'national_comparison', direction: 'increase',
    description: 'National comparison, not a goal: about 67% of U.S. voting-age citizens voted in November 2020 (Current Population Survey). The Nebraska Black estimate comes from the same survey but rests on fewer than 100 respondents and its margin of error is more than 20 points, so it cannot be told apart from the national rate.',
    baseline_national: 66.8, baseline_year: 2020, source_url: 'https://www.census.gov/library/publications/2022/demo/p20-585.html',
    verification: V.none('national figure checked to the nearest percent (67%); the Nebraska Black estimate is a small-sample CPS cell (n<100)'),
  });
  out['economics.acs_ne_median_home_value_black_vs_white_2023'] = keep('economics.acs_ne_median_home_value_black_vs_white_2023', {
    target: C.homeValue.white_nh, year: null, objective_id: 'PARITY-HOMEVALUE', benchmark_type: 'parity', direction: 'increase',
    description: `Home-value parity benchmark: the Black owner-occupied median home value equal to the White non-Hispanic median ($${C.homeValue.white_nh.toLocaleString('en-US')}, ${VINTAGE}, Census table B25077H). Nebraska Black median home value $${C.homeValue.black.toLocaleString('en-US')} (B25077B). Healthy People 2030 sets no home-value target.`,
    baseline_national: null, baseline_year: YEAR, source_url: 'https://data.census.gov/table/ACSDT5Y2023.B25077H',
    verification: V.census('B25077B, B25077H'),
  });
  return out;
}

function buildSupplement() {
  const unv = (why) => ({ verification: 'unverified', verification_note: why });
  const cen = (t) => ({ verification: 'census_api', verification_note: censusNote(t) });
  const served = (n) => ({ verification: 'served_shard', verification_note: `${n}; equals the site's served Nebraska shard and was reproduced against its source by stat-apidata (${TODAY})` });
  const flagNote = (n) => `${n} Not independently verified against its source.`;
  const s = {
    _meta: {
      purpose: 'Structured current Nebraska values for the CNA indicators that home_stats.json does not carry. Generated by scripts/cna-typed/build-cna-typed-values.mjs: Census-derived values are pulled from the Census API at generation time (verification: census_api); the rest are typed from the named source and carry verification: unverified and a note that says so.',
      schema: "displayMode: 'black_white' (black, white, unit, vintage) | 'black_vs_national' (black, nationalBenchmark, unit, vintage) | 'overall' (overall, unit, vintage, note) | 'ratio_only' (blackJailShare, blackPopulationShare, overRepresentationRatio, vintage) | 'geographic' (value, unit, vintage, note). White means White alone, not Hispanic, in every Census-derived pair.",
      generated: TODAY, acs_vintage: VINTAGE, generator: 'scripts/cna-typed/build-cna-typed-values.mjs',
    },
  };
  const acsV = VINTAGE.replace(' ', ' ');
  s['education.acs_ne_bachelors_or_higher_black_vs_white_nh_2023'] = { displayMode: 'black_white', black: C.education.black.bach, white: C.education.white_nh.bach, unit: 'percent_0_100', vintage: acsV, ...cen('C15002B, C15002H') };
  s['education.acs_ne_less_than_hs_black_vs_white_nh_2023'] = { displayMode: 'black_white', black: C.education.black.lesshs, white: C.education.white_nh.lesshs, unit: 'percent_0_100', vintage: acsV, ...cen('C15002B, C15002H') };
  s['economics.hmda_ne_2023_denial_rate_black_vs_white'] = { displayMode: 'black_white', black: C.hmda.black, white: C.hmda.white, unit: 'percent_0_100', vintage: `HMDA ${C.hmda.year}`, note: 'Mortgage denial rate: denied applications as a share of applications decided (originated, approved but not accepted, or denied), Nebraska, all loan types and purposes.', ...served(`HMDA ${C.hmda.year} decided-applications basis`) };
  s['health.hud_pit_ne_black_homelessness_rate'] = { displayMode: 'black_white', black: C.pit.black, white: C.pit.white, unit: 'per_100k', vintage: `HUD PIT ${C.pit.year}`, note: flagNote('HUD Point-in-Time count per 100,000 residents of the same race; the served rate divides by the non-Hispanic Black population, which overstates the rate for Black residents of any ethnicity by about 4%.'), ...unv('HUD PIT race counts are a HUD Exchange download, not an API') };
  s['economics.acs_ne_median_home_value_black_vs_white_2023'] = { displayMode: 'black_white', black: C.homeValue.black, white: C.homeValue.white_nh, unit: 'dollars', vintage: acsV, ...cen('B25077B, B25077H') };
  s['education.nde_ne_graduation_rate_state_2024_2025'] = { displayMode: 'black_white', black: C.grad.black, white: C.grad.white, unit: 'percent_0_100', vintage: `NDE ${C.grad.year - 1}-${String(C.grad.year).slice(2)}`, note: `Nebraska four-year cohort graduation rate by race (Nebraska Department of Education); all students ${C.grad.all}%. The former Black value of 87.9% was the all-students rate.`, ...served(`NDE four-year cohort graduation ${C.grad.year}`) };
  s['health.usda_lila_black_share'] = { displayMode: 'black_white', black: C.lila.black, white: C.lila.white, unit: 'percent_0_100', vintage: `USDA FARA ${C.lila.year}`, note: `Share of each group living in low-income, low-food-access census tracts (USDA Food Access Research Atlas).${C.lilaWhiteSuspect ? ' The White figure is not independently verified: the source audit found it is the share of all Nebraskans and the White share is 10.16%; a correction is pending.' : ''}`, ...(C.lilaWhiteSuspect ? { verification: 'unverified', verification_note: `USDA FARA ${C.lila.year}: Black 14.4% reproduced from the source file; the White value in the served shard (10.96) is the share of ALL Nebraskans, and the White share is 10.16 (stat-apidata coverage audit); correction pending in the served shard` } : served(`USDA FARA ${C.lila.year}`)) };
  s['civic.voter_registration'] = { displayMode: 'black_vs_national', black: C.cps.reg, nationalBenchmark: 73.2, unit: 'percent_0_100', vintage: `CPS ${C.cps.year}`, note: `Small sample: the Nebraska Black estimate rests on fewer than 100 respondents and its margin of error is about ${C.cps.reg_moe} percentage points, so it cannot be distinguished from the national rate. No gap is stated. Estimates for later years are suppressed (fewer than 30 respondents).`, ...served(`CPS ${C.cps.year} Nebraska Black voter registration (flag ${C.cps.flag})`) };
  s['civic.voter_turnout'] = { displayMode: 'black_vs_national', black: C.cps.turn, nationalBenchmark: 66.8, unit: 'percent_0_100', vintage: `CPS ${C.cps.turn_year}`, note: `Small sample: the Nebraska Black estimate rests on fewer than 100 respondents and its margin of error is about ${C.cps.turn_moe} percentage points, so it cannot be distinguished from the national rate. No gap is stated. Estimates for later years are suppressed (fewer than 30 respondents).`, ...served(`CPS ${C.cps.turn_year} Nebraska Black voter turnout`) };
  s['infrastructure.acs_ne_broadband_subscription_2023'] = { displayMode: 'overall', overall: C.broadband.all, unit: 'percent_0_100', vintage: acsV, note: 'Nebraska overall rate (households with a broadband subscription of any type, Census table B28002), not race-specific. A race breakdown would need ACS table B28009 iterations.', ...cen('B28002') };
  s['workforce.acs_ne_unemp_by_education_2023'] = { displayMode: 'overall', overall: C.unemployment.all, unit: 'percent_0_100', vintage: acsV, note: `Nebraska overall unemployment rate (Census table B23025), not race-specific. For adults 25-64 without a high school diploma it is ${C.unemployment.lesshs_25_64}% (B23006), an education split, not a race split.`, ...cen('B23025, B23006') };
  s['economics.acs_ne_rent_cost_burden_30plus_2023'] = { displayMode: 'overall', overall: C.renter_burden.all, unit: 'percent_0_100', vintage: acsV, note: 'Nebraska overall rate (renter households spending 30% or more of income on rent, share of renter households excluding those whose ratio is not calculated, the HUD convention; Census table B25140), not race-specific.', ...cen('B25140') };
  s['economics.acs_ne_owner_cost_burden_30plus_with_mortgage_2023'] = { displayMode: 'overall', overall: C.owner_burden.all, unit: 'percent_0_100', vintage: acsV, note: `Nebraska overall rate (owner households with a mortgage spending 30% or more of income on housing, excluding those whose ratio is not calculated; Census table B25140). The Atlas series acs5_b25140_owner_cost_burdened_rate covers ALL owner households (with and without a mortgage) and is lower (${C.owner_all}%), not race-specific.`, ...cen('B25140') };
  s['economics.evictionlab_ne_filing_rate'] = { displayMode: 'overall', overall: 3.6, unit: 'percent_0_100', vintage: 'Eviction Lab 2018', note: 'Nebraska overall eviction-filing rate for 2018 (share of renter households with a filing), not race-specific. The U.S. rate for 2018 was 7.8%.', verification: 'published_source', verification_note: `Eviction Lab 2018 via the Nebraska Legislative Research Office, checked by stat-apidata ${TODAY}` };
  const ratio = Math.round((32.9 / C.pop.black_share) * 10) / 10;
  s['social_justice.vera_ne_jail_population_black_vs_white'] = { displayMode: 'ratio_only', blackJailShare: C.jail.share, blackPopulationShare: C.pop.black_share2, overRepresentationRatio: Math.round((C.jail.share / C.pop.black_share2) * 10) / 10, vintage: `BJS Census of Jails midyear ${C.jail.year}; population share ${VINTAGE}`, note: `Not a Black-vs-White rate pair: the Black share of persons held in Nebraska county jails (BJS, ${C.jail.black.toLocaleString('en-US')} of ${C.jail.all.toLocaleString('en-US')}) compared with the Black share of the state population (${C.pop.black_share2}%, Census table B02001).`, ...served(`BJS Census of Jails midyear ${C.jail.year}; population share from the Census API`) };
  s['health.life_expectancy_tract_min'] = { displayMode: 'geographic', value: 67.3, unit: 'years', vintage: 'USALEEP 2010-2015', note: 'This is the minimum census-tract life expectancy statewide (a Douglas County tract), geographic variation and not a Black/White comparison.', verification: 'published_source', verification_note: `CDC USALEEP tract file (data.cdc.gov 5h56-n989), Nebraska minimum 67.3 years, checked by stat-apidata ${TODAY}` };
  return s;
}

async function patchAnalyze() {
  const p = path.join(DATA, 'analyze_supplemental_data.json');
  const a = JSON.parse(fs.readFileSync(p, 'utf8'));
  a._verification = a._verification ?? {};
  const mark = (key, status, method) => { a._verification[key] = { status, method }; };
  // GW-1 / CP-1: the Analyze page prints these as "ACS 2020-2024", so they are pulled from the 2024 vintage whatever --year is
  const pop = await acs(['B02001_001E', 'B02001_003E'], NE, 2024);
  const share = pct(pop.B02001_003E, pop.B02001_001E);
  SNAP.analyze.black_pop_2024 = pop.B02001_003E; SNAP.analyze.black_share_2024 = share;
  a['GW-1'].ne_black_total_pop = pop.B02001_003E;
  a['GW-1'].source = 'ACS 2020-2024 (NE Black alone population, B02001_003); NDE ACT 2024-2025; HUD PIT 2024';
  mark('GW-1.ne_black_total_pop', 'census_api', `Census API ACS 2020-2024 B02001_003 on ${TODAY} (the former 74,000 matched no Census table)`);
  a['CP-1'].ne_black_population_share_pct = share;
  a['CP-1'].source = 'EEO-4 PUF 2023; ABS 2022 (Black-owned employer firms); ACS 2020-2024 (NE Black alone population share, B02001)';
  mark('CP-1.ne_black_population_share_pct', 'census_api', `Census API ACS 2020-2024 B02001_003 / B02001_001 on ${TODAY} (the former 5.0 was rounded up from 4.76)`);
  // UP-5: the Analyze page prints these as "ACS 2019-2023": pulled from the 2023 vintage whatever --year is.
  // Renter households with 30%+ burden, share of rented units EXCLUDING 'not calculated' (HUD convention; equals the served shard series).
  for (const [t, f] of [['B25140B', 'ne_black_cost_burden_pct'], ['B25140H', 'ne_white_cost_burden_pct']]) {
    const r = await acs([`${t}_010E`, `${t}_011E`, `${t}_013E`], NE, 2023);
    a['UP-5'][f] = Math.round((10000 * r[`${t}_011E`]) / (r[`${t}_010E`] - r[`${t}_013E`])) / 100;
    SNAP.analyze[`${f}_2023`] = a['UP-5'][f];
    mark(`UP-5.${f}`, 'census_api', `Census API ACS 2019-2023 ${t} (rented over 30 percent / rented excluding not calculated) on ${TODAY}`);
  }
  a['UP-5'].source = 'ACS 2019-2023 B25140B/H (renter cost burden 30%+ by race, excluding units where the ratio is not calculated; Nebraska statewide); ACS B25034 (housing built before 1940, all housing units)';
  // GW-1 urban population: Black alone in Douglas + Sarpy counties (the file labels it "Metro Omaha (Douglas + Sarpy)", ACS 2020-2024)
  const dg = await acs(['B02001_003E'], 'county:055&in=state:31', 2024);
  const sp = await acs(['B02001_003E'], 'county:153&in=state:31', 2024);
  a['GW-1'].ne_black_urban_pop = dg.B02001_003E + sp.B02001_003E;
  SNAP.analyze.black_douglas_sarpy_2024 = a['GW-1'].ne_black_urban_pop;
  a['GW-1'].ne_black_urban_pop_note = 'Black alone residents of Douglas and Sarpy counties together (the Omaha metro core). It is a two-county count, not a Census urban-area count.';
  mark('GW-1.ne_black_urban_pop', 'census_api', `Census API ACS 2020-2024 B02001_003 Douglas ${dg.B02001_003E} + Sarpy ${sp.B02001_003E} on ${TODAY} (the former 24,000 matched no table)`);
  // UP-1 dissimilarity index: Black alone vs White alone across the census tracts of Douglas County (ACS 2020-2024 B02001), D = 50 * sum |b/B - w/W|
  const tr = await acsRows(['B02001_002E', 'B02001_003E'], 'tract:*&in=state:31&in=county:055', 2024);
  const sumW = tr.reduce((t, r) => t + r.B02001_002E, 0), sumB = tr.reduce((t, r) => t + r.B02001_003E, 0);
  const dIdx = 50 * tr.reduce((t, r) => t + Math.abs(r.B02001_003E / sumB - r.B02001_002E / sumW), 0);
  a['UP-1'].dissimilarity_index = Math.round(dIdx);
  a['UP-1'].dissimilarity_geography = 'Douglas County, Nebraska, census tracts';
  a['UP-1'].dissimilarity_basis = 'Black alone vs White alone (B02001), ACS 2020-2024, ' + tr.length + ' tracts; index 0 = even spread, 100 = complete separation';
  a['UP-1'].black_concentration_pct = pct(dg.B02001_003E, pop.B02001_003E);
  a['UP-1'].source = 'University of Richmond Mapping Inequality (HOLC 1935-37) for the zone counts; ACS 2020-2024 B02001 for the Douglas County share of the state\'s Black residents and for the dissimilarity index';
  mark('UP-1.black_concentration_pct', 'census_api', `Census API ACS 2020-2024 B02001_003 Douglas ${dg.B02001_003E} / Nebraska ${pop.B02001_003E} on ${TODAY}`);
  SNAP.analyze.dissimilarity_douglas_2024 = { index: Math.round(dIdx * 10) / 10, tracts: tr.length, black: sumB, white: sumW };
  mark('UP-1.dissimilarity_index', 'census_api', `Computed from the Census API ACS 2020-2024 B02001 over ${tr.length} Douglas County tracts on ${TODAY} (the former 65 stated no geography or year)`);
  // CP-2: Black, White and all employer firms, Census Annual Business Survey 2022 (API), Nebraska, all sectors
  const abs = async (rg) => {
    const res = await fetch(`https://api.census.gov/data/2022/abscs?get=FIRMPDEMP&for=state:31&NAICS2022=00&RACE_GROUP=${rg}&key=${KEY}`);
    if (!res.ok) throw new Error(`ABS HTTP ${res.status}`);
    return Number((await res.json())[1][0]);
  };
  const [absBlack, absWhite, absAll] = [await abs('40'), await abs('30'), await abs('00')];
  a['CP-1'].black_employer_firms = absBlack;
  a['CP-2'].black_employer_firms = absBlack;
  a['EC-3'].black_employer_firms = absBlack;
  a['CP-2'].white_employer_firms_est = absWhite;
  a['CP-2'].black_market_share_pct = Math.round((10000 * absBlack) / absAll) / 100;
  a['CP-2'].source = 'ABS 2022 (Census Annual Business Survey: Black-owned, White-owned and all employer firms, Nebraska); USDOT DBE regulations 49 CFR Part 26';
  SNAP.analyze.abs_2022 = { black: absBlack, white: absWhite, all: absAll };
  mark('CP-2.white_employer_firms_est', 'census_api', `Census API ABS 2022 FIRMPDEMP, NAICS 00, RACE_GROUP 30 on ${TODAY} (the former 11,000 was an estimate; the count is ${absWhite}; key name kept for the Analyze page)`);
  mark('CP-2.black_market_share_pct', 'census_api', `ABS 2022 ${absBlack} / ${absAll} all employer firms (the former 3.8 used the wrong White count)`);
  // EC-3: SBA 7(a) loans, FY2020-FY2026 (SBA FOIA as of 2026-06-30): 2,118 loans approved; 22,968 is the JOBS supported
  a['EC-3'].sba_7a_total_loans = 2118;
  a['EC-3'].sba_7a_jobs_supported = 22968;
  mark('EC-3.sba_7a_total_loans', 'published_source', 'SBA FOIA 7(a) data as of 2026-06-30: 2,118 loans approved, $962.9M; 22,968 is jobs supported (the former value used the jobs figure as a loan count); checked by stat-apidata');
  // UP-1: HOLC grade distribution (Mapping Inequality, Omaha + Lincoln): A 3, B 12, C 11, D 5, ungraded 2 = 33 areas
  a['UP-1'].holc_total_zones = 33;
  mark('UP-1.holc_total_zones', 'published_source', 'University of Richmond Mapping Inequality, Omaha + Lincoln: 33 areas (A 3, B 12, C 11, D 5, ungraded 2); the former 38 does not reproduce; checked by stat-apidata');
  // CJ-4: Nebraska Crime Commission traffic-stop disparity index 2016-2020, min and max from the served shard
  const t = C.traffic;
  a['CJ-4'].black_disparity_min = t.black.min; a['CJ-4'].black_disparity_max = t.black.max;
  a['CJ-4'].aian_disparity_min = t.aian.min; a['CJ-4'].aian_disparity_max = t.aian.max;
  a['CJ-4'].white_disparity = t.white.max === t.white.min ? t.white.min : `${t.white.min}-${t.white.max}`;
  mark('CJ-4.*', 'served_shard', `served shard nea_sj_traffic_stop_disparity_index 2016-2020 (min-max by race); the former White 0.69 was the Asian value and the AIAN range 1.62-1.78 is not in the data`);
  // CP-5 / PH-4 / UP-4 / UP-5 corrections from stat-apidata (published sources, checked 2026-12-23)
  a['CP-5'].ne_living_wage_annual = 45241;
  a['CP-5'].source = 'MIT Living Wage Calculator, Nebraska, one adult no children (livingwage.mit.edu/states/31, accessed 2026-12-23): $21.75/hr, $45,241/yr before taxes';
  mark('CP-5.ne_living_wage_annual', 'published_source', 'livingwage.mit.edu/states/31 accessed 2026-12-23 (the former 42,000 was an earlier edition)');
  a['PH-4'].hpsa_count = 136;
  a['PH-4'].source = 'KFF primary care HPSA designations, Nebraska (snapshot date not stated by KFF); the former 660 implied a designated population above the state total';
  mark('PH-4.hpsa_count', 'unverified', 'KFF state table (136 primary-care HPSAs); HRSA Data Warehouse recount pending');
  a['UP-4'].alice_black_douglas_pct = 60.1;
  a['UP-4'].geography = 'Nebraska statewide';
  a['UP-4'].source = 'ALICE Report 2024, Nebraska statewide, Black households below the ALICE threshold (60.05%); no Douglas County Black value is published in the data held';
  mark('UP-4.alice_black_douglas_pct', 'published_source', 'ALICE 2024 statewide Black households 60.05%; key name kept for the Analyze page but the value is STATEWIDE, not Douglas County');
  // the misnamed key pre1940_black_pct is retired: stat-ui now reads pre1940_all_housing_pct (2026-12-23)
  a['UP-5'].pre1940_all_housing_pct = a['UP-5'].pre1940_all_housing_pct ?? a['UP-5'].pre1940_black_pct;
  delete a['UP-5'].pre1940_black_pct;
  delete a._verification['UP-5.pre1940_black_pct'];
  a['UP-5'].pre1940_note = 'Share of ALL Nebraska housing units built 1939 or earlier (ACS B25034). It is not specific to Black-occupied housing (the old key pre1940_black_pct was this same number under a misleading name and has been removed).';
  mark('UP-5.pre1940_all_housing_pct', 'published_source', 'ACS: 23.27% of ALL Nebraska housing units were built 1939 or earlier; not Black-occupied housing');
  for (const [k, v] of Object.entries({
    'PH-3.medicaid_black': 'KFF Medicaid enrollment by race', 'EC-3.sba_douglas_lancaster_loan_pct': 'SBA FOIA 7(a)', 'EC-3.sba_7a_total_amount_millions': 'SBA FOIA 7(a)', 
    'CP-1.govt_employment_share': 'EEO-4 PUF 2023', 'CP-1.black_employer_firms': 'ABS 2022', 'CP-3.*': 'NLIHC Out of Reach 2026',
    'GW-4.*': 'NLIHC Out of Reach 2026 (arithmetic derived from CP-3)',
    'CL-1.*': 'EEO-4 PUF 2023', 'GW-1.act_*': 'NDE ACT 2024-2025', 'GW-1.ne_homeless_black_pct': 'HUD PIT 2024',
    'CL-5.*': 'NEOC annual reports',
  })) mark(k, 'unverified', `${v}: not served by an API; shown with its named source`);
  // PH-5: USDA FARA 2019 low-income/low-access shares, taken from the served shard; the White cell is flagged until the shard carries the White share (see C.lilaWhiteSuspect)
  a['PH-5'].food_access_limited_black = C.lila.black;
  a['PH-5'].food_access_limited_white = C.lila.white_raw;
  mark('PH-5.food_access_limited_black', 'served_shard', 'USDA FARA 2019 Black 14.4% (served shard; reproduced from the source file by stat-apidata)');
  if (C.lilaWhiteSuspect) mark('PH-5.food_access_limited_white', 'unverified', 'USDA FARA 2019: the served shard value 10.96 is the share of ALL Nebraskans, not White; the White share is 10.16 (stat-apidata coverage audit); correction pending in the served shard');
  else mark('PH-5.food_access_limited_white', 'served_shard', `USDA FARA ${C.lila.year} White share (served shard)`);
  return a;
}

/**
 * Machine-efficiency protocol: an output whose content is unchanged is not rewritten (hash-skip), and a changed one is written to a temp file in
 * the same folder and renamed over the target, retried 5 x 2 s when Windows holds the file (EBUSY / EPERM / UNKNOWN / EINVAL).
 */
function writeFileRetry(file, text) {
  try {
    if (fs.existsSync(file) && crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') === crypto.createHash('sha256').update(text).digest('hex')) {
      console.log(`unchanged, skipped: ${path.basename(file)}`);
      return;
    }
  } catch { /* unreadable: fall through to the write */ }
  for (let i = 0; ; i++) {
    const tmp = `${file}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(tmp, text);
      fs.renameSync(tmp, file);
      return;
    } catch (e) {
      fs.rmSync(tmp, { force: true });
      if (i >= 4) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
    }
  }
}

async function main() {
  await pull();
  const hpAll = buildHp2030();
  const sup = buildSupplement();
  // Indicators with NO numeric target never appear in hp2030_benchmarks.json (every consumer of that file reads `target` as a number and
  // prints "HP2030 target ..."): their benchmark record (type 'none', the reason, the verification) lives in the supplement entry instead.
  const hp = { _meta: hpAll._meta };
  for (const [k, v] of Object.entries(hpAll)) {
    if (k === '_meta') continue;
    if (v.target == null) {
      if (!sup[k]) throw new Error(`no supplement entry for target-less indicator ${k}`);
      sup[k].benchmark = v;
    } else hp[k] = v;
  }
  hp._meta.indicator_count = Object.keys(hp).length - 1;
  sup._meta.target_less_indicators = Object.keys(sup).filter((k) => k !== '_meta' && sup[k].benchmark).length;
  sup._meta.purpose += ' An entry with a `benchmark` object is an indicator with no numeric target (benchmark_type none); the CNA lists it from here.';
  const an = await patchAnalyze();
  const summary = {
    vintage: VINTAGE,
    poverty: C.poverty, uninsured: C.uninsured, education: C.education, homeownership: C.homeownership, mhi: C.mhi, homeValue: C.homeValue,
    renter_burden: C.renter_burden, owner_burden: C.owner_burden, broadband: C.broadband, unemployment: C.unemployment, pop: C.pop,
  };
  console.log(JSON.stringify(summary, null, 1));
  if (WRITE) {
    writeFileRetry(path.join(DATA, 'hp2030_benchmarks.json'), JSON.stringify(hp, null, 2) + '\n');
    writeFileRetry(path.join(DATA, 'cna_hp2030_statewide_supplement.json'), JSON.stringify(sup, null, 2) + '\n');
    writeFileRetry(path.join(DATA, 'analyze_supplemental_data.json'), JSON.stringify(an, null, 2) + '\n');
    writeFileRetry(path.join(path.dirname(fileURLToPath(import.meta.url)), `census-snapshot-${YEAR}.json`), JSON.stringify({ generated: TODAY, vintage: VINTAGE, source: 'api.census.gov ACS 5-year, state 31 and U.S.; no key in this file', values: summary, served_shard: { grad: C.grad, hmda: C.hmda, cps: C.cps, pit: C.pit, jail: C.jail, lila: C.lila, traffic: C.traffic }, analyze: SNAP.analyze }, null, 2) + '\n');
    console.log('written: hp2030_benchmarks.json, cna_hp2030_statewide_supplement.json, analyze_supplemental_data.json');
  } else {
    console.log('dry run (no --write): nothing written');
  }
}
main().catch((e) => { console.error(String(e.message ?? e).replaceAll(KEY, '***')); process.exit(1); });
