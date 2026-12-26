'use strict';
/**
 * FBI CDE county-level pooled 5-year arrests (agency aggregation), re-derived from fresh /arrest/agency/{ORI}/all pulls
 * for a seeded stratified county sample. Also verifies the agency -> county mapping independently with the Census geocoder
 * (coordinates -> county) and the rate denominators from Census PEP.
 */
const B = 'https://cde.ucr.cjis.gov/LATEST';
const CAT = { White: 'white', 'Black or African American': 'black', 'American Indian or Alaska Native': 'aian', Asian: 'asian', 'Native Hawaiian or Other Pacific Islander': 'nhpi', Unknown: 'unknown' };
const WIN = { '2016-2020': [2016, 2020], '2021-2025': [2021, 2025] };
const POP5 = ['white', 'black', 'aian', 'asian', 'nhpi'];

async function run({ ledger, http, served, log }) {
  const SRC = 'FBI CDE /arrest/agency/{ORI} aggregated to county (re-pulled)';
  const key = ['key', 'CENSUS_API_KEY'];
  const sample = served.countySample(14);
  log('county sample', sample.join(','));

  // county names from Census (independent of the pipeline)
  const names = await http.get('https://api.census.gov/data/2023/acs/acs5', { params: { get: 'NAME', for: 'county:*', in: 'state:31' }, secretParam: key });
  const norm = (s) => String(s).toUpperCase().replace(/ COUNTY, NEBRASKA/, '').replace(/, NEBRASKA/, '').replace(/[^A-Z]/g, '');
  const name2fips = {}; for (const r of names.slice(1)) name2fips[norm(r[0])] = '31' + r[2];

  const agList = Object.values(await http.get(`${B}/agency/byStateAbbr/NE`, {})).flat();
  // ---- independent agency -> county mapping through the Census geocoder (coordinates)
  const geoMismatch = []; const geoCounty = {};
  let geoChecked = 0;
  for (const a of agList) {
    const names1 = a.counties.split(',').map((s) => s.trim());
    const mapped = names1.length === 1 ? name2fips[norm(names1[0])] : null;
    if (!a.latitude || !a.longitude) continue;
    try {
      const g = await http.get('https://geocoding.geo.census.gov/geocoder/geographies/coordinates', { params: { x: a.longitude, y: a.latitude, benchmark: 'Public_AR_Current', vintage: 'Current_Current', format: 'json' } });
      const c = g.result?.geographies?.Counties?.[0];
      if (!c) continue;
      geoChecked++;
      const gf = c.STATE + c.COUNTY; geoCounty[a.ori] = gf;
      if (mapped && gf !== mapped) geoMismatch.push({ ori: a.ori, name: a.agency_name, type: a.agency_type_name, pipeline: mapped, geocoder: gf, listed: a.counties });
      if (!mapped && names1.length > 1) { /* multi-county agency excluded by the pipeline */ }
      if (!mapped || a.agency_type_name === 'State Police') { if (!mapped) log('excluded agency (multi-county/unspecified county):', a.agency_name, a.counties); continue; } // state-patrol coordinates are troop offices, not jurisdictions
      ledger.record({ family: 'fbi_agency_county_mapping', indicator_id: 'agency_to_county', source: 'FBI agency list vs Census geocoder (coordinates)', geo_level: 'county', geo_id: mapped || names1.join('+'), race: 'all', year: 0,
        served: mapped ? Number(mapped) : null, source_value: Number(gf), unit: 'count', pipeline_step: 'scripts/data-pull/justice/03_fbi_cde_agency.py (county from agency.counties text)', proposed_fix: `${a.agency_name} (${a.ori}) listed county ${a.counties}; coordinates fall in ${gf}` });
    } catch (e) { /* geocoder miss */ }
  }
  log(`agency->county: checked ${geoChecked}, disagreements ${geoMismatch.length}`, JSON.stringify(geoMismatch.slice(0, 8)));

  // ---- PEP county denominators
  const pop = {};
  const R19 = { 0: 'total', 1: 'white', 2: 'black', 3: 'aian', 4: 'asian', 5: 'nhpi' };
  const a19 = await http.get('https://api.census.gov/data/2019/pep/charagegroups', { params: { get: 'POP,RACE,DATE_CODE', HISP: '0', AGEGROUP: '0', for: 'county:*', in: 'state:31' }, secretParam: key });
  for (const r of a19.slice(1)) { const dc = +r[2]; if (dc >= 3 && dc <= 12 && R19[+r[1]] !== undefined) ((pop['31' + r[r.length - 1]] ||= {})[2007 + dc] ||= {})[R19[+r[1]]] = +r[0]; }
  const PG = { '001': 'total', '002': 'white', '004': 'black', '006': 'aian', '012': 'asian', '050': 'nhpi' };
  for (let y = 2020; y <= 2025; y++) {
    try {
      const a = await http.get('https://api.census.gov/data/2025/pep/charv', { params: { get: 'POP,POPGROUP,MONTH', YEAR: String(y), AGE: '0000', SEX: '0', HISP: '0', for: 'county:*', in: 'state:31' }, secretParam: key });
      for (const r of a.slice(1)) { if (r[2] !== '7' || !PG[r[1]]) continue; ((pop['31' + r[r.length - 1]] ||= {})[y] ||= {})[PG[r[1]]] = +r[0]; }
    } catch (e) { log('pep', y, e.message.slice(0, 60)); }
  }


  const cntRows = (id) => { const m = new Map(); for (const r of served.loadServed('county', id)?.rows || []) m.set(`${r.indicator_id}|${r.race}|${r.extra?.period || r.year}`, r); return m; };
  // ---- agencies excluded by the pipeline (county 'NOT SPECIFIED' tribal police etc.): quantify what the county rows omit
  const tribal = agList.filter((a) => /TRIBAL/i.test(a.agency_type_name) && !name2fips[norm(a.counties.split(',')[0])] && geoCounty[a.ori]);
  for (const [w, [y0, y1]] of Object.entries(WIN)) {
    const extra = {};
    for (const a of tribal) {
      const d = await http.get(`${B}/arrest/agency/${a.ori}/all`, { params: { type: 'totals', from: `01-${y0}`, to: `12-${y1}` }, timeout: 180000 }).catch(() => null);
      if (!d) continue;
      const f = geoCounty[a.ori]; const e = (extra[f] ||= { all: 0, aian: 0 });
      for (const [cat, n] of Object.entries(d['Arrestee Race'] || {})) { e.all += n || 0; if (CAT[cat] === 'aian') e.aian += n || 0; }
      log(`excluded tribal agency ${a.agency_name} -> ${f} ${w}: arrests ${Object.values(d['Arrestee Race'] || {}).reduce((x, z) => x + (z || 0), 0)}`);
    }
    for (const [f, e] of Object.entries(extra)) {
      const rows = cntRows(f);
      // base = arrests from agencies the pipeline did map to this county
      const base = {}; 
      for (const a of agList) {
        const cn = a.counties.split(',').map((x) => x.trim()); if (cn.length !== 1 || name2fips[norm(cn[0])] !== f) continue;
        const d = await http.get(`${B}/arrest/agency/${a.ori}/all`, { params: { type: 'totals', from: `01-${y0}`, to: `12-${y1}` }, timeout: 180000 }).catch(() => null);
        if (!d) continue;
        for (const [cat, n] of Object.entries(d['Arrestee Race'] || {})) { base.all = (base.all || 0) + (n || 0); if (CAT[cat] === 'aian') base.aian = (base.aian || 0) + (n || 0); }
      }
      for (const race of ['all', 'aian']) {
        const row = rows.get(`nea_cj_fbi_arrests_count_pooled5yr|${race}|${w}`);
        if (row && row.suppressed) continue;
        ledger.record({ family: 'fbi_county_excluded_agencies', indicator_id: 'nea_cj_fbi_arrests_count_pooled5yr', source: SRC + ' (incl. tribal agencies the pipeline excluded)', geo_level: 'county', geo_id: f, race, year: y1,
          served: row ? row.value : null, source_value: (base[race] || 0) + e[race], unit: 'count', rootCause: 'geography_mapping_error_agency_excluded',
          pipeline_step: 'scripts/data-pull/justice/03_fbi_cde_agency.py (county from agency.counties text; tribal police list county NOT SPECIFIED)',
          proposed_fix: 'map tribal police agencies (Omaha/Winnebago -> Thurston 31173, Santee -> Knox 31107) to their reservation county or flag the county rows as excluding tribal police arrests' });
      }
    }
  }

  // ---- agency pulls for sample counties
  const byCounty = {};
  for (const a of agList) {
    const cn = a.counties.split(',').map((s) => s.trim());
    if (cn.length !== 1) continue;
    const f = name2fips[norm(cn[0])]; if (f && sample.includes(f)) (byCounty[f] ||= []).push(a);
  }
  for (const fips of sample) {
    const rows = cntRows(fips);
    for (const [w, [y0, y1]] of Object.entries(WIN)) {
      const agg = {}; let nAgencies = 0;
      for (const a of byCounty[fips] || []) {
        const d = await http.get(`${B}/arrest/agency/${a.ori}/all`, { params: { type: 'totals', from: `01-${y0}`, to: `12-${y1}` }, timeout: 180000 }).catch(() => null);
        if (!d) { log('agency fail', a.ori, w); continue; }
        nAgencies++;
        for (const [cat, n] of Object.entries(d['Arrestee Race'] || {})) {
          const slug = CAT[cat]; if (slug) agg[slug] = (agg[slug] || 0) + (n || 0); else if (n) agg.other_combined = (agg.other_combined || 0) + n;
        }
      }
      const all = Object.values(agg).reduce((s, v) => s + v, 0);
      const py = (slug) => { let s = 0; for (let y = y0; y <= y1; y++) s += (pop[fips]?.[y]?.[slug] ?? 0); return s; };
      const mk = (id, race, srcVal, unit, extra = {}) => {
        const row = rows.get(`${id}|${race}|${w}`);
        if (row && row.suppressed && row.why) return;
        ledger.record({ family: 'fbi_county_pooled', indicator_id: id, source: SRC, geo_level: 'county', geo_id: fips, race, year: y1, served: row ? row.value : null, source_value: srcVal, unit,
          pipeline_step: 'scripts/data-pull/justice/03_fbi_cde_agency.py + 07_build_justice_files.py (county aggregation)', candidates: extra.candidates, proposed_fix: extra.fix || '' });
      };
      mk('nea_cj_fbi_arrests_count_pooled5yr', 'all', all, 'count');
      for (const slug of ['white', 'black', 'aian', 'asian', 'nhpi', 'unknown']) {
        const slugOut = slug;
        mk('nea_cj_fbi_arrests_count_pooled5yr', slugOut, agg[slug] || 0, 'count');
        if (POP5.includes(slug)) {
          const p = py(slug);
          if (p) mk('nea_cj_fbi_arrest_rate_per100k_pooled5yr', slug, Math.round(((agg[slug] || 0) / p) * 1e5 * 10) / 10, 'per_100k', { candidates: {}, fix: 'denominator = sum of July-1 PEP race-alone populations over the window' });
        }
      }
      const pt = py('total');
      if (pt) mk('nea_cj_fbi_arrest_rate_per100k_pooled5yr', 'all', Math.round((all / pt) * 1e5 * 10) / 10, 'per_100k');
      log(`county ${fips} ${w}: agencies=${nAgencies} arrests=${all}`);
    }
  }
}
module.exports = { run };
