#!/usr/bin/env node
/**
 * Authoritative-source verification: compares published indicator values against the Census Bureau
 * API (ACS 5-year SUBJECT tables, which publish rates/medians BY RACE directly) and writes
 * reports/census-verification.json. The API key is read from .env.local (CENSUS_API_KEY) and is
 * never printed or written anywhere.
 *
 *   node scripts/data-quality/verify-census.mjs [--year=2023] [--out=<file>]
 *
 * A (file, indicator) pair PASSES when >= 95% of compared cells are within its tolerance
 * (percent: 1.5 points, usd: 2% relative) -- ACS tables are rounded/MOE-bound, so exact equality is not required.
 * Used as evidence for entries in fixes.json (see CHANGELOG.md). Specs describe the data AFTER apply-fixes (percent 0-100);
 * `scale` is only kept where a file legitimately stays a 0-1 proportion (SS001). Run `apply-fixes.mjs --revert` first to
 * reproduce the pre-fix FAIL evidence (acs_unemployment_rate county 29.7%, poverty/unemployment x100 PASS).
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA_DIR, __dirname, loadRaceMap, readJson, rowsOf, resolveGeo } from './lib.mjs';

const arg = (n, d) => (process.argv.find((a) => a.startsWith(`--${n}=`)) ?? `--${n}=${d}`).split('=')[1];
const YEAR = Number(arg('year', 2023));
let YEAR_OVERRIDE = null;
const OUT = arg('out', path.join(__dirname, 'reports', 'census-verification.json'));

const envTxt = fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8');
const KEY = (envTxt.match(/^CENSUS_API_KEY=(.+)$/m) ?? [])[1]?.trim().replace(/^["']|["']$/g, '');
if (!KEY) { console.error('CENSUS_API_KEY missing from .env.local'); process.exit(2); }

const api = async (p) => {
  const r = await fetch(`https://api.census.gov/data/${p}${p.includes('?') ? '&' : '?'}key=${KEY}`);
  if (!r.ok) throw new Error(`census ${r.status} for ${p.split('?')[0]}`);
  return r.json();
};

const RACE_RES = {
  white: /(^|!!)White alone$/, black: /Black or African American( alone)?$/, aian: /American Indian and Alaska Native( alone)?$/,
  asian: /Asian( alone)?$/, nhpi: /Native Hawaiian and Other Pacific Islander( alone)?$/, other: /Some other race( alone)?$/,
  multiracial: /Two or more races$/, hispanic: /Hispanic or Latino( origin)?( \(of any race\))?$/,
};

/** Resolve {race -> variable} for one column of a subject table by label regex. */
async function raceVars(table, column, mustContain) {
  const meta = await api(`${YEAR_OVERRIDE ?? YEAR}/acs/acs5/subject/groups/${table}.json`);
  const out = {};
  for (const [v, d] of Object.entries(meta.variables)) {
    if (!v.endsWith('E') || !v.startsWith(`${table}_${column}_`)) continue;
    const label = d.label;
    if (mustContain && !mustContain.test(label)) continue;
    if (/not Hispanic or Latino/i.test(label)) continue;
    for (const [race, re] of Object.entries(RACE_RES)) if (re.test(label) && !out[race]) out[race] = v;
  }
  return out;
}

async function truth(table, column, mustContain, geoLevel) {
  const vars = await raceVars(table, column, mustContain);
  const names = Object.values(vars);
  const forQ = geoLevel === 'county' ? 'for=county:*&in=state:31' : 'for=zip%20code%20tabulation%20area:*';
  const d = await api(`${YEAR_OVERRIDE ?? YEAR}/acs/acs5/subject?get=NAME,${names.join(',')}&${forQ}`);
  const hdr = d[0];
  const t = new Map(); // geoId -> race -> value
  for (const row of d.slice(1)) {
    const id = geoLevel === 'county' ? '31' + row[hdr.indexOf('county')] : row[hdr.indexOf('zip code tabulation area')];
    const m = {};
    for (const [race, v] of Object.entries(vars)) { const x = parseFloat(row[hdr.indexOf(v)]); if (Number.isFinite(x) && x >= 0) m[race] = x; }
    t.set(id, m);
  }
  return t;
}

const raceMap = loadRaceMap().label;
function cells(file, indicatorId, measure, geoLevel, yearFilter, scale = 1) {
  const { json } = readJson(path.join(DATA_DIR, file));
  const out = [];
  for (const r of rowsOf(json)) {
    if ((r.indicator_id ?? r.indicator) !== indicatorId) continue;
    if (measure != null && (r.measure ?? '') !== measure) continue;
    if (Number(r.year ?? r.vintage_year) !== yearFilter) continue;
    const g = resolveGeo(r);
    if (g.level !== geoLevel) continue;
    const label = r.raceth_label ?? r.race_label ?? r.race_group;
    const race = raceMap[String(label ?? r.race_group).toLowerCase()];
    if (typeof r.value !== 'number') continue;
    out.push({ id: g.id, race, value: r.value * scale });
  }
  return out;
}

function compare(t, cs, tol) {
  let n = 0, ok = 0; const diffs = [];
  for (const c of cs) {
    const tv = t.get(c.id)?.[c.race];
    if (tv == null) continue;
    n++;
    const d = tol.rel ? Math.abs(c.value - tv) / Math.max(tv, 1) : Math.abs(c.value - tv);
    if (d <= (tol.rel ?? tol.abs)) ok++;
    diffs.push({ id: c.id, race: c.race, file: c.value, census: tv, absDiff: +Math.abs(c.value - tv).toFixed(2) });
  }
  diffs.sort((a, b) => b.absDiff - a.absDiff);
  const sorted = diffs.map((x) => x.absDiff).sort((a, b) => a - b);
  return { compared: n, withinTol: ok, passRate: n ? +(ok / n).toFixed(3) : null, medianAbsDiff: sorted[sorted.length >> 1] ?? null, worst: diffs.slice(0, 3) };
}

