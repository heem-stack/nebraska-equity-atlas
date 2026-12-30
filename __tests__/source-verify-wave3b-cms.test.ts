/**
 * Wave 3B cms2 backend (scripts/audits/source-verify/lib/backends/cms2.mjs): CMS facility counts (nea_prov_fac_*) and the Medicare disability rate per 1,000.
 * Small offline fixtures only: no shards, no network, no API key. A fixture of data-api rows stands in for the live responses; planted-error tests alter one served value
 * and prove the check flags it. The modules are ES modules, so they run in a child `node`.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const SV = path.join(ROOT, 'scripts', 'audits', 'source-verify');
const url = (...p: string[]) => 'file:///' + path.join(SV, ...p).replace(/\\/g, '/');

function run(code: string): any {
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `${PRELUDE}\n${code}`], { encoding: 'utf8', env: { ...process.env, SOURCE_VERIFY_OFFLINE: '1' } });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

const PRELUDE = `import * as M from ${JSON.stringify(url('lib', 'backends', 'cms2.mjs'))};
import * as K from ${JSON.stringify(url('lib', 'backends', 'cdc-core.mjs'))};
import * as CMS from ${JSON.stringify(url('lib', 'backends', 'cms.mjs'))};
import * as D from ${JSON.stringify(url('lib', 'backends', 'cms2-mcd.mjs'))};
import crypto from 'node:crypto';
import * as RC from ${JSON.stringify(url('lib', 'recipe.mjs'))};
const out = []; const unv = [];
const rec = { cell: (c) => out.push({ id: c.id, level: c.level, year: c.year, gid: c.gid, status: c.res.status, sub: c.res.sub, moe: c.res.moe, served: c.served.value, origin: c.origin && c.origin.value }),
  unverifiableCell: (c) => unv.push({ id: c.id, level: c.level, year: c.year, gid: c.served && c.served.gid, reason: c.reason }), noteOrigin: () => {} };
const COUNTIES = new Set(['31001', '31055', '31109']);
const pos = (o) => ({ PRVDR_NUM: o.num, PRVDR_CTGRY_CD: o.cat, PRVDR_CTGRY_SBTYP_CD: o.sub ?? '', PGM_TRMNTN_CD: o.term ?? '00', STATE_CD: 'NE', FIPS_CNTY_CD: o.fips ?? '', BED_CNT: o.beds ?? '' });
const popRows = (level, list) => list.map(([gid, e]) => level === 'state' ? { B01003_001E: String(e), state: '31' } : { B01003_001E: String(e), state: '31', county: gid.slice(2) });
function mk(extra = []) {
  const raw = new Map(); const status = new Map();
  const set = (k, rows) => { raw.set(k, rows); status.set(k, 'ok'); };
  for (const [k, rows] of extra) set(k, rows);
  return { raw, status, set };
}
function verify(idx, status, served, mkLook = M.cms2Lookup) {   // served: [{ id, level, year, rows: [{ gid, race, value, s, why }] }]
  out.length = 0; unv.length = 0;
  K.verifyIndexed({ served: served.map((g) => ({ ...g, year: String(g.year) })), lookup: mkLook(idx, status), rec, meta: new Map(), backend: 'cms2' });
  return { out: out.slice(), unv: unv.slice() };
}
const row = (gid, value) => ({ gid, race: 'all', value, s: 0, why: null, moe: null });`;

describe('cms2 claims and plan', () => {
  test('claims only series the Wave 2A cms backend does not, with explicit ids', () => {
    const r = run(`console.log(JSON.stringify({ n: M.CMS2_IDS.size, fac: M.FAC_IDS.size, overlap: [...M.CMS2_IDS].filter((i) => CMS.CMS_IDS.has(i)), hasRate: M.isCms2Id('nea_prov_fac_hospitals_per100k'), beds: M.isCms2Id('nea_prov_fac_hospital_beds_per1k'), npi: M.isCms2Id('nea_prov_npi_physicians_count'), cms: M.isCms2Id('nea_medicare_disabled_count'), mm: M.isCms2Id('dd.medicare.disabled_beneficiaries_per_1000'),
      ids: M.cms2SeriesIds({ nea_prov_fac_hospitals_count: { origin: { system: 'cms-open-data' } }, nea_prov_fac_hospitals_per100k: { origin: { system: 'other' } }, 'nea_medicare_disabled_count': { origin: { system: 'cms-open-data' } } }) }))`);
    expect(r.fac).toBe(23);
    expect(r.n).toBe(24);
    expect(r.overlap).toEqual([]);
    expect(r.hasRate && r.beds && r.mm).toBe(true);
    expect(r.npi).toBe(false);
    expect(r.cms).toBe(false);
    expect(r.ids).toEqual(['nea_prov_fac_hospitals_count']);
  });

  test('claims the Scorecard / Core Set series by id pattern and the eight modeled access series; never an NPPES, Wave 2A or other id', () => {
    const r = run(`console.log(JSON.stringify({ sc: M.claimsId('nea_mcd_sc_cd_1_percent_a1b2c'), cs: M.claimsId('nea_mcd_cs_hc_1_count_a1b2c'), acc: ['hospital', 'ambulance'].flatMap((k) => ['miles_tract', 'mean_miles', 'beyond_10mi_share', 'beyond_30mi_share'].map((s) => M.claimsId('nea_prov_access_' + k + '_' + s))).every(Boolean), accOther: M.claimsId('nea_prov_access_primary_care_miles_tract'), taf: M.claimsId('nea_mcd_taf_x'), opi: M.claimsId('nea_mcd_total_rx_claims'), fam: M.CMS2_ID_FAMILY('nea_mcd_sc_x'), fam2: M.CMS2_ID_FAMILY('nea_prov_access_hospital_mean_miles'), fam3: M.CMS2_ID_FAMILY('nea_prov_fac_hospitals_count') }))`);
    expect(r).toEqual({ sc: true, cs: true, acc: true, accOther: false, taf: false, opi: false, fam: 'cms-mcd-scorecard', fam2: 'cms-access-modeled', fam3: 'cms-facilities' });
  });

  test('the plan starts with the catalog, carries no credential and stays inside the stated request volume', () => {
    const r = run(`const p = M.cms2Plan(['state', 'county', 'place', 'zcta', 'tract']); const cmsReqs = p.filter((i) => ['catalog', 'pos', 'iq', 'snap', 'mme'].includes(i.kind));
      console.log(JSON.stringify({ first: p[0].key, n: p.length, cms: cmsReqs.length, acs: p.filter((i) => i.kind === 'acs').length, urls: p.filter((i) => i.uuid).map((i) => K && i.filter + i.uuid), none: M.cms2Plan(['place']).length }))`);
    expect(r.first).toBe('catalog');
    expect(r.acs).toBe(28 + 48);
    expect(r.cms).toBe(1 + 15 + 3 + 9 + 1);
    expect(r.none).toBe(0);
    for (const u of r.urls) expect(u).not.toMatch(/key=|token|apikey/i);
  });
});

describe('POS history 2011-2025 (build_hist.py pos_hist)', () => {
  const FIX = `const f = mk([
    ['pos|2015', [pos({ num: 'H1', cat: '01', sub: '01', fips: '055', beds: '300' }), pos({ num: 'H2', cat: '01', sub: '11', fips: '001', beds: '25' }), pos({ num: 'H3', cat: '01', sub: '01', fips: '109', beds: ' ', term: '05' }),
      pos({ num: 'R1', cat: '12', fips: '001' }), pos({ num: 'R1', cat: '12', fips: '001' }), pos({ num: 'N1', cat: '02', fips: '055' }), pos({ num: 'D1', cat: '09', fips: '055' }), pos({ num: 'A1', cat: '05', fips: '055' }), pos({ num: 'P1', cat: '16', fips: '109' })]],
    ['acs|pop|state|2015', popRows('state', [['31', 1000000]])],
    ['acs|pop|county|2015', popRows('county', [['31001', 5000], ['31055', 500000], ['31109', 300000]])],
  ]);
  const idx = M.buildCms2Index(f.raw, COUNTIES);
  const get = (id, level, gid, year = 2015) => idx.get(id)?.get(level + '|' + gid + '|' + year) ?? null;`;

  test('active rows only, distinct provider numbers, beds summed, counts by county FIPS', () => {
    const r = run(`${FIX}
      console.log(JSON.stringify({ hospState: get('nea_prov_fac_hospitals_count', 'state', '31').value, hospDouglas: get('nea_prov_fac_hospitals_count', 'county', '31055').value, hospLancaster: get('nea_prov_fac_hospitals_count', 'county', '31109').value,
        cah: get('nea_prov_fac_hospitals_cah_count', 'state', '31').value, acute: get('nea_prov_fac_hospitals_acute_count', 'county', '31055').value, beds: get('nea_prov_fac_hospital_beds_count', 'state', '31').value, rhc: get('nea_prov_fac_rural_health_clinics_count', 'state', '31').value,
        nh: get('nea_prov_fac_nursing_homes_count', 'county', '31055').value, dial: get('nea_prov_fac_dialysis_facilities_count', 'state', '31').value, hha: get('nea_prov_fac_home_health_agencies_count', 'state', '31').value, hos: get('nea_prov_fac_hospices_count', 'county', '31109').value,
        reh: get('nea_prov_fac_hospitals_reh_count', 'state', '31'), rhcRate: get('nea_prov_fac_rural_health_clinics_per100k', 'state', '31').value, bedRate: get('nea_prov_fac_hospital_beds_per1k', 'state', '31').value, noEmpty: get('nea_prov_fac_hospitals_per100k', 'county', '31001').value }))`);
    expect(r.hospState).toBe(2);   // H3 is terminated (PGM_TRMNTN_CD 05)
    expect(r.hospDouglas).toBe(1);
    expect(r.hospLancaster).toBe(0);
    expect(r.cah).toBe(1);
    expect(r.acute).toBe(1);
    expect(r.beds).toBe(325);
    expect(r.rhc).toBe(1);   // the same provider number twice
    expect(r.nh).toBe(1);
    expect(r.dial).toBe(1);
    expect(r.hha).toBe(1);   // category 05 up to 2022
    expect(r.hos).toBe(1);
    expect(r.reh).toBeNull();   // no rural emergency hospital cell before 2023
    expect(r.rhcRate).toBeCloseTo(0.1, 10);
    expect(r.bedRate).toBeCloseTo(0.325, 10);
    expect(r.noEmpty).toBeCloseTo((1 / 5000) * 100000, 8);
  });

  test('a planted error is flagged: count off by one, rate off in the first decimal; the exact values match', () => {
    const r = run(`${FIX}
      const v = verify(idx, f.status, [
        { id: 'nea_prov_fac_hospitals_count', level: 'county', year: 2015, rows: [row('31055', 1), row('31001', 2)] },
        { id: 'nea_prov_fac_hospitals_per100k', level: 'state', year: 2015, rows: [row('31', (2 / 1000000) * 100000), row('31', 0.5)] }]);
      console.log(JSON.stringify(v.out.map((x) => [x.gid, x.status, x.served, x.origin])))`);
    const x = (2 / 1000000) * 100000;
    expect(r).toEqual([['31055', 'MATCH', 1, 1], ['31001', 'MISMATCH', 2, 1], ['31', 'TRANSFORM_EXPLAINED', x, x], ['31', 'MISMATCH', 0.5, x]]);
  });

  test('home health and hospices from 2023 come from iQIES; a county that is Not Available is undecidable only inside the stated interval', () => {
    const r = run(`const f2 = mk([
      ['pos|2023', [pos({ num: 'H1', cat: '01', sub: '01', fips: '055', beds: '10' })]],
      ['iq|2023', [{ prvdr_num: 'I1', prvdr_type_id: '3', pgm_trmntn_cd: '00', state_cd: 'NE', fips_cnty_cd: '055' }, { prvdr_num: 'I1', prvdr_type_id: '3', pgm_trmntn_cd: '00', state_cd: 'NE', fips_cnty_cd: '055' },
        { prvdr_num: 'I2', prvdr_type_id: '3', pgm_trmntn_cd: '', state_cd: 'NE', fips_cnty_cd: 'Not Available' }, { prvdr_num: 'I3', prvdr_type_id: '12', pgm_trmntn_cd: '00', state_cd: 'NE', fips_cnty_cd: '109' }, { prvdr_num: 'I4', prvdr_type_id: '3', pgm_trmntn_cd: '02', state_cd: 'NE', fips_cnty_cd: '001' }]],
    ]);
    const idx2 = M.buildCms2Index(f2.raw, COUNTIES);
    const v = verify(idx2, f2.status, [{ id: 'nea_prov_fac_home_health_agencies_count', level: 'county', year: 2023, rows: [row('31055', 1), row('31055', 2), row('31055', 3), row('31001', 0), row('31001', 4)] }, { id: 'nea_prov_fac_home_health_agencies_count', level: 'state', year: 2023, rows: [row('31', 2), row('31', 1)] }]);
    console.log(JSON.stringify({ out: v.out.map((x) => [x.level, x.gid, x.served, x.status]), unv: v.unv.map((x) => [x.gid, x.reason]), reh: idx2.get('nea_prov_fac_hospitals_reh_count')?.get('state|31|2023')?.value }))`);
    expect(r.out).toEqual([['county', '31055', 1, 'MATCH'], ['county', '31055', 3, 'MISMATCH'], ['county', '31001', 0, 'MATCH'], ['county', '31001', 4, 'MISMATCH'], ['state', '31', 2, 'MATCH'], ['state', '31', 1, 'MISMATCH']]);
    expect(r.unv).toEqual([['31055', 'modeled_derived']]);   // served 2 = the FIPS-only count (1) plus the one provider whose county is Not Available; 3 is outside the interval and is compared
    expect(r.reh).toBe(0);
  });
});

describe('2026 snapshot (build_fac.py build)', () => {
  const FIX = `const f = mk([
    ['snap|pos', [pos({ num: 'H1', cat: '01', sub: '01', fips: '055', beds: '300' }), pos({ num: 'H2', cat: '01', sub: '11', fips: '001', beds: '25' }), pos({ num: 'H3', cat: '01', sub: '28', fips: '', beds: '' }), pos({ num: 'H4', cat: '01', sub: '01', fips: '109', term: '02' })]],
    ['snap|rhc', [{ CCN: 'C1', NPI: 'N1' }, { CCN: 'C1', NPI: 'N1' }, { CCN: '', NPI: 'N2' }, { CCN: '', NPI: '' }]],
    ['snap|snf', [{ CCN: 'S1' }, { CCN: 'S2' }]], ['snap|hha', [{ CCN: 'A1' }]], ['snap|hospice', [{ CCN: 'P1' }, { CCN: 'P2' }, { CCN: 'P2' }]],
    ['snap|ltc', [{ 'Total Residents': '100' }, { 'Total Residents': '' }, { 'Total Residents': '25' }]], ['snap|otp', [{ NPI: '1' }, { NPI: '2' }]],
    ['snap|dialysis', [{ CCN: 'D1' }, { CCN: 'D1' }, { CCN: 'D2' }]],
    ['snap|amb', [{ NPI: 'X1', PROVIDER_TYPE_DESC: 'PART B SUPPLIER - AMBULANCE SERVICE SUPPLIER' }, { NPI: 'X1', PROVIDER_TYPE_DESC: 'PART B SUPPLIER - AMBULANCE SERVICE SUPPLIER' }, { NPI: 'X2', PROVIDER_TYPE_DESC: 'OTHER' }]],
    ['acs|pop|state|2024', popRows('state', [['31', 2000000]])], ['acs|pop|county|2024', popRows('county', [['31001', 5000], ['31055', 500000], ['31109', 300000]])],
  ]);
  const idx = M.buildCms2Index(f.raw, COUNTIES);
  const get = (id, level, gid) => idx.get(id)?.get(level + '|' + gid + '|2026') ?? null;`;

  test('hospital series re-derive state and county; geocoded series re-derive the state total only', () => {
    const r = run(`${FIX}
      console.log(JSON.stringify({ hosp: get('nea_prov_fac_hospitals_count', 'state', '31').value, hospCty: get('nea_prov_fac_hospitals_count', 'county', '31055').value, hospUnloc: get('nea_prov_fac_hospitals_count', 'county', '31055').unlocated,
        acute: get('nea_prov_fac_hospitals_acute_count', 'state', '31').value, reh: get('nea_prov_fac_hospitals_reh_count', 'state', '31').value, beds: get('nea_prov_fac_hospital_beds_count', 'state', '31').value,
        rhc: get('nea_prov_fac_rural_health_clinics_count', 'state', '31').value, rhcCty: get('nea_prov_fac_rural_health_clinics_count', 'county', '31055'), snf: get('nea_prov_fac_nursing_homes_count', 'state', '31').value, hha: get('nea_prov_fac_home_health_agencies_count', 'state', '31').value, hos: get('nea_prov_fac_hospices_count', 'state', '31').value,
        res: get('nea_prov_fac_nursing_home_residents_count', 'state', '31').value, otp: get('nea_prov_fac_opioid_treatment_programs_count', 'state', '31').value, dial: get('nea_prov_fac_dialysis_facilities_count', 'state', '31').value, amb: get('nea_prov_fac_medicare_ambulance_suppliers_count', 'state', '31').value,
        ambRate: get('nea_prov_fac_medicare_ambulance_suppliers_per100k', 'state', '31').value, ambRateCty: get('nea_prov_fac_medicare_ambulance_suppliers_per100k', 'county', '31055'), rehRate: idx.has('nea_prov_fac_hospitals_reh_per100k') }))`);
    expect(r).toMatchObject({ hosp: 3, hospCty: 1, hospUnloc: 1, acute: 1, reh: 1, beds: 325, rhc: 2, snf: 2, hha: 1, hos: 2, res: 125, otp: 2, dial: 2, amb: 1, rehRate: false });
    expect(r.rhcCty).toMatchObject({ value: null, uv: 'modeled_derived' });
    expect(r.ambRateCty).toMatchObject({ value: null, uv: 'modeled_derived' });
    expect(r.ambRate).toBeCloseTo((1 / 2000000) * 100000, 12);
  });

  test('sub-county cells and geocoded county cells are UNVERIFIABLE modeled_derived; a planted state error is a mismatch', () => {
    const r = run(`${FIX}
      const v = verify(idx, f.status, [
        { id: 'nea_prov_fac_dialysis_facilities_count', level: 'state', year: 2026, rows: [row('31', 2), row('31', 3)] },
        { id: 'nea_prov_fac_dialysis_facilities_count', level: 'county', year: 2026, rows: [row('31055', 1)] },
        { id: 'nea_prov_fac_dialysis_facilities_count', level: 'tract', year: 2026, rows: [row('31055000100', 0)] },
        { id: 'nea_prov_fac_hospitals_count', level: 'place', year: 2026, rows: [row('City:Omaha', 1)] },
        { id: 'nea_prov_fac_hospitals_count', level: 'zcta', year: 2026, rows: [row('68102', 1)] },
        { id: 'nea_prov_fac_hospital_beds_count', level: 'county', year: 2026, rows: [row('31055', 300), row('31001', 25), row('31109', 0)] }]);
      console.log(JSON.stringify({ out: v.out.map((x) => [x.id.replace('nea_prov_fac_', ''), x.level, x.gid, x.served, x.status]), unv: v.unv.map((x) => [x.level, x.reason]) }))`);
    expect(r.out).toEqual([['dialysis_facilities_count', 'state', '31', 2, 'MATCH'], ['dialysis_facilities_count', 'state', '31', 3, 'MISMATCH'], ['hospital_beds_count', 'county', '31055', 300, 'MATCH'], ['hospital_beds_count', 'county', '31001', 25, 'MATCH'], ['hospital_beds_count', 'county', '31109', 0, 'MATCH']]);
    expect(r.unv).toEqual([['county', 'modeled_derived'], ['tract', 'modeled_derived'], ['place', 'modeled_derived'], ['zcta', 'modeled_derived']]);
  });

  test('offline cache miss and a blocked host are reported, never verified', () => {
    const r = run(`${FIX}
      const miss = verify(idx, new Map([['snap|pos', 'missing']]), [{ id: 'nea_prov_fac_hospitals_count', level: 'state', year: 2026, rows: [row('31', 3)] }]);
      const blocked = verify(idx, new Map([['snap|pos', 'blocked']]), [{ id: 'nea_prov_fac_hospitals_count', level: 'state', year: 2026, rows: [row('31', 3)] }]);
      const rateNoPop = verify(idx, new Map([['snap|pos', 'ok'], ['acs|pop|state|2024', 'missing']]), [{ id: 'nea_prov_fac_hospitals_per100k', level: 'state', year: 2026, rows: [row('31', 0.15)] }]);
      console.log(JSON.stringify({ miss: miss.unv.map((x) => x.reason), blocked: blocked.unv.map((x) => x.reason), rate: rateNoPop.unv.map((x) => x.reason), none: miss.out.length + blocked.out.length + rateNoPop.out.length }))`);
    expect(r).toEqual({ miss: ['cache_miss_offline'], blocked: ['source_blocked'], rate: ['cache_miss_offline'], none: 0 });
  });
});

describe('Medicare disabled beneficiaries per 1,000 under 65 (build_benefits.py)', () => {
  const FIX = `const cells = M.U65_CELLS;
    const acsE = (rows) => rows.map(([county, each]) => Object.fromEntries([['NAME', 'x'], ...(county ? [['state', '31'], ['county', county]] : [['state', '31']]), ...cells.map((c) => [c + 'E', String(each)])]));
    const acsM = (rows) => rows.map(([county, each]) => Object.fromEntries([['NAME', 'x'], ...(county ? [['state', '31'], ['county', county]] : [['state', '31']]), ...cells.map((c) => [c + 'M', String(each)])]));
    const f = mk([
      ['mme', [{ YEAR: '2019', MONTH: 'Year', BENE_GEO_LVL: 'State', BENE_FIPS_CD: '31', DSBLD_TOT_BENES: '40,000' }, { YEAR: '2019', MONTH: 'Year', BENE_GEO_LVL: 'County', BENE_FIPS_CD: '31055', DSBLD_TOT_BENES: '9000' }, { YEAR: '2019', MONTH: 'Year', BENE_GEO_LVL: 'County', BENE_FIPS_CD: '31001', DSBLD_TOT_BENES: '*' },
        { YEAR: '2019', MONTH: 'Year', BENE_GEO_LVL: 'County', BENE_FIPS_CD: '31999', DSBLD_TOT_BENES: '5' }, { YEAR: '2025', MONTH: 'Year', BENE_GEO_LVL: 'State', BENE_FIPS_CD: '31', DSBLD_TOT_BENES: '1' }]],
      ['acs|u65|E|state|2019', acsE([[null, 10000]])], ['acs|u65|M|state|2019', acsM([[null, 100]])], ['acs|u65|E|county|2019', acsE([['055', 3000], ['001', 20]])], ['acs|u65|M|county|2019', acsM([['055', 50], ['001', 10]])],
    ]);
    const idx = M.buildCms2Index(f.raw, COUNTIES); const id = 'dd.medicare.disabled_beneficiaries_per_1000';`;
  test('count over the under-65 population x 1000 with the margin from the denominator; masked counts are null; years outside 2013-2024 are not computed', () => {
    const r = run(`${FIX}
      const s = idx.get(id).get('state|31|2019'); const c = idx.get(id).get('county|31055|2019'); const m = idx.get(id).get('county|31001|2019');
      console.log(JSON.stringify({ s: [s.value, s.moe], c: [c.value, c.moe], masked: m.masked && m.value, other: idx.get(id).has('county|31999|2019'), y2025: idx.get(id).has('state|31|2025'), n: idx.get(id).size }))`);
    // state: 34 cells of 10,000 = 340,000; margin sqrt(34) x 100 rounded to 1 decimal = 583.1
    expect(r.s[0]).toBeCloseTo((40000 / 340000) * 1000, 10);
    expect(r.s[1]).toBeCloseTo((1000 * 40000 * 583.1) / 340000 ** 2, 12);
    expect(r.c[0]).toBeCloseTo((9000 / 102000) * 1000, 10);
    expect(r.masked).toBeNull();
    expect(r.other).toBe(false);
    expect(r.y2025).toBe(false);
    expect(r.n).toBe(3);
  });
  test('a planted error is flagged (value +0.1); suppressed cells where CMS masks are confirmed; 2009-2011 are no_api', () => {
    const r = run(`${FIX}
      const good = (9000 / 102000) * 1000; const r4 = (x) => Math.round(x * 1e4) / 1e4;
      const v = verify(idx, f.status, [{ id, level: 'county', year: 2019, rows: [row('31055', r4(good)), row('31055', r4(good) + 0.1), { gid: '31001', race: 'all', value: null, s: 2, why: 'CMS suppresses beneficiary counts of 1 to 10', moe: null }] }, { id, level: 'state', year: 2010, rows: [row('31', 55)] }]);
      console.log(JSON.stringify({ out: v.out.map((x) => [x.gid, x.status, x.sub]), unv: v.unv.map((x) => [x.year, x.reason]) }))`);
    expect(r.out.map((x: any) => x[1])).toEqual(['TRANSFORM_EXPLAINED', 'MISMATCH', 'NULL_CONFIRMED']);
    expect(r.unv).toEqual([['2010', 'no_api']]);
  });
});

describe('Medicaid and CHIP Scorecard / Core Set (pull_scorecard.py) and the modeled access series', () => {
  const FIX = `const sl = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    const idOf = (kind, mid, parts, ind, indKey, vt) => { const full = sl([mid, ...parts, vt ? sl(vt).slice(0, 40) : ind, indKey].join('_')); return 'nea_mcd_' + kind + '_' + sl(mid + '_' + parts.join('_')).slice(0, 58).replace(/^_+|_+$/g, '') + '_' + indKey + '_' + crypto.createHash('md5').update(full).digest('hex').slice(0, 5); };
    const x = (o) => ({ measure_id: 'CD.1', value_indicator: 'percent', data_period: '2022', measure_value: '0.425', value_type: 'Percent of children', strat_tier1_value: '', ...o });
    const rows = [x({}), x({ data_period: 'July 2023', measure_value: '0.5' }), x({ measure_id: 'CD.4', value_indicator: 'currency', measure_value: '12,345.5', value_type: 'Dollars', data_period: '2022' }),
      x({ measure_id: 'CD.6', value_indicator: 'countInteger', measure_value: '1,234.5', data_period: '2022', value_type: 'Count' }), x({ measure_id: 'EE.2', value_indicator: 'countFloat', measure_value: '12.34567', data_period: '2022', value_type: 'Rate per 1,000 beneficiary months' }),
      x({ measure_id: 'EE.6', value_indicator: 'percent', measure_value: 'null' }), x({ measure_id: 'EE.9', value_indicator: 'percent', measure_value: '1.5' }), x({ measure_id: 'EX.2', value_indicator: 'percent', measure_value: '0.3', data_period: 'Q3 2022' }),
      x({ measure_id: 'ZZ.9', value_indicator: 'percent', measure_value: '0.3' }), x({ measure_id: 'EX.4', value_indicator: 'Meets Target', measure_value: 'Meets' }), x({ measure_id: 'CD.7', strat_tier1_value: 'Female', measure_value: '0.1' })];
    const f = mk([['mcd-list', []], ['mcd|sc', rows], ['mcd|cs', [x({ measure_id: 'HC.1', measure_value: '0.6' })]]]);
    const idx = D.buildScorecardIndex(f.raw);
    const idCd1 = idOf('sc', 'CD.1', [], 'percent', 'percent', 'Percent of children'); const get = (id, y) => idx.get(id)?.get('state|31|' + y + '|all') ?? null;`;
  test('series ids are derived from the live rows like the generator (md5 key); percent x 100, counts whole, rate / dollar values as published; unlisted measures, categorical, null and non-annual rows are not series', () => {
    const r = run(`${FIX}
      console.log(JSON.stringify({ cd1: [get(idCd1, 2022)?.value, get(idCd1, 2023)?.value], usd: get(idOf('sc', 'CD.4', [], 'currency', 'currency', 'Dollars'), 2022)?.value, cnt: get(idOf('sc', 'CD.6', [], 'countInteger', 'countInteger', 'Count'), 2022)?.value, rate: get(idOf('sc', 'EE.2', [], 'countFloat', 'rate', 'Rate per 1,000 beneficiary months'), 2022)?.value,
        n: [...idx.keys()].length, strat: get(idOf('sc', 'CD.7', ['Female'], 'percent', 'percent', 'Percent of children'), 2022)?.value, ee9: [...idx.keys()].some((k) => k.includes('_ee_9_')), ex2: [...idx.keys()].some((k) => k.includes('_ex_2_')), zz: [...idx.keys()].some((k) => k.includes('zz_9')), hc1: get(idOf('cs', 'HC.1', [], 'percent', 'percent', 'Percent of children'), 2022)?.value }))`);
    expect(r.cd1).toEqual([42.5, 50]);
    expect(r.usd).toBe(12345.5);
    expect(r.cnt).toBe(1234);   // 1,234.5: Python round() goes to the even whole number
    expect(r.rate).toBe(12.3457);
    expect(r.strat).toBe(10);
    expect(r.hc1).toBe(60);
    expect(r.ee9).toBe(false);   // 150 percent cannot be a share
    expect(r.ex2).toBe(false);   // not an annual period
    expect(r.zz).toBe(false);    // measure not staged for the Scorecard
  });
  test('a planted error is flagged; a served value for a series no live row produces is a mismatch; missing and blocked requests are reported', () => {
    const r = run(`${FIX}
      const v = verify(idx, f.status, [{ id: idCd1, level: 'state', year: 2022, rows: [row('31', 42.5), row('31', 42.6)] }, { id: idCd1, level: 'state', year: 2019, rows: [row('31', 5)] }, { id: idCd1, level: 'county', year: 2022, rows: [row('31055', 5)] }], D.scorecardLookup);
      const miss = verify(idx, new Map([['mcd-list', 'ok'], ['mcd|sc', 'missing']]), [{ id: idCd1, level: 'state', year: 2022, rows: [row('31', 42.5)] }], D.scorecardLookup);
      const blk = verify(idx, new Map([['mcd-list', 'blocked'], ['mcd|sc', 'blocked']]), [{ id: idCd1, level: 'state', year: 2022, rows: [row('31', 42.5)] }], D.scorecardLookup);
      console.log(JSON.stringify({ out: v.out.map((x) => [x.year, x.served, x.status, x.sub]), unv: v.unv.map((x) => x.reason), miss: miss.unv.map((x) => x.reason), blk: blk.unv.map((x) => x.reason) }))`);
    expect(r.out.map((x: any) => x[2])).toEqual(['TRANSFORM_EXPLAINED', 'MISMATCH', 'MISMATCH']);
    expect(r.out[2][3]).toBe('value_without_origin_estimate');
    expect(r.unv).toEqual(['origin_not_published']);
    expect(r.miss).toEqual(['cache_miss_offline']);
    expect(r.blk).toEqual(['source_blocked']);
  });
  test('a duplicate (series, year) in the origin: the first row is the origin value, a served value equal to a later row is accepted', () => {
    const r = run(`const f2 = mk([['mcd-list', []], ['mcd|sc', [{ measure_id: 'CD.1', value_indicator: 'percent', data_period: '2022', measure_value: '0.4', value_type: 'a' }, { measure_id: 'CD.1', value_indicator: 'percent', data_period: '2022', measure_value: '0.45', value_type: 'a' }]]]);
      const idx2 = D.buildScorecardIndex(f2.raw); const id = [...idx2.keys()][0];
      const v = verify(idx2, f2.status, [{ id, level: 'state', year: 2022, rows: [row('31', 40), row('31', 45), row('31', 41)] }], D.scorecardLookup);
      console.log(JSON.stringify(v.out.map((x) => x.status)))`);
    expect(r).toEqual(['TRANSFORM_EXPLAINED', 'TRANSFORM_EXPLAINED', 'MISMATCH']);
  });
  test('the modeled access series report every cell UNVERIFIABLE modeled_derived at every level', () => {
    const r = run(`const fam = M.FAMILIES.find((x) => x.name === 'cms-access-modeled'); const look = fam.lookup(fam.build(new Map()), new Map());
      console.log(JSON.stringify({ plan: fam.plan(['state', 'tract']).length, lvls: ['state', 'tract', 'zcta'].map((l) => look('nea_prov_access_hospital_mean_miles', l, '2026', { gid: 'x', race: 'all', value: 1 })) }))`);
    expect(r.plan).toBe(0);
    for (const o of r.lvls) expect(o).toEqual({ unverifiable: 'modeled_derived' });
  });
});

describe('recipes', () => {
  test('every facility series and the Medicare rate carry a valid recipe without a credential', () => {
    const r = run(`const ids = [...M.CMS2_IDS]; const bad = []; let n = 0;
      for (const id of ids) { const w = M.recipeFor(id, { origin: { system: 'cms-open-data' }, decimals: 1 }); if (!w) { bad.push(id + ' none'); continue; } const v = RC.validateRecipe({ series_id: id, contract_version: 1, ...w.recipe }); n++; if (v.length ?? v.errors?.length) bad.push(id + ' ' + JSON.stringify(v)); if (/key=|api_key|registrationkey|UserID=/i.test(w.recipe.request.template)) bad.push(id + ' credential'); }
      console.log(JSON.stringify({ n, bad: bad.slice(0, 3), other: M.recipeFor('nea_prov_npi_physicians_count', {}), sc: (() => { const w = M.recipeFor('nea_mcd_sc_cd_1_percent_a1b2c', { origin: { system: 'cms-open-data' } }); return { kind: w.kind, ok: RC.validateRecipe({ series_id: 'x', contract_version: 1, ...w.recipe }) }; })(), access: M.recipeFor('nea_prov_access_hospital_mean_miles', { origin: { system: 'cms-open-data' } }), wrongSystem: M.recipeFor('nea_prov_fac_hospitals_count', { origin: { system: 'fbi-cde' } }) }))`);
    expect(r.n).toBe(24);
    expect(r.bad).toEqual([]);
    expect(r.sc).toEqual({ kind: 'cms2-scorecard', ok: [] });
    expect(r.access).toBeNull();
    expect(r.other).toBeNull();
    expect(r.wrongSystem).toBeNull();
  });
});
