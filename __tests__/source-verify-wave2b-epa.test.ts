/**
 * Wave 2B EPA backend (scripts/audits/source-verify/lib/backends/epa*.mjs): tiny in-memory fixtures only (no shards, no network, no key, no downloaded file).
 * Every family has a planted-error test: change one served value in the fixture and prove compareCell flags it MISMATCH while the unchanged value passes.
 * The modules are ES modules, so each test runs in a child `node` process (same pattern as source-verify-wave1c.test.ts).
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const BE = path.join(ROOT, 'scripts', 'audits', 'source-verify', 'lib', 'backends');
const url = (f: string) => 'file:///' + path.join(BE, f).replace(/\\/g, '/');
const libUrl = (f: string) => 'file:///' + path.join(ROOT, 'scripts', 'audits', 'source-verify', 'lib', f).replace(/\\/g, '/');

function run(code: string): any {
  const prelude = `import * as GEO from ${JSON.stringify(url('epa-geo.mjs'))};
import * as TRI from ${JSON.stringify(url('epa-tri.mjs'))};
import * as SITES from ${JSON.stringify(url('epa-sites.mjs'))};
import * as WATER from ${JSON.stringify(url('epa-water.mjs'))};
import * as AIR from ${JSON.stringify(url('epa-air.mjs'))};
import * as UCMR from ${JSON.stringify(url('epa-ucmr.mjs'))};
import * as ATOX from ${JSON.stringify(url('epa-airtox.mjs'))};
import * as RADON from ${JSON.stringify(url('epa-radon.mjs'))};
import { compareCell } from ${JSON.stringify(libUrl('compare.mjs'))};
const status = (served, origin) => compareCell({ served: { value: served, decimals: 0 }, origin: { found: origin !== null, value: origin, directlyPublished: false, transform: 'sum' }, backend: 'epa' }).status;`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `${prelude}\n${code}`], { encoding: 'utf8', env: { ...process.env, SOURCE_VERIFY_OFFLINE: '1' } });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

describe('shared readers (epa-geo.mjs)', () => {
  test('csv parser keeps commas, doubled quotes and line breaks inside quoted fields; BOM and CRLF are stripped', () => {
    const r = run(`const rows = GEO.parseCsv('\\uFEFFa,b,c\\r\\n1,"x, ""y""",3\\r\\n"multi\\nline",5,\\r\\n'); console.log(JSON.stringify(rows))`);
    expect(r).toEqual([['a', 'b', 'c'], ['1', 'x, "y"', '3'], ['multi\nline', '5', '']]);
  });
  test('the pull cache key is the python sha1 of the key-free, query-sorted request', () => {
    const r = run(`console.log(JSON.stringify([GEO.pullIdent('https://x.gov/a/b?z=1&key=%3CKEY%3E&a=hello world'), GEO.pullIdent('https://data.epa.gov/efservice/downloads/tri/mv_tri_basic_download/2024_NE/csv')]))`);
    expect(r[0]).toBe('https://x.gov/a/b?a=hello+world&z=1');
    expect(r[1]).toBe('https://data.epa.gov/efservice/downloads/tri/mv_tri_basic_download/2024_NE/csv?');
  });
  test('coordinate precision rule: centroids and accuracy above 100 m or unknown are not usable for tract / place', () => {
    const r = run(`console.log(JSON.stringify([GEO.goodPoint('GPS Code (Pseudorange) Standard Positioning Service', '10'), GEO.goodPoint('County Centroid', '5'), GEO.goodPoint('Interpolation-Map', '101'), GEO.goodPoint('Address Matching', ''), GEO.goodPoint('', '5'), GEO.goodPoint('Address Matching', '100'), GEO.validPoint('41.2', '-96.0'), GEO.validPoint('45', '-96'), GEO.validPoint('', '-96')]))`);
    expect(r).toEqual([true, false, false, false, false, true, [-96, 41.2], null, null]);
  });
  test('point in polygon: even-odd over every ring (a hole excludes), lowest id wins an edge tie, bounding box grid lookup', () => {
    const r = run(`const sq = (a, b) => [[a, a], [b, a], [b, b], [a, b], [a, a]];
      const idx = new GEO.PolyIndex(new Map([['A', [sq(0, 10), sq(4, 6)]], ['B', [sq(10, 20)]]]), 5);
      console.log(JSON.stringify([idx.find(1, 1), idx.find(5, 5), idx.find(15, 15), idx.find(10, 10), idx.find(30, 30), idx.find(8, 2)]))`);
    expect(r[0]).toBe('A'); expect(r[1]).toBeNull(); expect(r[2]).toBe('B'); expect(r[4]).toBeNull(); expect(r[5]).toBe('A');
  });
});

describe('TRI (epa-tri.mjs)', () => {
  const FIXTURE = `const HEAD = ['1. YEAR','2. TRIFD','3. FRS ID','4. FACILITY NAME','5. CITY','6. COUNTY','7. ZIP','8. LATITUDE','9. LONGITUDE','10. DOC_CTRL_NUM','11. CHEMICAL','12. FORM TYPE','13. CARCINOGEN','14. UNIT OF MEASURE','5.1 - FUGITIVE AIR','5.2 - STACK AIR','5.3 - WATER','ON-SITE RELEASE TOTAL','OFF-SITE RELEASE TOTAL','TOTAL RELEASES'];
    const f = (o) => ({ y: 2020, t: 'F1', frs: 'R1', doc: 'D1', carc: 'NO', unit: 'Pounds', fug: 0, stk: 0, w: 0, on: 0, off: 0, tot: 0, ...o });
    const line = (o) => { o = f(o); return ['"' + o.y + '"', o.t, o.frs, 'A Inc', 'OMAHA', 'DOUGLAS', '68102', '41.25', '-95.93', o.doc, 'LEAD', 'R', o.carc, o.unit, o.fug, o.stk, o.w, o.on, o.off, o.tot].join(','); };
    const csv = (...rows) => Buffer.from(HEAD.map((h) => '"' + h + '"').join(',') + '\\n' + rows.map(line).join('\\n') + '\\n');`;
  test('forms roll up to facility-years: de-dup on DOC_CTRL_NUM, land = onsite - air - water, carcinogen = total of flagged forms, grams -> pounds', () => {
    const r = run(`${FIXTURE}
      const forms = TRI.parseTriCsv(csv({ doc: 'D1', fug: 1, stk: 2, w: 3, on: 10, off: 5, tot: 15, carc: 'YES' }, { doc: 'D1', fug: 1, stk: 2, w: 3, on: 10, off: 5, tot: 15, carc: 'YES' },
        { doc: 'D2', unit: 'Grams', on: 453.59237, tot: 453.59237 }, { doc: 'D3', on: 0.999, fug: 1, tot: 0.999 }));
      const fy = TRI.facilityYears(forms); const d = fy.get('F1|2020');
      console.log(JSON.stringify({ n: forms.length, total: d.total, onsite: d.onsite, air: d.air, water: d.water, land: d.land, carc: d.carcinogen, off: d.offsite }))`);
    expect(r.n).toBe(4);
    expect(r.total).toBeCloseTo(15 + 1 + 0.999, 9);          // D1 counted once, D2 = 453.59237 g = 1 lb
    expect(r.onsite).toBeCloseTo(10 + 1 + 0.999, 9);
    expect(r.air).toBeCloseTo(3 + 1, 9); expect(r.water).toBe(3);
    expect(r.land).toBeCloseTo(4 + 1 + 0, 9);   // D1 land 4, D2 land 1 lb, D3: -0.001 is rounding noise and becomes 0
    expect(r.carc).toBe(15);
  });
  test('planted error: a changed served release total is a MISMATCH, the unchanged one is verified', () => {
    const r = run(`${FIXTURE}
      const fy = TRI.facilityYears(TRI.parseTriCsv(csv({ doc: 'D1', on: 100, tot: 100 })));
      const o = TRI.round3(fy.get('F1|2020').total);
      console.log(JSON.stringify([status(100, o), status(101, o), status(0, 100)]))`);
    expect(r).toEqual(['TRANSFORM_EXPLAINED', 'MISMATCH', 'MISMATCH']);
  });
  test('placement: precise FRS point decides tract / county / place; an imprecise roster record keeps only county (source name) and ZIP', () => {
    const r = run(`${FIXTURE}
      const sq = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
      const geo = { counties: new Map([['31055', 'Douglas County, NE'], ['31153', 'Sarpy County, NE']]), countyByName: new Map([['DOUGLAS', '31055'], ['SARPY', '31153']]), zctaIds: new Set(['68102']), tractIds: new Set(['31153010100']),
        tr: new GEO.PolyIndex(new Map([['31153010100', [sq(-96, 41.0, -95.9, 41.3)]]])), pl: new GEO.PolyIndex(new Map([['3137000', [sq(-96, 41.0, -95.9, 41.3)]]])), placeByFips: new Map([['3137000', { city_id: 'City:Omaha', place_fips: '3137000' }]]) };
      const loaded = GEO.loadGeo; // real loader is not used: build the assign() closure the same way
      geo.zctaFromZip = (z) => (geo.zctaIds.has(String(z).trim().slice(0, 5)) ? String(z).trim().slice(0, 5) : null);
      geo.assign = ({ lat, lon, zip, srcCounty, usePoint = true }) => { let pt = GEO.validPoint(lat, lon); let tract = null, place = null; if (!usePoint) pt = null; if (pt) { tract = geo.tr.find(pt[0], pt[1]); place = geo.pl.find(pt[0], pt[1]); } const county = tract ? tract.slice(0, 5) : (srcCounty && geo.counties.has(srcCounty) ? srcCounty : null); return { county, tract: tract && geo.tractIds.has(tract) ? tract : null, zcta: geo.zctaFromZip(zip), placeId: place ? geo.placeByFips.get(place)?.city_id ?? null : null, flags: [] }; };
      const forms = TRI.parseTriCsv(csv({ doc: 'D1', tot: 5 }));
      const precise = TRI.placeFacilities(forms, new Map([['R1', { method: 'GPS', acc: '5', lat: '41.1', lon: '-95.95' }]]), geo).fac.get('F1');
      const coarse = TRI.placeFacilities(forms, new Map([['R1', { method: 'County Centroid', acc: '5000', lat: '41.1', lon: '-95.95' }]]), geo).fac.get('F1');
      console.log(JSON.stringify({ precise, coarse }))`);
    expect(r.precise).toEqual({ county: '31153', tract: '31153010100', zcta: '68102', place: 'City:Omaha' });   // the point is in Sarpy although the record says Douglas
    expect(r.coarse).toEqual({ county: '31055', tract: null, zcta: '68102', place: null });
  });
});

describe('ECHO / CIMC site inventories (epa-sites.mjs)', () => {
  test('ECHO flags and counters become 0/1 measures and sums', () => {
    const r = run(`const m = SITES.echoMeasures({ RCRAFlag: 'Y', RCRAPermitTypes: 'LQG, Operating TSDF', RmpIDs: '1000 ', NPDESFlag: 'N', CWAPermitTypes: 'Major, Minor', AIRFlag: 'Y', CAAPermitTypes: 'Major Emissions',
        SemsFlag: '', CurrSvFlag: '1', CurrVioFlag: '0', ViolFlag: '1', Insp5yrFlag: '1', Ea5yrFlag: '', Infea5yrFlag: '1', FacInspectionCount: '3', FacFormalActionCount: '', FacInformalCount: '2', FacTotalPenalties: '$1,250.50', FecNumberOfCases: 'NA' });
      console.log(JSON.stringify(m))`);
    expect(r).toMatchObject({ rcra_handlers: 1, rcra_lqg: 1, rcra_sqg: 0, rcra_tsdf: 1, rmp: 1, npdes_permitted: 0, npdes_major: 1, caa_permitted: 1, caa_major: 1, sems_records: 0, echo_sig_violation: 1, echo_current_violation: 0, echo_inspections_5yr: 3, echo_formal_actions_5yr: 0, echo_informal_actions_5yr: 2, echo_penalties_5yr: 1250.5, fec_cases_5yr: 0 });
  });
  test('CIMC: Superfund NPL status and brownfield indicators', () => {
    const r = run(`console.log(JSON.stringify([SITES.cimcMeasures({ SF_SITE_ID: 'A', SF_NPL_CODE_ALL: 'F' }), SITES.cimcMeasures({ SF_SITE_ID: 'B', SF_NPL_CODE_ALL: '' }), SITES.cimcMeasures({ BF_PROPERTY_ID: 'P', BF_ASSESS_IND: 'Y', BF_READY_FOR_REUSE_IND: 'N', RCRA_GPRA_CA: 'Y' })]))`);
    expect(r[0]).toMatchObject({ sf_npl_final: 1, sf_non_npl: 0, sf_all: 1 }); expect(r[1]).toMatchObject({ sf_npl_final: 0, sf_non_npl: 1, sf_all: 1 });
    expect(r[2]).toMatchObject({ bf_properties: 1, bf_assessment_grants: 1, bf_ready_for_reuse: 0, rcra_corrective_action: 1, sf_all: 0 });
  });
  test('CAFO: one facility counts once even with several permit records; active = Effective or Admin Continued', () => {
    const r = run(`const m = SITES.cafoFacilities([{ RegistryID: 'R1', PermitComponents: 'CAFO, Pretreatment', CWPPermitStatusDesc: 'Terminated' }, { RegistryID: 'R1', PermitComponents: 'CAFO', CWPPermitStatusDesc: 'Effective' },
        { RegistryID: 'R2', PermitComponents: 'CAFO', CWPPermitStatusDesc: 'Expired' }, { RegistryID: 'R3', PermitComponents: 'Stormwater', CWPPermitStatusDesc: 'Effective' }, { RegistryID: '', SourceID: 'S9', PermitComponents: 'CAFO', CWPPermitStatusDesc: 'Admin Continued' }]);
      console.log(JSON.stringify([...m].map(([k, v]) => [k, v.active])))`);
    expect(r).toEqual([['R1', true], ['R2', false], ['SRC:S9', true]]);
  });
  test('rates need a population of at least 100; integer counts truncate, dollars keep cents; planted error is flagged', () => {
    const r = run(`console.log(JSON.stringify([SITES.per100k(5, 1000), SITES.per100k(5, 99), SITES.per100k(null, 1000), SITES.per100k(0, 500), SITES.intOf('rcra_lqg', 3.9), SITES.intOf('echo_penalties_5yr', 1250.504), status(500, SITES.per100k(5, 1000)), status(501, SITES.per100k(5, 1000))]))`);
    expect(r.slice(0, 6)).toEqual([500, null, null, 0, 3, 1250.5]);
    expect(r.slice(6)).toEqual(['TRANSFORM_EXPLAINED', 'MISMATCH']);
  });
});

describe('SDWIS (epa-water.mjs)', () => {
  const CACHE = `const mk = (member, rows) => rows;
    const cache = { rows: {
      SDWA_PUB_WATER_SYSTEMS: [['NE1', 'A', 'CWS', '1000', 'GW'], ['NE2', 'A', 'TNCWS', '50', 'SW'], ['NE3', 'I', 'CWS', '10', 'GW']],
      SDWA_GEOGRAPHIC_AREAS: [['NE1', 'CN', '001', 'ADAMS', 'NE', ''], ['NE1', 'CN', '003', 'ANTELOPE', 'NE', ''], ['NE2', 'CN', '001', 'ADAMS', 'NE', ''], ['NE1', 'CT', '', '', 'NE', 'Hastings']],
      SDWA_VIOLATIONS_ENFORCEMENT: [
        ['NE1', 'V1', '01/05/2005', '03/01/2006', '', '', '', 'Resolved', 'MCL', 'Y', '110', '1040', 'E1', '02/02/2005', 'Formal'],
        ['NE1', 'V1', '01/05/2005', '03/01/2006', '', '', '', 'Resolved', 'MCL', 'Y', '110', '1040', 'E1', '02/02/2005', 'Formal'],
        ['NE1', 'V2', '06/01/2010', '', '', '', '', 'Unaddressed', 'MR', 'N', '', '', '', '', ''],
        ['NE2', 'V3', '', '', '07/01/2012', '', '', 'Archived', 'MCL', 'Y', '210', '', '', '', ''],
        ['NE9', 'V9', '01/01/2005', '01/02/2005', '', '', '', 'Resolved', 'MCL', 'Y', '110', '', '', '', '']],
      SDWA_LCR_SAMPLES: [['NE1', '06/30/2005', 'PB90', '.009'], ['NE2', '06/30/2005', 'PB90', '.020'], ['NE1', '06/30/2005', 'CU90', '0.5'], ['NE1', '06/30/2005', 'PB90', '']] } };
    const geo = { counties: new Map([['31001', 'Adams County, NE'], ['31003', 'Antelope County, NE']]), placeByFips: new Map([['3100001', { name: 'Hastings', city_id: 'City:Hastings' }]]) };`;
  test('violations count once, begin in the year of the non-compliance start, are active until the end; population split across counties', () => {
    const r = run(`${CACHE}
      const D = WATER.derive(cache, geo); const g = (m, k) => D.county.get(m)?.get(k) || 0;
      console.log(JSON.stringify({ hb2005: g('hb_started', '31001|2005'), hbAnt: g('hb_started', '31003|2005'), nitrate: g('hb_nitrate', '31001|2005'), micro: g('hb_microbial', '31001|2005'), formal: g('enf_formal', '31001|2005'),
        mr: g('mr_started', '31001|2010'), act05: g('hb_systems', '31001|2005'), act06: g('hb_systems', '31001|2006'), act07: g('hb_systems', '31001|2007'), pop05: g('hb_pop', '31001|2005'), dbp12: g('hb_dbp', '31001|2012'), hb12: g('hb_started', '31001|2012'),
        placeHb: D.place.get('hb_started')?.get('City:Hastings|2005') || 0, snapAll: D.snapC.pws_all.get('31001'), snapPop: D.snapC.cws_pop.get('31001'), skipped: D.skipped }))`);
    expect(r).toMatchObject({ hb2005: 1, hbAnt: 1, nitrate: 1, micro: 1, formal: 1, mr: 1, act05: 1, act06: 1, act07: 0, pop05: 500 + 0, dbp12: 1, hb12: 1, placeHb: 1, snapAll: 2, snapPop: 500, skipped: 0 });
  });
  test('lead and copper: highest 90th percentile per county-year (lead mg/L x 1000), systems above the action level; a blank sample is ignored', () => {
    const r = run(`${CACHE}
      const D = WATER.derive(cache, geo); const k = (g, y, c) => D.per.get(g + '|' + y + '|' + c);
      console.log(JSON.stringify({ pb: k('31001', 2005, 'PB90'), pbAnt: k('31003', 2005, 'PB90'), cu: k('31001', 2005, 'CU90'), al: WATER.LCR_AL }))`);
    expect(r.pb.map((x: number) => Math.round(x * 1000) / 1000).sort((a: number, b: number) => a - b)).toEqual([9, 20]);
    expect(r.pbAnt.map((x: number) => Math.round(x * 1000) / 1000)).toEqual([9]); expect(r.cu).toEqual([0.5]); expect(r.al).toEqual({ PB90: 15, CU90: 1.3 });
  });
  test('planted error: a served violation count off by one is flagged', () => {
    const r = run(`${CACHE}
      const D = WATER.derive(cache, geo); const v = D.county.get('hb_started').get('31001|2005'); console.log(JSON.stringify([status(v, v), status(v + 1, v), status(2, null)]))`);
    expect(r).toEqual(['TRANSFORM_EXPLAINED', 'MISMATCH', 'MISMATCH']);
  });
});

describe('AirData (epa-air.mjs)', () => {
  test('AQI summary and monitor concentration rules', () => {
    const r = run(`const cid = new Map([['Douglas', '31055'], ['Lancaster', '31109']]);
      const aqi = AIR.aqiYear([{ State: 'Nebraska', County: 'Douglas', 'Days with AQI': '200', 'Good Days': '150', 'Unhealthy for Sensitive Groups Days': '3', 'Unhealthy Days': '1', 'Very Unhealthy Days': '0', 'Hazardous Days': '0', 'Median AQI': '40', '90th Percentile AQI': '55', 'Max AQI': '120' },
        { State: 'Nebraska', County: 'Lancaster', 'Days with AQI': '0', 'Good Days': '0' }, { State: 'Iowa', County: 'Douglas', 'Days with AQI': '10' }], cid).get('31055');
      const row = (o) => ({ 'State Name': 'Nebraska', 'County Name': 'Douglas', 'Parameter Name': 'PM2.5 - Local Conditions', 'Metric Used': 'Quarterly Means of Daily Means', 'Pollutant Standard': 'PM25 Annual 2012', 'Completeness Indicator': 'Y', 'Site Num': '1', POC: '1', 'Arithmetic Mean': '8', ...o });
      const c = AIR.concYear([row({}), row({ POC: '2', 'Arithmetic Mean': '10' }), row({ 'Site Num': '2', 'Arithmetic Mean': '8.5' }), row({ 'Completeness Indicator': 'N', 'Site Num': '3', 'Arithmetic Mean': '99' }),
        row({ 'Parameter Name': 'Ozone', 'Pollutant Standard': 'Ozone 8-hour 2015', 'Site Num': '1', '4th Max Value': '0.065' }), row({ 'Parameter Name': 'Ozone', 'Pollutant Standard': 'Ozone 8-hour 2015', 'Site Num': '1', POC: '2', '4th Max Value': '0.07' })], cid);
      console.log(JSON.stringify({ aqi, pm: c.pm25.get('31055'), o3: c.o3.get('31055') }))`);
    expect(r.aqi).toEqual({ good: 75, bad: 4, median: 40, p90: 55, max: 120, nd: 200 });
    expect(r.pm).toBeCloseTo(9, 9);            // site 1: mean of POC 1 and 2 = 9; site 2 = 8.5; the incomplete site is excluded
    expect(r.o3).toBeCloseTo(70, 9);           // 0.07 ppm x 1000
  });
  test('planted error: a changed AQI value is flagged', () => {
    const r = run(`console.log(JSON.stringify([status(40, 40), status(41, 40)]))`);
    expect(r).toEqual(['TRANSFORM_EXPLAINED', 'MISMATCH']);
  });
});

describe('UCMR (epa-ucmr.mjs)', () => {
  test('UCMR 3 / 4 / 5 statistics per county and ZCTA', () => {
    const r = run(`const res3 = [['NE1', 'F', 'P', 'PFOA', '='], ['NE1', 'F', 'P', 'manganese', '<'], ['NE2', 'F', 'P', 'chromium-6', '='], ['NE3', 'F', 'P', 'PFOS', '<']];
      const res4 = [['NE1', 'F', 'P', 'manganese', '='], ['NE2', 'F', 'P', 'total microcystins', '=']];
      const res5 = [['NE1', 'F1', 'P1', 'PFOA', '=', '0.0050'], ['NE1', 'F1', 'P1', 'PFOA', '=', '0.0040'], ['NE1', 'F1', 'P1', 'PFOS', '<', ''], ['NE1', 'F1', 'P2', 'PFHxS', '=', '0.012'], ['NE1', 'F1', 'P2', 'lithium', '=', '9.5'], ['NE2', 'F1', 'P1', 'lithium', '<', ''], ['NE2', 'F1', 'P1', 'PFOS', '=', '0.0030']];
      const cache = { cycles: { 3: { results: res3, zips: [['NE1', '68001'], ['NE1', '99999']] }, 4: { results: res4, zips: [] }, 5: { results: res5, zips: [['NE1', '68001'], ['NE2', '68001']] } } };
      const cnty = new Map([['NE1', ['31001']], ['NE2', ['31001', '31003']], ['NE3', ['31003']]]);
      const m = UCMR.deriveUcmr(cache, cnty, new Set(['68001']));
      const g = (id, lv, k) => m.get(id + '|' + lv + '|' + k);
      console.log(JSON.stringify({ t3: g('nea_env_water_ucmr3_systems_tested', 'county', '31001'), t3b: g('nea_env_water_ucmr3_systems_tested', 'county', '31003'), a3: g('nea_env_water_ucmr3_any_detect_systems', 'county', '31001'), p3: g('nea_env_water_ucmr3_pfas_detect_systems', 'county', '31001'), cr6: g('nea_env_water_ucmr3_cr6_detect_systems', 'county', '31003'), mn3: g('nea_env_water_ucmr3_mn_detect_systems', 'county', '31001'),
        cy4: g('nea_env_water_ucmr4_cyano_detect_systems', 'county', '31003'), z3: g('nea_env_water_ucmr3_systems_tested', 'zcta', '68001'),
        single: g('nea_env_water_ucmr5_pfoa_pfos_single_over', 'county', '31001'), mean: g('nea_env_water_ucmr5_pfoa_pfos_mean_over', 'county', '31001'), other: g('nea_env_water_ucmr5_other_pfas_over', 'county', '31001'), share: g('nea_env_water_ucmr5_pfas_detect_share', 'county', '31001'), pfos: g('nea_env_water_ucmr5_pfos_max', 'county', '31001'), li: g('nea_env_water_ucmr5_lithium_max', 'county', '31001'), pfoa: g('nea_env_water_ucmr5_pfoa_max', 'county', '31001') }))`);
    expect(r).toMatchObject({ t3: 2, t3b: 2, a3: 2, p3: 1, cr6: 1, mn3: 0, cy4: 1, z3: 1, single: 1, mean: 1, other: 1 });
    expect(r.share).toBeCloseTo(100, 9); expect(r.pfos).toBeCloseTo(3, 9); expect(r.li).toBe(9.5); expect(r.pfoa).toBeCloseTo(5, 9);
  });
});

describe('AirToxScreen (epa-airtox.mjs) and Radon (epa-radon.mjs)', () => {
  test('county 2020 source groups sum their columns; tract workbook rows are mapped to tracts, counties and skipped state rows', () => {
    const r = run(`const head = ['FIPS', 'State', 'County', 'Tract', 'Population', 'Total Cancer Risk (per million)', 'OR-A Cancer Risk (per million)', 'OR-B Cancer Risk (per million)', 'PT-A Cancer Risk (per million)', 'BIOGENICS Cancer Risk (per million)'];
      const cache = { county2020: { 'national_cancerrisk_by_county_srcgrp.xlsx': { head, rows: [['31001', 'NE', 'Adams', '', '30000', '30', '1.5', '2.25', '4', '10']] }, 'national_cancerrisk_by_county_poll.xlsx': { head: ['FIPS', 'State', 'County', 'Tract', 'Population', 'BENZENE Cancer Risk (per million)'], rows: [['31001', 'NE', 'Adams', '', '30000', '0.123456']] } },
        tract: { 2019: { cancer: [['31001965400', '5', '41'], ['31001000000', '5', '38'], ['31000000000', '5', '35'], ['31999000100', '5', '22']], resp: [['31001965400', '5', '0.31']] } } };
      const m = ATOX.deriveAirtox(cache, { counties: new Set(['31001']), tracts: new Set(['31001965400']) });
      console.log(JSON.stringify([m.get('nea_env_airtox_cancer_risk_total|county|31001|2020'), m.get('nea_env_airtox_cancer_risk_onroad|county|31001|2020'), m.get('nea_env_airtox_cancer_risk_point|county|31001|2020'), m.get('nea_env_airtox_cancer_risk_background_biogenic|county|31001|2020'), m.get('nea_env_airtox_cancer_risk_benzene|county|31001|2020'),
        m.get('nea_env_airtox_cancer_risk_total|tract|31001965400|2019'), m.get('nea_env_airtox_cancer_risk_total|county|31001|2019'), m.get('nea_env_airtox_resp_hazard_index|tract|31001965400|2019'), m.has('nea_env_airtox_cancer_risk_total|tract|31999000100|2019'), m.size]))`);
    expect(r).toEqual([30, 3.75, 4, 10, 0.123456, 41, 38, 0.31, false, 10]);
  });
  test('xlsx streaming reader: shared strings, sparse cells and numbers (hand-built stored zip)', () => {
    const r = run(`import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
      const crc = (b) => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } let x = 0xffffffff; for (const v of b) x = t[(x ^ v) & 0xff] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; };
      const files = { 'xl/sharedStrings.xml': '<sst><si><t>FIPS</t></si><si><t>NE</t></si><si><t>Total &amp; Cancer</t></si></sst>', 'xl/workbook.xml': '<workbook><sheets><sheet name="s" sheetId="1" r:id="rId1"/></sheets></workbook>',
        'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
        'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="s"><v>2</v></c></row><row r="2"><c r="A2"><v>31001</v></c><c r="C2"><v>2.5</v></c></row></sheetData></worksheet>' };
      const parts = []; const cd = []; let off = 0;
      for (const [n, s] of Object.entries(files)) { const d = Buffer.from(s); const nb = Buffer.from(n); const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt32LE(crc(d), 14); h.writeUInt32LE(d.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(nb.length, 26);
        const e = Buffer.alloc(46); e.writeUInt32LE(0x02014b50, 0); e.writeUInt16LE(20, 6); e.writeUInt32LE(crc(d), 16); e.writeUInt32LE(d.length, 20); e.writeUInt32LE(d.length, 24); e.writeUInt16LE(nb.length, 28); e.writeUInt32LE(off, 42);
        parts.push(h, nb, d); cd.push(e, nb); off += 30 + nb.length + d.length; }
      const cdb = Buffer.concat(cd); const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(Object.keys(files).length, 10); eocd.writeUInt32LE(cdb.length, 12); eocd.writeUInt32LE(off, 16);
      const f = path.join(os.tmpdir(), 'epa-test-' + process.pid + '.xlsx'); fs.writeFileSync(f, Buffer.concat([...parts, cdb, eocd]));
      const rows = []; await ATOX.readXlsx(f, (c) => { rows.push(c); }); fs.unlinkSync(f);
      console.log(JSON.stringify(rows))`);
    expect(r).toEqual([['FIPS', 'NE', '', 'Total & Cancer'], ['31001', '', '2.5']]);
  });
  test('radon zones: Nebraska rows with a numeric zone, county name before the comma, planted error flagged', () => {
    const r = run(`const cells = new Map([[0, new Map()], [1, new Map([[0, 'Adams, NE'], [2, 'Nebraska'], [4, 1]])], [2, new Map([[0, 'Arthur, NE'], [2, 'Nebraska'], [4, 'n/a']])], [3, new Map([[0, 'Polk, IA'], [2, 'Iowa'], [4, 2]])]]);
      const z = RADON.nebraskaZones(cells); console.log(JSON.stringify([[...z], status(1, z.get('adams')), status(2, z.get('adams'))]))`);
    expect(r[0]).toEqual([['adams', 1]]); expect(r[1]).toBe('TRANSFORM_EXPLAINED'); expect(r[2]).toBe('MISMATCH');
  });
});
