'use strict';
/**
 * FBI CDE county-level pooled files other than all-offense arrests: arrests by offense, hate-crime incidents/offenders,
 * SHR homicide victims/offenders. Per-agency pulls re-derived for a seeded county sample; PEP county denominators re-pulled.
 */
const B = 'https://cde.ucr.cjis.gov/LATEST';
const CAT = { White: 'white', 'Black or African American': 'black', 'American Indian or Alaska Native': 'aian', Asian: 'asian', 'Native Hawaiian or Other Pacific Islander': 'nhpi', Multiple: 'multiracial', Unknown: 'unknown' };
const BIAS = { 'Anti-White': 'white', 'Anti-Black or African American': 'black', 'Anti-American Indian or Alaska Native': 'aian', 'Anti-Asian': 'asian', 'Anti-Native Hawaiian or Other Pacific Islander': 'nhpi', 'Anti-Hispanic or Latino': 'hispanic', 'Anti-Multiple Races, Group': 'multiracial' };
const WIN = { '2016-2020': [2016, 2020], '2021-2025': [2021, 2025] };
const POP5 = ['white', 'black', 'aian', 'asian', 'nhpi'];
const OFF = { // county-file groups (07e GROUPS)
  homicide: [11, 12], robbery: [30], aggravated_assault: [50], simple_assault: [55], burglary: [60], larceny_theft: [70], motor_vehicle_theft: [90],
  vandalism: [220], weapons: [230], drug_possession_marijuana: [158], drug_all: [150, 152, 153, 154, 155, 157, 158, 159, 160], dui: [260], disorderly_conduct: [290],
};

