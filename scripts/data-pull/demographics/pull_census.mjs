// Decennial census (2010 SF1, 2020 DHC) demographic series for Nebraska: state, county, place, tract and ZCTA (exact counts; no sampling error).
// Variables are resolved by LABEL PATH per census year (the 2010 and 2020 products name variables differently: P003002 vs P3_002N).
// Race groups: race ALONE any origin (P3), race ALONE OR IN COMBINATION any origin (P6; groups overlap), plus all-race measures (age, median age, households).
// Non-Hispanic race counts at ZCTA are staged under the existing dec_pl94171_population ids (same definition, P5 table).
// Usage: node scripts/data-pull/demographics/pull_census.mjs [--geo state,county,place,tract,zcta] [--years 2010,2020]
import fs from 'node:fs';
import path from 'node:path';
import { get, rows as tbl, API, ROOT, stats } from './lib/client.mjs';
import { norm } from './lib/labels.mjs';
import { evalSpec, resolve, suppressionFor, tractBoundaries, r2 } from './lib/acs_engine.mjs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
const geos = arg('geo', 'state,county,place,tract,zcta').split(',');
const years = arg('years', '2020,2010').split(',').map(Number);
const DS = { 2010: 'sf1', 2020: 'dhc' };
const ROWS = path.join(ROOT, 'scripts', 'data-pull', '.cache', 'demographics', 'rows');
fs.mkdirSync(ROWS, { recursive: true });
const T = (...p) => ['Total', ...p].join('!!');
const alt = (...a) => a; // alternative wordings

// ---- specs: kind rate|count|median ; group table (same name in both years); race groups for P3/P6 are separate specs with raceGroup
const SPECS = [];
const S = (s) => SPECS.push({ domain: 'demographics', ...s });
S({ id: 'cen_population_total', label: 'Total population (decennial census count)', table: 'P1', kind: 'count', paths: [['Total']], unit: 'count', decimals: 0, subtopic: 'composition' });
const P3 = { all: [T(), 'All'], black: [T('Black or African American alone'), 'Black'], aian: [T('American Indian and Alaska Native alone'), 'Native American'],
  asian: [T('Asian alone'), 'Asian American'], nhpi: [T('Native Hawaiian and Other Pacific Islander alone'), 'Pacific Islander'], other: [T('Some Other Race alone'), 'Other'], multiracial: [T('Two or More Races'), 'Mixed/other'] };
for (const [g, [p, lab]] of Object.entries(P3)) {
  S({ id: 'cen_population_race_alone_any_origin', label: 'Population by race alone, any Hispanic origin (decennial census count; White includes Hispanic)', table: 'P3', kind: 'count', paths: [[p]], unit: 'count', decimals: 0, raceGroup: g, raceLabel: g === 'white' ? 'White (alone, incl. Hispanic)' : lab, subtopic: 'composition', race_basis: 'alone_any_origin' });
  if (g !== 'all') S({ id: 'cen_population_race_alone_any_origin_share', label: 'Share of population by race alone, any Hispanic origin (decennial census; White includes Hispanic)', table: 'P3', kind: 'rate', num: [[p]], den: [['Total']], unit: 'percent', decimals: 1, raceGroup: g, raceLabel: g === 'white' ? 'White (alone, incl. Hispanic)' : lab, subtopic: 'composition', race_basis: 'alone_any_origin' });
}
const P6 = { black: ['Black or African American alone or in combination with one or more other races', 'Black'],
  aian: ['American Indian and Alaska Native alone or in combination with one or more other races', 'Native American'], asian: ['Asian alone or in combination with one or more other races', 'Asian American'],
  nhpi: ['Native Hawaiian and Other Pacific Islander alone or in combination with one or more other races', 'Pacific Islander'], other: ['Some Other Race alone or in combination with one or more other races', 'Other'] };
