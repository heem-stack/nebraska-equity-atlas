#!/usr/bin/env node
/**
 * census-verify / other.mjs - non-ACS Census datasets: Decennial PL 94-171 (2010, 2020), PEP charv (vintage 2025), SAHIE, SAIPE.
 * Each family's variables are the pipeline's declared provenance (scripts/data-pull/demographics/dec_pl.mjs, pep_charv.mjs,
 * economics/saipe_poverty_income.py, health_social_infra/pull_sahie.py), re-pulled here independently. Appends to <out>/ledger.jsonl + counts.json.
 *
 *   node scripts/audits/census-verify/other.mjs [--families=dec,pep,sahie,saipe] [--levels=state,county,place,tract] [--out=<dir>]
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, SCRATCH, API, censusGet, table, redact } from './lib/census-client.mjs';
import { classify } from './lib/classify.mjs';
import { extract, loadExtract, extractedYears } from './lib/served.mjs';
import { perfEnd } from './lib/perf.mjs';

const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const FAMS = arg('families', 'dec,pep,sahie,saipe').split(',');
const LVLS = arg('levels', 'state,county,place,tract').split(',');
const OUT = arg('out', path.join(SCRATCH, 'out', 'other'));
fs.mkdirSync(OUT, { recursive: true });
const ledgerFile = path.join(OUT, 'ledger.jsonl');
const countsFile = path.join(OUT, 'counts.json');
if (fs.existsSync(ledgerFile)) fs.unlinkSync(ledgerFile);
const counts = { cells: {}, coverageMissing: {}, notPublished: {}, specUnresolved: {}, unmappedPlaces: {}, moeOff: {}, placeNameMismatch: {} };
const bump = (o, k, f = 1) => { o[k] = (o[k] || 0) + f; };
const bridge = new Map(JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, '')).map((p) => [p.city_id, p.place_fips]));
const r2 = (x) => Math.round(x * 100) / 100;

const GEOQ = { state: 'for=state:31', county: 'for=county:*&in=state:31', place: 'for=place:*&in=state:31', tract: 'for=tract:*&in=state:31&in=county:*' };
const gidOf = (level, rec) => (level === 'state' ? '31' : level === 'county' ? '31' + rec.county : level === 'place' ? '31' + rec.place : '31' + rec.county + rec.tract);
const num = (x) => { const n = Number(x); return x === null || x === '' || Number.isNaN(n) || n <= -100000000 ? null : n; };

const IDS = {
  dhc: ['dec_dhc2020_households', 'dec_dhc2020_homeownership_rate'],
  s0201: ['acs1spp_s0201_bachelors_or_higher_rate', 'acs1spp_s0201_graduate_degree_rate', 'acs1spp_s0201_hs_or_higher_rate', 'acs1spp_s0201_less_than_hs_rate', 'acs1spp_s0201_homeownership_rate', 'acs1spp_s0201_median_gross_rent', 'acs1spp_s0201_median_home_value', 'acs1spp_s0201_owner_cost_burdened_rate', 'acs1spp_s0201_rent_burdened_rate'],
  cbp: ['cbp_establishments', 'cbp_employment', 'cbp_annual_payroll'],
  nonemp: ['nonemployer_establishments', 'nonemployer_receipts'],
  abs: ['abs_employer_firms', 'abs_employer_firm_employment', 'abs_employer_firm_payroll', 'abs_employer_firm_receipts', 'abs_employer_firm_share', 'abs_nonemployer_firms', 'abs_nonemployer_receipts', 'abs_nonemployer_firm_share'],
  sahie: ['sahie_uninsured_under65_pct', 'sahie_uninsured_under19_pct'],
  saipe: ['saipe_poverty_rate', 'saipe_child_poverty_rate', 'saipe_median_household_income', 'saipe_poverty_count'],
  dec: ['dec_pl94171_population', 'dec_pl94171_population_share', 'dec_pl94171_population_change_2010_2020_pct'],
  pep: ['pep_v2025_population', 'pep_v2025_population_share'],
};
const extractIds = new Set(FAMS.flatMap((f) => IDS[f] || []));
const TAG = 'other_' + FAMS.join('_');
extract(extractIds, { levels: LVLS, tag: TAG });

function emit(fam, id, level, gid, race, year, served, api, v, src) {
  bump(counts.cells, `${fam}|${id}|${level}|${year}|_n`);
  bump(counts.cells, `${fam}|${id}|${level}|${year}|${v.status}`);
  if (!['mismatch', 'coverage_gap'].includes(v.status)) return;
  const rec = {
    series_id: `${fam}:${id}`, indicator_id: id, geo_level: level, geo_id: gid, race, year: Number(year), served_value: served, api_value: api.value, api_moe: null,
    abs_diff: v.abs_diff, rel_diff: v.rel_diff, root_cause: v.root_cause, severity: v.severity,
    pipeline_step: { dec: 'scripts/data-pull/demographics/dec_pl.mjs -> shards', pep: 'scripts/data-pull/demographics/pep_charv.mjs -> shards', sahie: 'scripts/data-pull/health_social_infra/pull_sahie.py -> shards', cbp: 'scripts/data-pull/economics/cbp_nonemployer_business.py -> shards', nonemp: 'scripts/data-pull/economics/cbp_nonemployer_business.py -> shards', abs: 'scripts/data-pull/economics/abs_business_ownership.py -> shards', s0201: 'ACS 1-year Selected Population Profile S0201 pull -> shards', dhc: 'Decennial 2020 DHC table H4 tenure pull -> shards', saipe: 'scripts/data-pull/economics/saipe_poverty_income.py -> shards' }[fam] || '',
    proposed_fix: 'regenerate from the API value', note: v.note || '', source_file: src || '', status: v.status,
  };
  fs.appendFileSync(ledgerFile, JSON.stringify(rec) + '\n');
}

const DEC = {
  2010: { total: 'P002001', hisp: 'P002002', white: 'P002005', black: 'P002006', aian: 'P002007', asian: 'P002008', nhpi: 'P002009', other: 'P002010', multiracial: 'P002011' },
  2020: { total: 'P2_001N', hisp: 'P2_002N', white: 'P2_005N', black: 'P2_006N', aian: 'P2_007N', asian: 'P2_008N', nhpi: 'P2_009N', other: 'P2_010N', multiracial: 'P2_011N' },
};
const DEC_GROUP = { all: 'total', white: 'white', black: 'black', aian: 'aian', asian: 'asian', nhpi: 'nhpi', other: 'other', multiracial: 'multiracial', hispanic: 'hisp' };

async function decYear(level, year) {
  const v = DEC[year];
  const raw = await censusGet(`${API}/${year}/dec/pl?get=NAME,${Object.values(v).join(',')}&${GEOQ[level]}`);
  const m = new Map();
  if (!raw) return m;
  m.names = new Map();
  for (const rec of table(raw)) { const vals = {}; for (const [k, col] of Object.entries(v)) vals[k] = num(rec[col]); const gid = gidOf(level, rec); m.set(gid, vals); if (level === 'place') { const k = shortPlace(rec.NAME); (m.names.get(k) ?? m.names.set(k, []).get(k)).push(gid); } }
  return m;
}

const bridgeName = new Map(JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, '')).map((p) => [p.city_id, p.name]));
const shortPlace = (n) => n.replace(/, Nebraska$/, '').replace(/ (city|village|town|CDP|borough|municipality)$/i, '');
// place FIPS are recoded between vintages by the Census (Inland CDP 3124055 in 2010, 3124005 from 2020): resolve by the vintage's own NAME when the id is absent
const apiId = (level, gid, T, names) => {
  if (level !== 'place') return gid;
  const f = bridge.get(gid);
  if (!f) return null;
  if (T && T.has(f)) return f;
  const alt = names && names.get(bridgeName.get(gid));
  return alt && alt.length === 1 ? alt[0] : f;
};

if (FAMS.includes('dec')) {
  for (const level of LVLS) {
    const d10 = await decYear(level, 2010);
    const d20 = await decYear(level, 2020);
    for (const year of ['2010', '2020']) {
      const served = await loadExtract(level, year, TAG);
      const T = year === '2010' ? d10 : d20;
      for (const id of ['dec_pl94171_population', 'dec_pl94171_population_share']) {
        for (const r of served.get(id) || []) {
          const aid = apiId(level, r.gid, T, T.names);
          if (!aid) { bump(counts.unmappedPlaces, r.gid); continue; }
          const vals = T.get(aid);
          const key = DEC_GROUP[r.race];
          let apiV = null;
          if (vals && key && vals[key] !== null) apiV = id === 'dec_pl94171_population' ? vals[key] : (r.race === 'all' || !vals.total ? null : (100 * vals[key]) / vals.total);
          const kind = id === 'dec_pl94171_population' ? 'count' : 'rate';
          const alts = [];
          if (vals && key) for (const [rg, kk] of Object.entries(DEC_GROUP)) { if (rg === r.race) continue; const x = id === 'dec_pl94171_population' ? vals[kk] : vals.total ? (100 * vals[kk]) / vals.total : null; alts.push({ label: `race:${rg}`, value: x }); }
          const v = classify({ served: { value: r.value, suppressed: r.s > 0, reason: r.why }, api: { value: apiV, kind }, alts });
          emit('dec', id, level, r.gid, r.race, year, r.value, { value: apiV }, v, r.src);
        }
      }
    }
    if (level !== 'tract') {
      const served = await loadExtract(level, '2020', TAG);
      for (const r of served.get('dec_pl94171_population_change_2010_2020_pct') || []) {
        const aid20 = apiId(level, r.gid, d20, d20.names); const aid10 = apiId(level, r.gid, d10, d10.names);
        if (!aid20) { bump(counts.unmappedPlaces, r.gid); continue; }
        const a = d10.get(aid10), b = d20.get(aid20), key = DEC_GROUP[r.race];
        let apiV = null; let rule = null;
        if (a && b && key && a[key] !== null && b[key] !== null && a[key] > 0) { apiV = (100 * (b[key] - a[key])) / a[key]; if (a[key] < 50) rule = 'low_n'; }
        const v = classify({ served: { value: r.value, suppressed: r.s > 0, reason: r.why }, api: { value: apiV, kind: 'rate', suppressByRule: rule } });
        emit('dec', 'dec_pl94171_population_change_2010_2020_pct', level, r.gid, r.race, '2020', r.value, { value: apiV }, v, r.src);
      }
    }
    console.log('dec done', level);
  }
}

if (FAMS.includes('pep')) {
  const PEP = [['all', '001', '0'], ['white', '002', '1'], ['black', '004', '0'], ['aian', '006', '0'], ['asian', '012', '0'], ['nhpi', '050', '0'], ['multiracial', '102', '0'], ['hispanic', '001', '2']];
  for (const level of ['state', 'county'].filter((l) => LVLS.includes(l))) {
    const raw = table(await censusGet(`${API}/2025/pep/charv?get=NAME,POP,YEAR,MONTH,POPGROUP,HISP,SEX,AGE&${GEOQ[level]}&MONTH=7&SEX=0&AGE=0000&UNIVERSE=R`));
    const idx = new Map();
    for (const r of raw) idx.set(`${gidOf(level, r)}|${r.YEAR}|${r.POPGROUP}|${r.HISP}`, num(r.POP));
    for (const year of extractedYears(level, TAG).filter((y) => Number(y) >= 2020)) {
      const served = await loadExtract(level, year, TAG);
      for (const id of IDS.pep) for (const r of served.get(id) || []) {
        const spec = PEP.find((p) => p[0] === r.race);
        const n = spec ? idx.get(`${r.gid}|${year}|${spec[1]}|${spec[2]}`) ?? null : null;
        const tot = idx.get(`${r.gid}|${year}|001|0`);
        const apiV = id === 'pep_v2025_population' ? n : (n !== null && tot > 0 && r.race !== 'all' ? (100 * n) / tot : null);
        const alts = PEP.filter((p) => p[0] !== r.race).map((p) => ({ label: `race:${p[0]}`, value: id === 'pep_v2025_population' ? idx.get(`${r.gid}|${year}|${p[1]}|${p[2]}`) ?? null : null }));
        const v = classify({ served: { value: r.value, suppressed: r.s > 0, reason: r.why }, api: { value: apiV, kind: id === 'pep_v2025_population' ? 'count' : 'rate' }, alts });
        emit('pep', id, level, r.gid, r.race, year, r.value, { value: apiV }, v, r.src);
      }
    }
    console.log('pep done', level);
  }
}

if (FAMS.includes('sahie')) {
  const RACE = { 0: 'all', 1: 'white', 2: 'black', 3: 'hispanic', 4: 'aian', 5: 'asian', 6: 'nhpi', 7: 'multiracial' };
  for (const level of ['state', 'county'].filter((l) => LVLS.includes(l))) {
    for (const year of extractedYears(level, TAG).filter((y) => /^\d{4}$/.test(y))) {
      const served = await loadExtract(level, year, TAG);
      for (const [id, age] of [['sahie_uninsured_under65_pct', '0'], ['sahie_uninsured_under19_pct', '4']]) {
        const rowsS = served.get(id) || [];
        if (!rowsS.length) continue;
        const raw = await censusGet(`${API}/timeseries/healthins/sahie?get=NAME,PCTUI_PT,PCTUI_MOE,RACECAT&${GEOQ[level]}&time=${year}&AGECAT=${age}&SEXCAT=0&IPRCAT=0`);
        const m = new Map();
        for (const rec of raw ? table(raw) : []) m.set(`${level === 'state' ? '31' : '31' + rec.county}|${RACE[rec.RACECAT]}`, num(rec.PCTUI_PT));
        for (const r of rowsS) {
          const apiV = m.get(`${r.gid}|${r.race}`) ?? null;
          const alts = Object.values(RACE).filter((x) => x !== r.race).map((x) => ({ label: `race:${x}`, value: m.get(`${r.gid}|${x}`) ?? null }));
          const v = classify({ served: { value: r.value, suppressed: r.s > 0, reason: r.why }, api: { value: apiV, kind: 'rate' }, alts });
          emit('sahie', id, level, r.gid, r.race, year, r.value, { value: apiV }, v, r.src);
        }
      }
    }
    console.log('sahie done', level);
  }
}

if (FAMS.includes('saipe')) {
  const VARS = 'NAME,SAEPOVALL_PT,SAEPOVRTALL_PT,SAEPOVRT0_17_PT,SAEMHI_PT';
  const DEF = { saipe_poverty_rate: ['SAEPOVRTALL_PT', 'rate'], saipe_child_poverty_rate: ['SAEPOVRT0_17_PT', 'rate'], saipe_median_household_income: ['SAEMHI_PT', 'median'], saipe_poverty_count: ['SAEPOVALL_PT', 'count'] };
  for (const level of ['state', 'county'].filter((l) => LVLS.includes(l))) {
    for (const year of extractedYears(level, TAG).filter((y) => /^\d{4}$/.test(y))) {
      const served = await loadExtract(level, year, TAG);
      if (![...Object.keys(DEF)].some((id) => (served.get(id) || []).length)) continue;
      const raw = await censusGet(`${API}/timeseries/poverty/saipe?get=${VARS}&${GEOQ[level]}&time=${year}`);
      const m = new Map();
      for (const rec of raw ? table(raw) : []) m.set(level === 'state' ? '31' : '31' + rec.county, rec);
      for (const [id, [col, kind]] of Object.entries(DEF)) for (const r of served.get(id) || []) {
        const rec = m.get(r.gid);
        const apiV = rec ? num(rec[col]) : null;
        const v = classify({ served: { value: r.value, suppressed: r.s > 0, reason: r.why }, api: { value: apiV, kind } });
        emit('saipe', id, level, r.gid, r.race, year, r.value, { value: apiV }, v, r.src);
      }
    }
    console.log('saipe done', level);
  }
}
if (FAMS.includes('cbp') || FAMS.includes('nonemp')) {
  const DEFS = {
    cbp: { ds: 'cbp', vars: 'NAME,ESTAB,EMP,PAYANN', naics: (y) => (y >= 2017 ? ['NAICS2017', 'NAICS2022'] : ['NAICS2012']), cols: { cbp_establishments: ['ESTAB', 1], cbp_employment: ['EMP', 1], cbp_annual_payroll: ['PAYANN', 1000] } },
    nonemp: { ds: 'nonemp', vars: 'NAME,NESTAB,NRCPTOT', naics: (y) => (y <= 2016 ? ['NAICS2012'] : y <= 2021 ? ['NAICS2017'] : ['NAICS2022', 'NAICS2017']), cols: { nonemployer_establishments: ['NESTAB', 1], nonemployer_receipts: ['NRCPTOT', 1000] } },
  };
  for (const fam of ['cbp', 'nonemp'].filter((f) => FAMS.includes(f))) {
    const D = DEFS[fam];
    for (const level of ['state', 'county'].filter((l) => LVLS.includes(l))) {
      for (const year of extractedYears(level, TAG).filter((y) => /^\d{4}$/.test(y))) {
        const served = await loadExtract(level, year, TAG);
        if (!Object.keys(D.cols).some((id) => (served.get(id) || []).length)) continue;
        let raw = null;
        for (const nv of D.naics(Number(year))) { raw = await censusGet(`${API}/${year}/${D.ds}?get=${D.vars}&${GEOQ[level]}&${nv}=00`); if (raw) break; }
        const m = new Map();
        for (const rec of raw ? table(raw) : []) m.set(level === 'state' ? '31' : '31' + rec.county, rec);
        for (const [id, [col, mult]] of Object.entries(D.cols)) for (const r of served.get(id) || []) {
          const rec = m.get(r.gid); const x = rec ? num(rec[col]) : null; const apiV = x === null ? null : x * mult;
          const v = classify({ served: { value: r.value, suppressed: r.s > 0, reason: r.why }, api: { value: apiV, kind: 'count' } });
          emit(fam, id, level, r.gid, r.race, year, r.value, { value: apiV }, v, r.src);
        }
      }
      console.log(fam, 'done', level);
    }
  }
}

if (FAMS.includes('abs')) {
  const MAP = { all: ['00', '001'], white: ['30', '001'], black: ['40', '001'], aian: ['50', '001'], asian: ['60', '001'], nhpi: ['70', '001'], hispanic: ['00', '020'] };
  const flagged = (r, v) => r[v + '_F'] !== null && r[v + '_F'] !== undefined && String(r[v + '_F']).trim() !== '';
  const V = (r, v) => (!r || flagged(r, v) ? null : num(r[v]));
  const K = (x) => (x === null ? null : x * 1000);
  const truth = new Map();   // `${level}|${gid}|${race}|${YEAR}|${id}` -> value
  for (const level of ['state', 'county'].filter((l) => LVLS.includes(l))) {
    for (let vint = 2018; vint <= 2024; vint++) {
      if (level === 'county' && vint < 2022) continue;
      const naics = vint < 2022 ? 'NAICS2017' : 'NAICS2022';
      for (const ds of ['abscs', 'absnesd']) {
        const vars = ds === 'abscs' ? 'FIRMPDEMP,FIRMPDEMP_F,EMP,EMP_F,PAYANN,PAYANN_F,RCPPDEMP,RCPPDEMP_F' : 'FIRMNOPD,FIRMNOPD_F,RCPNOPD,RCPNOPD_F';
        const raw = await censusGet(`${API}/${vint}/${ds}?get=NAME,YEAR,RACE_GROUP,ETH_GROUP,SEX,VET_GROUP,${vars},${naics}&${GEOQ[level]}&${naics}=00`);
        const rows = (raw ? table(raw) : []).filter((r) => r.SEX === '001' && r.VET_GROUP === '001');
        const by = new Map();
        for (const r of rows) by.set(`${level === 'state' ? '31' : '31' + r.county}|${r.RACE_GROUP}|${r.ETH_GROUP}`, r);
        for (const gid of new Set([...by.keys()].map((k) => k.split('|')[0]))) {
          const tot = by.get(`${gid}|00|001`);
          for (const [race, [rg, eg]] of Object.entries(MAP)) {
            const r = by.get(`${gid}|${rg}|${eg}`); if (!r) continue;
            const yr = Number(r.YEAR); const put = (id, val) => truth.set(`${level}|${gid}|${race}|${yr}|${id}`, val);
            if (ds === 'abscs') {
              const n = V(r, 'FIRMPDEMP'); const t = V(tot, 'FIRMPDEMP');
              put('abs_employer_firms', n); put('abs_employer_firm_employment', V(r, 'EMP')); put('abs_employer_firm_payroll', K(V(r, 'PAYANN'))); put('abs_employer_firm_receipts', vint < 2022 ? null : K(V(r, 'RCPPDEMP')));
              put('abs_employer_firm_share', n === null || !t ? null : Math.round((100 * n) / t * 100) / 100);
            } else {
              const n = V(r, 'FIRMNOPD'); const t = V(tot, 'FIRMNOPD');
              put('abs_nonemployer_firms', n); put('abs_nonemployer_receipts', K(V(r, 'RCPNOPD')));
              put('abs_nonemployer_firm_share', n === null || !t ? null : Math.round((100 * n) / t * 100) / 100);
            }
          }
        }
      }
    }
    for (const year of extractedYears(level, TAG).filter((y) => /^\d{4}$/.test(y))) {
      const served = await loadExtract(level, year, TAG);
      for (const id of IDS.abs) for (const r of served.get(id) || []) {
        const k = `${level}|${r.gid}|${r.race}|${year}|${id}`;
        const apiV = truth.has(k) ? truth.get(k) : null;
        const kind = /share/.test(id) ? 'rate' : 'count';
        const alts = Object.keys(MAP).filter((x) => x !== r.race).map((x) => ({ label: `race:${x}`, value: truth.get(`${level}|${r.gid}|${x}|${year}|${id}`) ?? null }));
        const v = classify({ served: { value: r.value, suppressed: r.s > 0, reason: r.why }, api: { value: apiV, kind, tolAbs: kind === 'rate' ? 0.0051 : 0.5 }, alts });
        emit('abs', id, level, r.gid, r.race, year, r.value, { value: apiV }, v, r.src);
      }
    }
    console.log('abs done', level);
  }
}

if (FAMS.includes('s0201')) {
  // variable ids are resolved BY LABEL per vintage (numbering moves between years); race = the profile's POPGROUP label
  const LAB = {
    acs1spp_s0201_bachelors_or_higher_rate: [/EDUCATIONAL ATTAINMENT > (Population 25 years and over > )?Bachelor's degree or higher$/, 'rate'],
    acs1spp_s0201_graduate_degree_rate: [/EDUCATIONAL ATTAINMENT > (Population 25 years and over > )?Graduate or professional degree$/, 'rate'],
    acs1spp_s0201_hs_or_higher_rate: [/EDUCATIONAL ATTAINMENT > (Population 25 years and over > )?High school graduate or higher$/, 'rate'],
    acs1spp_s0201_less_than_hs_rate: [/EDUCATIONAL ATTAINMENT > (Population 25 years and over > )?Less than high school diploma$/, 'rate'],
    acs1spp_s0201_homeownership_rate: [/HOUSING TENURE > Occupied housing units > Owner-occupied housing units$/, 'rate'],
    acs1spp_s0201_median_gross_rent: [/GROSS RENT > Occupied units paying rent > Median gross rent \(dollars\)$/, 'median'],
    acs1spp_s0201_median_home_value: [/OWNER CHARACTERISTICS > (Owner-occupied housing units > )?Median value \(dollars\)$/, 'median'],
    acs1spp_s0201_owner_cost_burdened_rate: [/SELECTED MONTHLY OWNER COSTS AS A PERCENTAGE OF HOUSEHOLD INCOME IN THE PAST 12 MONTHS > Housing units with a mortgage[^>]*> 30(\.0)? percent or more$/, 'rate'],
    acs1spp_s0201_rent_burdened_rate: [/GROSS RENT AS A PERCENTAGE OF HOUSEHOLD INCOME IN THE PAST 12 MONTHS > Occupied units paying rent[^>]*> 30(\.0)? percent or more$/, 'rate'],
  };
  const RACE_TITLES = { 'Total population': 'all', 'White alone, not Hispanic or Latino': 'white', 'White alone': 'white_alone', 'Black or African American alone': 'black', 'Hispanic or Latino': 'hispanic', 'Two or more races': 'multiracial', 'Some other race alone': 'other', 'Asian alone': 'asian', 'American Indian and Alaska Native alone': 'aian', 'Native Hawaiian and Other Pacific Islander alone': 'nhpi' };
  const RACE_OF = (l) => {   // exact group titles only (the profile also has 'alone or in combination' and 'not Hispanic' variants of every race); older vintages append '(200-299)' or call Hispanic 'origin'
    const t0 = String(l).trim().replace(/ \(\d+-\d+\)$/, '').replace(/ \(of any race\)$/, '').replace(/^Hispanic or Latino origin$/, 'Hispanic or Latino');
    const k = Object.keys(RACE_TITLES).find((x) => x.toLowerCase() === t0.toLowerCase());
    return k ? RACE_TITLES[k] : null;
  };
  for (const level of ['state', 'county'].filter((l) => LVLS.includes(l))) {
    for (const year of extractedYears(level, TAG).filter((y) => /^\d{4}$/.test(y))) {
      const served = await loadExtract(level, year, TAG);
      if (!IDS.s0201.some((id) => (served.get(id) || []).length)) continue;
      const meta = await censusGet(`${API}/${year}/acs/acs1/spp/groups/S0201.json`);
      if (!meta) { bump(counts.notPublished, `S0201|${level}|${year}`); continue; }
      const vid = {};
      for (const [id, [rx]] of Object.entries(LAB)) { const hit = Object.entries(meta.variables).find(([k, v]) => /E$/.test(k) && !/EA$/.test(k) && rx.test(String(v.label).replace(/!!/g, ' > ').replace(/^Estimate > /, ''))); if (hit) vid[id] = hit[0]; }
      const vs = [...new Set(Object.values(vid))];
      if (!vs.length) { bump(counts.specUnresolved, `S0201|${year}`); continue; }
      let LBL = 'POPGROUP_LABEL';
      let raw = await censusGet(`${API}/${year}/acs/acs1/spp?get=NAME,POPGROUP,POPGROUP_LABEL,${vs.join(',')}&${GEOQ[level]}&POPGROUP=*`);
      if (!raw) { LBL = 'POPGROUP_TTL'; raw = await censusGet(`${API}/${year}/acs/acs1/spp?get=NAME,POPGROUP,POPGROUP_TTL,${vs.join(',')}&${GEOQ[level]}&POPGROUP=*`); }   // 2014-2017 name the label variable POPGROUP_TTL
      const m = new Map();
      for (const rec of raw ? table(raw) : []) { const race = RACE_OF(rec[LBL]); if (race) for (const [id, v] of Object.entries(vid)) m.set(`${level === 'state' ? '31' : '31' + rec.county}|${race}|${id}`, num(rec[v])); }
      for (const id of IDS.s0201) for (const r of served.get(id) || []) {
        if (!vid[id]) { bump(counts.specUnresolved, `${id}|${year}`); continue; }
        const apiV = m.get(`${r.gid}|${r.race}|${id}`) ?? null;
        const alts = [{ label: 'white_alone_incl_hispanic', value: m.get(`${r.gid}|white_alone|${id}`) ?? null }, ...['all', 'black', 'hispanic', 'asian', 'aian', 'multiracial'].filter((x) => x !== r.race).map((x) => ({ label: `race:${x}`, value: m.get(`${r.gid}|${x}|${id}`) ?? null }))];
        const v = classify({ served: { value: r.value, suppressed: r.s > 0, reason: r.why }, api: { value: apiV, kind: LAB[id][1], tolAbs: LAB[id][1] === 'rate' ? 0.0551 : 0.5 }, alts });
        emit('s0201', id, level, r.gid, r.race, year, r.value, { value: apiV }, v, r.src);
      }
    }
    console.log('s0201 done', level);
  }
}

if (FAMS.includes('dhc')) {
  // 2020 Decennial DHC H4 tenure: line 1 households, 2 owned with a mortgage, 3 owned free and clear, 4 renter. Race iteration of the HOUSEHOLDER: A white alone, B black, C aian, D asian, E nhpi,
  // F other, G two or more, H Hispanic, I white alone not Hispanic; J-O the same races not Hispanic (shown as diagnostics).
  const LET = { all: '', white: 'I', black: 'J', aian: 'K', asian: 'L', nhpi: 'M', other: 'N', multiracial: 'O', hispanic: 'H' };   // basis recovered from the data: the served race rows are the NON-HISPANIC race-alone householders
  const ALT = { white_alone: 'A', black_any: 'B', aian_any: 'C', asian_any: 'D', nhpi_any: 'E', other_any: 'F', multiracial_any: 'G' };
  const cache = new Map();
  for (const level of ['state', 'county', 'place', 'tract'].filter((l) => LVLS.includes(l))) {
    const served = await loadExtract(level, '2020', TAG);
    if (!IDS.dhc.some((id) => (served.get(id) || []).length)) continue;
    const pull = async (letter) => {
      const k = `${level}|${letter}`; if (cache.has(k)) return cache.get(k);
      const raw = await censusGet(`${API}/2020/dec/dhc?get=NAME,H4${letter}_001N,H4${letter}_002N,H4${letter}_003N&${GEOQ[level]}`);
      const mm = new Map(); mm.names = new Map();
      for (const rec of raw ? table(raw) : []) { const gid = gidOf(level, rec); mm.set(gid, [num(rec[`H4${letter}_001N`]), num(rec[`H4${letter}_002N`]), num(rec[`H4${letter}_003N`])]); if (level === 'place') { const kk = shortPlace(rec.NAME); (mm.names.get(kk) ?? mm.names.set(kk, []).get(kk)).push(gid); } }
      cache.set(k, mm); return mm;
    };
    for (const id of IDS.dhc) for (const r of served.get(id) || []) {
      const T = await pull(LET[r.race] ?? 'X');
      const aid = apiId(level, r.gid, T, T.names);
      const t = aid ? T.get(aid) : null;
      const apiV = !t || t[0] === null ? null : id === 'dec_dhc2020_households' ? t[0] : t[0] > 0 && t[1] !== null && t[2] !== null ? (100 * (t[1] + t[2])) / t[0] : null;
      const alts = [];
      for (const [lab, L] of Object.entries(ALT)) { const A = await pull(L); const a = aid ? A.get(aid) : null; if (a && a[0] !== null) alts.push({ label: `race:${lab}`, value: id === 'dec_dhc2020_households' ? a[0] : a[0] > 0 ? (100 * (a[1] + a[2])) / a[0] : null }); }
      const v = classify({ served: { value: r.value, suppressed: r.s > 0, reason: r.why }, api: { value: apiV, kind: id === 'dec_dhc2020_households' ? 'count' : 'rate' }, alts });
      emit('dhc', id, level, r.gid, r.race, '2020', r.value, { value: apiV }, v, r.src);
    }
    console.log('dhc done', level);
  }
}

fs.writeFileSync(countsFile, JSON.stringify(counts));
perfEnd(OUT, 'other:' + FAMS.join('+'), { levels: LVLS.join(',') });