async function run({ ledger, http, served, log }) {
  const SRC = 'FBI CDE per-agency pulls aggregated to county (re-pulled)';
  const key = ['key', 'CENSUS_API_KEY'];
  const sample = process.env.APIDATA_COUNTIES ? process.env.APIDATA_COUNTIES.split(',') : served.countySample(8, 99).slice(0, 8).concat(['31173', '31107']); // 6 largest + 2 seeded (override: APIDATA_COUNTIES=31173,31107)
  log('sample', sample.join(','));
  const names = await http.get('https://api.census.gov/data/2023/acs/acs5', { params: { get: 'NAME', for: 'county:*', in: 'state:31' }, secretParam: key });
  const norm = (s) => String(s).toUpperCase().replace(/ COUNTY, NEBRASKA/, '').replace(/, NEBRASKA/, '').replace(/[^A-Z]/g, '');
  const name2fips = {}; for (const r of names.slice(1)) name2fips[norm(r[0])] = '31' + r[2];
  const agList = Object.values(await http.get(`${B}/agency/byStateAbbr/NE`, {})).flat();
  const byCounty = {};
  for (const a of agList) { const cn = a.counties.split(',').map((s) => s.trim()); if (cn.length !== 1) continue; const f = name2fips[norm(cn[0])]; if (f && sample.includes(f)) (byCounty[f] ||= []).push(a); }

  // tribal police agencies list county 'NOT SPECIFIED'; the Census geocoder places them in their reservation county (stat-apidata fbi_county.cjs)
  const TRIBAL = { 'Omaha Tribal': '31173', 'Winnebago Tribal': '31173', 'Santee Tribal': '31107' };
  for (const a of agList) { const f = TRIBAL[a.agency_name]; if (f && sample.includes(f)) (byCounty[f] ||= []).push(a); }

  const pop = {};
  const R19 = { 0: 'total', 1: 'white', 2: 'black', 3: 'aian', 4: 'asian', 5: 'nhpi' };
  const a19 = await http.get('https://api.census.gov/data/2019/pep/charagegroups', { params: { get: 'POP,RACE,DATE_CODE', HISP: '0', AGEGROUP: '0', for: 'county:*', in: 'state:31' }, secretParam: key });
  for (const r of a19.slice(1)) { const dc = +r[2]; if (dc >= 3 && dc <= 12 && R19[+r[1]] !== undefined) ((pop['31' + r[r.length - 1]] ||= {})[2007 + dc] ||= {})[R19[+r[1]]] = +r[0]; }
  const PG = { '001': 'total', '002': 'white', '004': 'black', '006': 'aian', '012': 'asian', '050': 'nhpi' };
  for (let y = 2020; y <= 2025; y++) {
    const a = await http.get('https://api.census.gov/data/2025/pep/charv', { params: { get: 'POP,POPGROUP,MONTH', YEAR: String(y), AGE: '0000', SEX: '0', HISP: '0', for: 'county:*', in: 'state:31' }, secretParam: key }).catch(() => null);
    if (a) for (const r of a.slice(1)) { if (r[2] !== '7' || !PG[r[1]]) continue; ((pop['31' + r[r.length - 1]] ||= {})[y] ||= {})[PG[r[1]]] = +r[0]; }
  }
  const py = (f, y0, y1, slug) => { let s = 0; for (let y = y0; y <= y1; y++) s += pop[f]?.[y]?.[slug] ?? 0; return s; };
  const rowsOf = (f) => { const m = new Map(); for (const r of served.loadServed('county', f)?.rows || []) m.set(`${r.indicator_id}|${r.race}|${r.extra?.period || r.year}`, r); return m; };
  const add = (c, k, n) => { c[k] = (c[k] || 0) + (n || 0); };
  const rec = (fam, id, f, race, w, y1, row, srcVal, unit, step) => {
    if (row && (row.suppressed || row.value === null)) return;
    ledger.record({ family: fam, indicator_id: id, source: SRC, geo_level: 'county', geo_id: f, race, year: y1, served: row ? row.value : null, source_value: srcVal, unit, pipeline_step: step });
  };
  let failed = 0;
  const get = async (u, params) => {
    for (let a = 0; a < 5; a++) {
      try { return await http.get(u, { params, timeout: 180000 }); } catch (e) { if (/HTTP 40[0-4]/.test(e.message)) break; await http.sleep(4000 * (a + 1)); }
    }
    failed++; return null;
  };

  for (const f of sample) {
    const rows = rowsOf(f);
    for (const [w, [y0, y1]] of Object.entries(WIN)) {
      const q = { type: 'totals', from: `01-${y0}`, to: `12-${y1}` }; const failedBefore = failed;
      const hateInc = {}, hateOff = {}, shrV = {}, shrO = {}, hateIncAll = 0;
      const offAgg = {};
      for (const a of byCounty[f] || []) {
        const h = await get(`${B}/hate-crime/agency/${a.ori}`, q);
        if (h) { for (const [b, n] of Object.entries((h.incident_section || {}).bias || {})) if (BIAS[b]) add(hateInc, BIAS[b], n); for (const [c, n] of Object.entries((h.bias_section || {}).offender_race || {})) if (CAT[c]) add(hateOff, CAT[c], n); }
        const s = await get(`${B}/shr/agency/${a.ori}`, q);
        if (s) {
          for (const [side, tgt] of [['victim', shrV], ['offender', shrO]]) {
            for (const [c, n] of Object.entries((s[side] || {}).race || {})) if (CAT[c]) add(tgt, CAT[c], n);
            add(tgt, 'hispanic', ((s[side] || {}).ethnicity || {})['Hispanic or Latino']);
          }
        }
        const tot = await get(`${B}/arrest/agency/${a.ori}/all`, q);
        if (!tot || Object.values(tot['Arrestee Race'] || {}).reduce((x, z) => x + (z || 0), 0) === 0) continue; // pipeline pulls offense data only for agencies with arrests
        for (const [g, ids] of Object.entries(OFF)) {
          for (const i of ids) {
            const d = await get(`${B}/arrest/agency/${a.ori}/${i}`, q); if (!d) continue;
            const e = (offAgg[g] ||= {});
            for (const [c, n] of Object.entries(d['Arrestee Race'] || {})) { if (CAT[c] && c !== 'Multiple') add(e, CAT[c], n); }
          }
        }
      }
      if (failed > failedBefore) { log(`county ${f} ${w}: ${failed - failedBefore} agency pulls failed after retries; skipped (not compared)`); continue; }
      const tot = (o, skip = []) => Object.entries(o).filter(([k]) => k !== 'hispanic' && !skip.includes(k)).reduce((s, [, v]) => s + v, 0);
      // hate incidents (by targeted group) + rate
      for (const slug of ['white', 'black', 'aian', 'asian', 'nhpi', 'hispanic', 'multiracial']) {
        rec('fbi_county_hate', 'nea_cj_fbi_hate_crime_incidents_count_pooled5yr', f, slug, w, y1, rows.get(`nea_cj_fbi_hate_crime_incidents_count_pooled5yr|${slug}|${w}`), hateInc[slug] || 0, 'count', '07f_build_fbi_shr_hate_county.py');
        if (POP5.includes(slug) && py(f, y0, y1, slug)) rec('fbi_county_hate_rate', 'nea_cj_fbi_hate_crime_incidents_rate_per100k_pooled5yr', f, slug, w, y1, rows.get(`nea_cj_fbi_hate_crime_incidents_rate_per100k_pooled5yr|${slug}|${w}`), Math.round(((hateInc[slug] || 0) / py(f, y0, y1, slug)) * 1e5 * 100) / 100, 'per_100k', '07f rate');
      }
      for (const slug of ['white', 'black', 'aian', 'asian', 'nhpi', 'multiracial', 'unknown']) rec('fbi_county_hate_off', 'nea_cj_fbi_hate_crime_offenders_count_pooled5yr', f, slug, w, y1, rows.get(`nea_cj_fbi_hate_crime_offenders_count_pooled5yr|${slug}|${w}`), hateOff[slug] || 0, 'count', '07f');
      for (const [sd, tgt, id] of [['v', shrV, 'nea_cj_fbi_shr_homicide_victims_count_pooled5yr'], ['o', shrO, 'nea_cj_fbi_shr_homicide_offenders_count_pooled5yr']]) {
        rec('fbi_county_shr', id, f, 'all', w, y1, rows.get(`${id}|all|${w}`), tot(tgt), 'count', '07f');
        for (const slug of ['white', 'black', 'aian', 'asian', 'nhpi', 'multiracial', 'unknown', 'hispanic']) rec('fbi_county_shr', id, f, slug, w, y1, rows.get(`${id}|${slug}|${w}`), tgt[slug] || 0, 'count', '07f');
      }
      for (const slug of ['white', 'black', 'aian', 'asian', 'nhpi']) if (py(f, y0, y1, slug)) rec('fbi_county_shr_rate', 'nea_cj_fbi_shr_homicide_victims_rate_per100k_pooled5yr', f, slug, w, y1, rows.get(`nea_cj_fbi_shr_homicide_victims_rate_per100k_pooled5yr|${slug}|${w}`), Math.round(((shrV[slug] || 0) / py(f, y0, y1, slug)) * 1e5 * 100) / 100, 'per_100k', '07f rate');
      // offense groups
      for (const [g, e] of Object.entries(offAgg)) {
        const idc = `nea_cj_fbi_arrests_${g}_count_pooled5yr`, idr = `nea_cj_fbi_arrests_${g}_rate_per100k_pooled5yr`;
        rec('fbi_county_offense', idc, f, 'all', w, y1, rows.get(`${idc}|all|${w}`), tot(e), 'count', '07e_build_fbi_offense_county.py');
        for (const slug of ['white', 'black', 'aian', 'asian', 'nhpi', 'unknown']) {
          rec('fbi_county_offense', idc, f, slug, w, y1, rows.get(`${idc}|${slug}|${w}`), e[slug] || 0, 'count', '07e');
          if (POP5.includes(slug) && py(f, y0, y1, slug)) rec('fbi_county_offense_rate', idr, f, slug, w, y1, rows.get(`${idr}|${slug}|${w}`), Math.round(((e[slug] || 0) / py(f, y0, y1, slug)) * 1e5 * 10) / 10, 'per_100k', '07e rate');
        }
      }
      log(`county ${f} ${w} done`);
    }
  }
}
module.exports = { run };