for (const [g, [p, lab]] of Object.entries(P6)) {
  S({ id: 'cen_population_alone_or_in_combination', label: 'Population who reported the race alone or in combination with other races (decennial census count; groups overlap; White includes Hispanic)', table: 'P6', kind: 'count', paths: [['Total races tallied!!' + p]], unit: 'count', decimals: 0, raceGroup: g, raceLabel: lab, subtopic: 'composition', race_basis: 'alone_or_in_combination' });
  S({ id: 'cen_population_alone_or_in_combination_share', label: 'Share of population who reported the race alone or in combination with other races (decennial census; groups overlap; White includes Hispanic)', table: 'P6', kind: 'rate', num: [['Total races tallied!!' + p]], den: [], denFrom: { table: 'P1', path: 'Total' }, unit: 'percent', decimals: 1, raceGroup: g, raceLabel: lab, subtopic: 'composition', race_basis: 'alone_or_in_combination' });
}
const AGE = (labels) => ['Male', 'Female'].flatMap((s) => labels.map((l) => T(s, l)));
const U18 = AGE(['Under 5 years', '5 to 9 years', '10 to 14 years', '15 to 17 years']);
const A65 = AGE(['65 and 66 years', '67 to 69 years', '70 to 74 years', '75 to 79 years', '80 to 84 years', '85 years and over']);
const A1864 = AGE(['18 and 19 years', '20 years', '21 years', '22 to 24 years', '25 to 29 years', '30 to 34 years', '35 to 39 years', '40 to 44 years', '45 to 49 years', '50 to 54 years', '55 to 59 years', '60 and 61 years', '62 to 64 years']);
const rate = (id, label, table, num, den, o = {}) => S({ id, label, table, kind: 'rate', num, den: den ?? [['Total']], unit: 'percent', decimals: 1, subtopic: 'age_sex', ...o });
rate('cen_pct_under5', 'Population under 5 (decennial census, share of population)', 'P12', AGE(['Under 5 years']).map((x) => [x]));
rate('cen_pct_under18', 'Population under 18 (decennial census, share of population)', 'P12', U18.map((x) => [x]));
rate('cen_pct_18_to_64', 'Population 18 to 64 (decennial census, share of population)', 'P12', A1864.map((x) => [x]));
rate('cen_pct_65plus', 'Population 65 and over (decennial census, share of population)', 'P12', A65.map((x) => [x]));
rate('cen_pct_female', 'Female share of population (decennial census)', 'P12', [[T('Female')]]);
S({ id: 'cen_median_age', label: 'Median age, both sexes (decennial census, years)', table: 'P13', kind: 'median', paths: [['Median Age--!!Both sexes', 'Median age!!Both sexes']], unit: 'years', decimals: 1, subtopic: 'age_sex', iterRace: true });
const hh = (id, label, table, num, o = {}) => S({ id, label, table, kind: 'rate', num, den: [['Total']], unit: 'percent', decimals: 1, subtopic: 'households', ...o });
S({ id: 'cen_households_total', label: 'Households (decennial census count)', table: 'P16', tables: { 2010: 'P18' }, kind: 'count', paths: [['Total']], unit: 'count', decimals: 0, subtopic: 'households' });
hh('cen_family_household_rate', 'Family households (decennial census, share of households)', 'P16', [[T('Family households')]], { tables: { 2010: 'P18' } });
hh('cen_married_couple_family_rate', 'Married-couple family households (decennial census, share of households)', 'P16', [[T('Family households', 'Married couple family'), T('Family households', 'Husband-wife family')]], { tables: { 2010: 'P18' } });
hh('cen_female_householder_family_rate', 'Female-householder families, no spouse present (decennial census, share of households)', 'P16', [[T('Family households', 'Other family', 'Female householder, no spouse present'), T('Family households', 'Other family', 'Female householder, no husband present')]], { tables: { 2010: 'P18' } });
hh('cen_living_alone_rate', 'One-person nonfamily households, householder living alone (decennial census, share of households)', 'P16', [[T('Nonfamily households', 'Householder living alone')]], { tables: { 2010: 'P18' } });
hh('cen_households_with_children_rate', 'Households with one or more people under 18 (decennial census, share of households)', 'P21', [[T('Households with one or more people under 18'), T('Households with one or more people under 18 years')]], { tables: { 2010: 'P20' } });
hh('cen_multigenerational_household_rate', 'Households with three or more generations (decennial census, share of households)', 'PCT14', [[T('Household has three or more generations')]]);
S({ id: 'cen_same_sex_unmarried_partner_household_rate', label: 'Same-sex unmarried-partner households (decennial census, share of households)', table: 'PCT15', kind: 'rate', den: [['Total']], unit: 'percent', decimals: 1, subtopic: 'households',
  perYear: { 2020: [[T('Unmarried-partner household', 'Same-sex unmarried partner households')]], 2010: [[T('Unmarried-partner households', 'Male householder and male partner')], [T('Unmarried-partner households', 'Female householder and female partner')]] } });