const SPECS = [
  // [label, table, column, mustContain, geoLevel, tol, checks[{file, id, measure}]]
  ['unemployment rate (S2301 C04)', 'S2301', 'C04', /Unemployment rate!!Population 16 years and over!!RACE/, 'county', { abs: 1.5 }, [
    ['geo_indicators_acs_allrace_county.json', 'acs_unemployment_rate', null],
    ['geo_indicators_workforce_allrace.json', 'WF001', 'WF001'],
    ['geo_indicators_county_allrace.json', 'unemployment_rate', 'unemployment_rate', { year: 2022 }],
    ['geo_indicators_county_allrace.json', 'acs5_2022.unemployment_rate', 'unemployment_rate_percent', { year: 2022 }],
    ['geo_indicators_economics_r1_allrace.json', 'unemployment_rate', null, { year: 2022 }],
  ]],
  ['employment-population ratio (S2301 C03)', 'S2301', 'C03', /Employment\/Population Ratio!!Population 16 years and over!!RACE/, 'county', { abs: 1.5 }, [
    ['geo_indicators_workforce_allrace.json', 'WF002', 'WF002'],
    ['geo_indicators_economics_r1_allrace.json', 'economics.unemployment', null, { year: 2022, scale: 100 }],
  ]],
  ['labor force participation (S2301 C02)', 'S2301', 'C02', /Labor Force Participation Rate!!Population 16 years and over!!RACE/, 'county', { abs: 1.5 }, [
    ['geo_indicators_workforce_allrace.json', 'WF003', 'WF003'],
    ['geo_indicators_economics_r1_allrace.json', 'economics.unemployment', null, { year: 2022, scale: 100 }],
  ]],
  ['poverty rate (S1701 C03)', 'S1701', 'C03', /Population for whom poverty status is determined!!RACE/, 'county', { abs: 1.5 }, [
    ['geo_indicators_acs_allrace_county.json', 'acs_poverty_rate', null],
    ['geo_indicators_county_allrace.json', 'poverty_rate', 'poverty_rate', { year: 2022 }],
    ['geo_indicators_economics_r1_allrace.json', 'poverty_rate', null, { year: 2022 }],
    ['geo_indicators_social_services_allrace.json', 'SS001', 'SS001', { scale: 100 }],
  ]],
  ['median household income (S1903 C03)', 'S1903', 'C03', /HOUSEHOLD INCOME BY RACE/, 'county', { rel: 0.02 }, [
    ['geo_indicators_acs_allrace_county.json', 'acs_median_household_income', null],
    ['geo_indicators_county_allrace.json', 'median_household_income', 'median_household_income', { year: 2022 }],
  ]],
  ['unemployment rate, ZCTA (S2301 C04)', 'S2301', 'C04', /Unemployment rate!!Population 16 years and over!!RACE/, 'zcta', { abs: 1.5 }, [
    [`geo_indicators_acs_allrace_zcta_${YEAR}.json`, 'acs_unemployment_rate', null],
  ]],
  ['poverty rate, ZCTA (S1701 C03)', 'S1701', 'C03', /Population for whom poverty status is determined!!RACE/, 'zcta', { abs: 1.5 }, [
    [`geo_indicators_acs_allrace_zcta_${YEAR}.json`, 'acs_poverty_rate', null],
  ]],
  ['median household income, ZCTA (S1903 C03)', 'S1903', 'C03', /HOUSEHOLD INCOME BY RACE/, 'zcta', { rel: 0.02 }, [
    [`geo_indicators_acs_allrace_zcta_${YEAR}.json`, 'acs_median_household_income', null],
  ]],
];

const results = [];
for (const [label, table, col, must, level, tol, checks] of SPECS) {
  let t;
  try { t = await truth(table, col, must, level); } catch (e) { results.push({ label, error: e.message }); console.log(`${label}: ERROR ${e.message}`); continue; }
  for (const [file, id, measure, opt = {}] of checks) {
    if (!fs.existsSync(path.join(DATA_DIR, file))) { results.push({ label, file, indicator: id, error: 'file missing' }); continue; }
    const yr = opt.year ?? YEAR;
    let tt = t;
    if (yr !== YEAR) { YEAR_OVERRIDE = yr; try { tt = await truth(table, col, must, level); } finally { YEAR_OVERRIDE = null; } }
    const r = compare(tt, cells(file, id, measure, level, yr, opt.scale ?? 1), tol);
    const verdict = r.compared === 0 ? 'NO_OVERLAP' : r.passRate >= 0.95 ? 'PASS' : 'FAIL';
    results.push({ label, file, indicator: id, measure, level, year: yr, scale: opt.scale ?? 1, tolerance: tol, verdict, ...r });
    console.log(`${verdict.padEnd(10)} ${file} ${id}/${measure ?? '-'} [${level} ${yr}${opt.scale ? ' x' + opt.scale : ''}] compared ${r.compared}, within tol ${r.withinTol} (${r.passRate}), median |diff| ${r.medianAbsDiff}`);
  }
}
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify({ year: YEAR, generatedAt: new Date().toISOString(), source: 'Census ACS 5-year subject tables S2301/S1701/S1903 (api.census.gov)', results }, null, 1));
console.log('wrote', OUT);