S({ id: 'cen_same_sex_married_couple_household_rate', label: 'Same-sex married-couple households (2020 census, share of households)', table: 'PCT15', kind: 'rate', den: [['Total']], unit: 'percent', decimals: 1, subtopic: 'households', perYear: { 2020: [[T('Married couple household', 'Same-sex married couple household')]] } });
// ZCTA non-Hispanic race counts (P5), staged under the EXISTING dec_pl94171_population ids (same definition as PL 94-171 P2; PL has no ZCTA geography)
const NH = { all: [T(), 'All'], white: [T('Not Hispanic or Latino', 'White alone'), 'White'], black: [T('Not Hispanic or Latino', 'Black or African American alone'), 'Black'], aian: [T('Not Hispanic or Latino', 'American Indian and Alaska Native alone'), 'Native American'],
  asian: [T('Not Hispanic or Latino', 'Asian alone'), 'Asian American'], nhpi: [T('Not Hispanic or Latino', 'Native Hawaiian and Other Pacific Islander alone'), 'Pacific Islander'], other: [T('Not Hispanic or Latino', 'Some Other Race alone'), 'Other'],
  multiracial: [T('Not Hispanic or Latino', 'Two or More Races'), 'Mixed/other'], hispanic: [T('Hispanic or Latino'), 'Latino'] };
for (const [g, [p, lab]] of Object.entries(NH)) {
  S({ id: 'dec_pl94171_population', label: 'Population (decennial census)', table: 'P5', kind: 'count', paths: [[p]], unit: 'count', decimals: 0, raceGroup: g, raceLabel: lab, subtopic: 'composition', onlyGeo: 'zcta', noMeta: true });
  if (g !== 'all') S({ id: 'dec_pl94171_population_share', label: 'Share of population (decennial census) (%)', table: 'P5', kind: 'rate', num: [[p]], den: [['Total']], unit: 'percent', decimals: 1, raceGroup: g, raceLabel: lab, subtopic: 'composition', onlyGeo: 'zcta', noMeta: true });
}
export { SPECS };

// ---- decennial layout + fetch
const lcache = new Map();
async function declayout(year, group) {
  const k = year + group; if (lcache.has(k)) return lcache.get(k);
  const g = await get(`${API}/${year}/dec/${DS[year]}/groups/${group}.json`, { allow404: true, needKey: false });
  let out = null;
  if (g?.variables) {
    out = { byPath: new Map(), byNum: new Map() };
    for (const [n, v] of Object.entries(g.variables)) {
      const m = n.match(/^(?:PCT|P|H)\d+[A-Z]*?_?(\d{3})N?$/);
      if (!m || /(NA|EA|MA)$/.test(n)) continue;
      const p = norm(String(v.label).replace(/^\s*!!/, ''));
      if (!out.byPath.has(p)) out.byPath.set(p, Number(m[1]));
      out.byNum.set(Number(m[1]), p);
    }
  }
  lcache.set(k, out); return out;
}
const zl = {};
function crosswalkZctas() {
  const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_crosswalk.json'), 'utf8').replace(/^\uFEFF/, ''));
  const z = new Set(j.filter((r) => r.geography_type === 'zcta').map((r) => r.geography_id));
  const zz = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_zip_crosswalk.json'), 'utf8').replace(/^\uFEFF/, ''));
  for (const r of zz.zips) if (r.status === 'zcta_current') z.add(r.zip);
  return [...z].sort();
}
const geoq = (geo) => geo === 'state' ? 'for=state:31' : geo === 'county' ? 'for=county:*&in=state:31' : geo === 'place' ? 'for=place:*&in=state:31' : geo === 'tract' ? 'for=tract:*&in=state:31&in=county:*' : 'for=zip%20code%20tabulation%20area:' + (zl.z ??= crosswalkZctas()).join(',');
const gidOf = (rec, geo) => geo === 'state' ? '31' : geo === 'county' ? '31' + rec.county : geo === 'place' ? '31' + rec.place : geo === 'tract' ? '31' + rec.county + rec.tract : rec['zip code tabulation area'];
async function fetchDec(year, geo, group) {
  const raw = await get(`${API}/${year}/dec/${DS[year]}?get=NAME,group(${group})&${geoq(geo)}`, { allow404: true });
  if (!raw) return null;
  const out = new Map();
  for (const rec of tbl(raw)) {
    const vars = {};
    for (const [k, v] of Object.entries(rec)) {
      const m = k.match(/^(?:PCT|P|H)\d+[A-Z]*?_?(\d{3})N?$/);
      if (!m || /(NA)$/.test(k) && !/_\d{3}N$/.test(k)) continue;
      const n = v === null || v === '' || v === undefined ? null : Number(v);
      vars[Number(m[1])] = { E: n === null || Number.isNaN(n) || n <= -111111111 ? null : n, M: null };
    }
    out.set(gidOf(rec, geo), { name: rec.NAME, vars });
  }
  return out;
}
let bridge;
const shortPlace = (n) => n.replace(/, Nebraska$/, '').replace(/ (city|village|town|CDP|borough|municipality)$/i, '');

async function runGeoYear(geo, year) {
  const rows = []; const cov = {};
  const by = new Map();
  for (const s of SPECS) { if (s.onlyGeo && s.onlyGeo !== geo) continue; const tb = s.tables?.[year] ?? s.table; if (s.perYear && !s.perYear[year]) continue; (by.get(tb) ?? by.set(tb, []).get(tb)).push(s); }
  bridge ??= new Map(JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, '')).map((b) => [b.place_fips, b]));
  for (const [tb, specs] of by) {
    const lay = await declayout(year, tb);
    const data = lay ? await fetchDec(year, geo, tb) : null;
    for (const s of specs) {
      const ck = s.raceGroup ? s.id + '|' + s.raceGroup : s.id;
      const c = (cov[ck] = { table: tb, status: 'ok', nRows: 0, zeroDen: {}, suppressed: {} });
      if (!lay || !data) { c.status = 'group_unavailable'; continue; }
      let nums, dens, denData = null;
            if (s.kind === 'rate') { nums = resolve(lay, s.perYear ? s.perYear[year] : s.num); dens = s.denFrom ? [] : resolve(lay, s.den); }
      else nums = resolve(lay, s.paths ?? [s.path]);
      if (!nums || dens === null) { c.status = 'layout_missing'; continue; }
      if (s.denFrom) { const l2 = await declayout(year, s.denFrom.table); const n2 = l2 ? resolve(l2, [[s.denFrom.path]]) : null; if (!n2) { c.status = 'layout_missing'; continue; } dens = n2.map((x) => 1000 + x); denData = await fetchDec(year, geo, s.denFrom.table); }
      const r = { nums, dens, denMinus: [] };
      for (const [gid, rec] of data) {
        let vars = rec.vars;
        if (denData) { const d = denData.get(gid); if (!d) continue; vars = { ...vars }; for (const [k, v] of Object.entries(d.vars)) vars[1000 + Number(k)] = v; }
        const res = evalSpec(s.kind, r, vars);
        if (!res) continue;
        if (res.zeroDen) { c.zeroDen.all = (c.zeroDen.all || 0) + 1; continue; }
        const reason = suppressionFor(s.kind, res, s);
        let geoId = gid, placeFips;
        if (geo === 'place') { placeFips = gid; const b = bridge.get(gid); geoId = b ? b.city_id : 'City:' + shortPlace(rec.name); }
        const row = { indicator_id: s.id, indicator: s.label, domain: 'demographics', geography_id: geoId, ...(placeFips ? { place_fips: placeFips } : {}), geography_level: geo,
          ...(geo === 'zcta' ? {} : { geography_name: geo === 'state' ? 'Nebraska' : geo === 'place' ? shortPlace(rec.name) : rec.name }),
          race_group: s.raceGroup ?? 'all', raceth_label: s.raceLabel ?? 'All', value: reason ? null : r2(res.value), unit: s.kind === 'rate' ? 'percent' : s.unit, year, moe: null };
        if (res.num !== null && res.num !== undefined) row.numerator = Math.round(res.num);
        if (res.den !== null && res.den !== undefined) row.denominator = Math.round(res.den);
        row.suppressed = !!reason; if (reason) { row.suppression_reason = reason; c.suppressed[reason] = (c.suppressed[reason] || 0) + 1; }
        if (geo === 'tract') row.tract_boundaries = String(year);
        row.source = `DEC${year}-${DS[year].toUpperCase()}`;
        rows.push(row); c.nRows++;
      }
    }
  }
  return { rows, cov };
}
const isMain = /pull_census\.mjs$/.test((process.argv[1] ?? '').replace(/\\/g, '/'));
if (isMain) {
  for (const geo of geos) for (const year of years) {
    const t0 = Date.now();
    const { rows, cov } = await runGeoYear(geo, year);
    const f = path.join(ROWS, `cen_${geo}_${year}`);
    fs.writeFileSync(f + '.json', JSON.stringify(rows)); fs.writeFileSync(f + '.cov.json', JSON.stringify(cov));
    const bad = Object.entries(cov).filter(([, v]) => v.status !== 'ok');
    console.log(`cen ${geo} ${year}: ${rows.length} rows, ${Object.keys(cov).length - bad.length}/${Object.keys(cov).length} specs ok (${((Date.now() - t0) / 1000).toFixed(0)}s; api ${stats.requests}, cached ${stats.cached})`);
    for (const [k, v] of bad) console.log(`   ${v.status}: ${k} (${v.table})`);
  }
}
