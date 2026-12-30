/**
 * Wave 3B: FBI Crime Data Explorer checker fbi2 (scripts/audits/source-verify/lib/backends/fbi2.mjs): county series pooled over two five-year windows (all-offense, 15 offense groups,
 * SHR, hate crime), state SHR / hate crime, state covered-population rates and the NIBRS fold series. Small offline fixtures only: no shards, no network, no API key.
 * Every check has a planted-error test (alter one served value in a fixture and prove the check flags it). The modules are ES modules, so they run in a child `node`.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const SV = path.join(ROOT, 'scripts', 'audits', 'source-verify');
const fileUrl = (...p: string[]) => 'file:///' + path.join(...p).replace(/\\/g, '/');
const be = (f: string) => fileUrl(SV, 'lib', 'backends', f);

function run(code: string): any {
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `${PRELUDE}\n${code}`], { encoding: 'utf8', env: { ...process.env, SOURCE_VERIFY_OFFLINE: '1' } });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

const PRELUDE = `import * as K from ${JSON.stringify(be('cdc-core.mjs'))};
import * as F from ${JSON.stringify(be('fbi2.mjs'))};
import * as W2A from ${JSON.stringify(be('fbi.mjs'))};
const out = []; const unv = [];
const rec = { cell: (c) => out.push({ id: c.id, year: c.year, gid: c.gid, race: c.race, status: c.res.status, sub: c.res.sub, served: c.served.value, origin: c.origin && c.origin.value, root: c.diag && c.diag.root_cause }),
  unverifiableCell: (c) => unv.push({ id: c.id, reason: c.reason }), noteOrigin: () => {} };
const geo = { bridge: new Map(), zctas: new Set(), tracts: new Set(), counties: new Map([['31055', 'Douglas County, NE'], ['31109', 'Lancaster County, NE'], ['31173', 'Thurston County, NE'], ['31001', 'Adams County, NE']]), countyByName: new Map() };
K._setGeoRefsForTest(geo);
const AG = { DOUGLAS: [{ ori: 'NB0280100', counties: 'DOUGLAS', agency_name: 'Omaha Police Department', agency_type_name: 'City', nibrs_start_date: '2023-08-01' }, { ori: 'NB0280200', counties: 'DOUGLAS', agency_name: 'Douglas County Sheriff', agency_type_name: 'County', nibrs_start_date: '2021-01-01' }],
  LANCASTER: [{ ori: 'NB0550000', counties: 'LANCASTER', agency_name: 'Lincoln PD', agency_type_name: 'City', nibrs_start_date: '2021-01-01' }],
  THURSTON: [{ ori: 'NB0870100', counties: 'NOT SPECIFIED', agency_name: 'Omaha Tribal', agency_type_name: 'Tribal', nibrs_start_date: '2021-01-01' }],
  OTHER: [{ ori: 'NB9999999', counties: 'CEDAR, PIERCE', agency_name: 'Randolph Police Department', agency_type_name: 'City', nibrs_start_date: '2021-01-01' }, { ori: 'NBNSP0000', counties: 'NOT SPECIFIED', agency_name: 'Nebraska State Patrol', agency_type_name: 'State Police', nibrs_start_date: '2021-01-01' }] };
const R = (o) => ({ race: { White: 0, 'Black or African American': 0, 'American Indian or Alaska Native': 0, Asian: 0, 'Native Hawaiian or Other Pacific Islander': 0, Multiple: 0, Unknown: 0, ...o } });
/** verify served rows through the family lookup; rows: [{ id, year, gid, race, value, s, why, ex }] */
function verify(lookup, rows, decimals = 1) {
  out.length = 0; unv.length = 0;
  const by = new Map(); for (const r of rows) { const k = r.id + '|' + r.year; (by.get(k) ?? by.set(k, { id: r.id, level: r.level || 'county', year: String(r.year), rows: [] }).get(k)).rows.push({ gid: r.gid, race: r.race, value: r.value, s: r.s || 0, why: r.why || null, ex: r.ex || null }); }
  K.verifyIndexed({ served: [...by.values()], lookup, rec, meta: new Map([...new Set(rows.map((r) => r.id))].map((id) => [id, { decimals }])) });
  return { out: [...out], unv: [...unv] };
}
`;

describe('claims: explicit series ids, disjoint from the Wave 2A state checker', () => {
  test('pooled county, covered-population, state SHR / hate and NIBRS ids are claimed; fbi.mjs ids never', () => {
    const r = run(`const ids = ['nea_cj_fbi_arrests_count_pooled5yr', 'nea_cj_fbi_arrest_rate_per100k_pooled5yr', 'nea_cj_fbi_arrests_dui_rate_per100k_pooled5yr', 'nea_cj_fbi_shr_homicide_victims_rate_per100k_pooled5yr', 'nea_cj_fbi_hate_crime_incidents_count_pooled5yr',
      'nea_cj_fbi_shr_homicide_victims_count', 'nea_cj_fbi_hate_crime_incident_rate_per100k', 'nea_cj_fbi_arrests_robbery_rate_per100k_covered_pop', 'nea_cj_fbi_arrest_rate_per100k_covered_pop', 'nea_sj_nibrs_arrests_robbery', 'nea_sj_nibrs_arrests_black_rr_arson',
      'nea_cj_fbi_arrests_count', 'nea_cj_fbi_arrest_rate_per100k', 'nea_cj_fbi_arrests_homicide_count', 'nea_cj_fbi_arrests_dui_rate_per100k', 'nea_cj_fbi_arrests_unknown_group_count_pooled5yr', 'places_bphigh_crude_pct'];
      console.log(JSON.stringify(ids.map((id) => [F.isFbi2Id(id), W2A.isFbiId(id), F.FBI2_ID_FAMILY(id)])))`);
    expect(r.slice(0, 11).every((x: any[]) => x[0] === true && x[1] === false)).toBe(true);
    expect(r.slice(11, 15).every((x: any[]) => x[0] === false && x[1] === true)).toBe(true);   // Wave 2A's own ids
    expect(r[15][0]).toBe(false);   // an offense group the county file does not publish
    expect(r[16][0]).toBe(false);
    expect(r.slice(0, 11).map((x: any[]) => x[2])).toEqual(['fbi2-county', 'fbi2-county', 'fbi2-county', 'fbi2-county', 'fbi2-county', 'fbi2-state', 'fbi2-state', 'fbi2-covered', 'fbi2-covered', 'fbi2-nibrs', 'fbi2-nibrs']);
  });
  test('ids(manifest) takes series filed under fbi-cde or census-pep, never one a backend already owns', () => {
    const r = run(`const m = { a: { origin: { system: 'census-pep' } }, b: { origin: { system: 'fbi-cde' } }, c: { origin: { system: 'fbi-cde', backend: 'x' } }, d: { origin: { system: 'cdc-socrata' } } };
      const man = {}; man.nea_cj_fbi_arrest_rate_per100k_pooled5yr = m.a; man.nea_cj_fbi_shr_homicide_victims_count = m.b; man.nea_cj_fbi_hate_crime_incidents_count = m.c; man.nea_cj_fbi_arrests_count_pooled5yr = m.d; man.nea_cj_fbi_arrest_rate_per100k = m.a;
      console.log(JSON.stringify(F.ids(man)))`);
    expect(r).toEqual(['nea_cj_fbi_arrest_rate_per100k_pooled5yr', 'nea_cj_fbi_shr_homicide_victims_count']);
  });
});

describe('agency -> county map (the generator\'s documented rules)', () => {
  test('single-county agencies map; multi-county and "NOT SPECIFIED" are left out; tribal police go to the reservation seat county', () => {
    const r = run(`const m = F.parseAgencies(AG, geo.counties);
      console.log(JSON.stringify([...m.values()].map((a) => [a.ori, a.fips, a.fips_source])))`);
    expect(r).toEqual([['NB0280100', '31055', null], ['NB0280200', '31055', null], ['NB0550000', '31109', null], ['NB0870100', '31173', 'tribal_police_assigned_to_reservation_seat_county'], ['NB9999999', null, null], ['NBNSP0000', null, null]]);
  });
});

const COUNTY_RAW = `const raw = new Map([['agencies', [AG]],
  ['all|NB0280100|2016-2020', [R({ White: 100, 'Black or African American': 60, Multiple: 2, Unknown: 5, 'Asian, Native Hawaiian, or Other Pacific Islander': 3 })]], ['all|NB0280200|2016-2020', [R({ White: 10, 'Black or African American': 4 })]],
  ['all|NB0280100|2021-2025', [R({ White: 50, 'Black or African American': 40 })]], ['all|NB0280200|2021-2025', [R({ White: 0 })]],
  ['all|NB0550000|2016-2020', [R({ White: 200, 'Black or African American': 30, 'American Indian or Alaska Native': 7 })]], ['all|NB0550000|2021-2025', [R({ White: 0 })]],
  ['all|NB0870100|2016-2020', [R({ 'American Indian or Alaska Native': 90 })]], ['all|NB0870100|2021-2025', [R({})]],
  ['off|NB0280100|2016-2020|11', [R({ White: 2, 'Black or African American': 3 })]], ['off|NB0280100|2016-2020|12', [R({ 'Black or African American': 1 })]],
  ['off|NB0280200|2016-2020|11', [R({ White: 1 })]], ['off|NB0280200|2016-2020|12', [R({})]],
  ['off|NB0280100|2021-2025|11', [R({ White: 1 })]], ['off|NB0280100|2021-2025|12', [R({})]],
  ['shr|NB0280100|2016-2020', [{ vr: { White: 5, 'Black or African American': 20, Unknown: 1, 'Not Specified': 9 }, ve: { 'Hispanic or Latino': 4 }, or: { Black: 0, 'Black or African American': 11, White: 3 }, oe: { 'Hispanic or Latino': 1 } }]],
  ['shr|NB0280200|2016-2020', [{ vr: { White: 1 }, ve: {}, or: {}, oe: {} }]],
  ['hate|NB0280100|2016-2020', [{ bias: { 'Anti-Black or African American': 6, 'Anti-White': 2, 'Anti-Arab': 3, 'Anti-Hispanic or Latino': 1, 'Anti-Gay (Male)': 40 }, off: { White: 7, 'Black or African American': 1, Unknown: 2 } }]],
  ['hate|NB0280200|2016-2020', [{ bias: {}, off: {} }]], ['hate|NB0550000|2016-2020', [{ bias: { 'Anti-Black or African American': 1 }, off: { White: 1 } }]], ['hate|NB0870100|2016-2020', [{ bias: {}, off: {} }]],
]);
F._ST.totals = new Map([['NB0280100|2016-2020', 175], ['NB0280200|2016-2020', 14], ['NB0280100|2021-2025', 90], ['NB0550000|2016-2020', 237], ['NB0870100|2016-2020', 90]]);
const idx = F.buildCountyIndex(raw, ['31055', '31109', '31173', '31001']);
const keys = [...raw.keys()]; const status = new Map(keys.map((k) => [k, 'ok']));
for (const w of ['2016-2020', '2021-2025']) for (const o of ['NB0280100', 'NB0280200', 'NB0550000', 'NB0870100']) for (const k of ['shr', 'hate', 'all']) if (!status.has(k + '|' + o + '|' + w)) status.set(k + '|' + o + '|' + w, 'ok');
const look = F.countyLookup(idx, status);
const row = (id, year, gid, race, value, ex = { period: year === 2020 ? '2016-2020' : '2021-2025' }, extra = {}) => ({ id, year, gid, race, value, ex, ...extra });`;

describe('county series pooled over five years', () => {
  test('all-offense counts: sum of the agencies of the county, every race category; Douglas 2021-2025 is hidden by rule', () => {
    const r = run(`${COUNTY_RAW}
      const v = verify(look, [row('nea_cj_fbi_arrests_count_pooled5yr', 2020, '31055', 'all', 100 + 60 + 2 + 5 + 3 + 14), row('nea_cj_fbi_arrests_count_pooled5yr', 2020, '31055', 'white', 110), row('nea_cj_fbi_arrests_count_pooled5yr', 2020, '31055', 'unknown', 5),
        row('nea_cj_fbi_arrests_count_pooled5yr', 2020, '31173', 'aian', 90), row('nea_cj_fbi_arrests_count_pooled5yr', 2020, '31001', 'all', 0),
        row('nea_cj_fbi_arrests_count_pooled5yr', 2025, '31055', 'all', null, { period: '2021-2025' }, { s: 2, why: 'agency_not_reporting' })], 0);
      console.log(JSON.stringify(v.out.map((x) => [x.gid, x.race, x.status, x.sub])))`);
    expect(r).toEqual([['31055', 'all', 'MATCH', 'exact'], ['31055', 'white', 'MATCH', 'exact'], ['31055', 'unknown', 'MATCH', 'exact'], ['31173', 'aian', 'MATCH', 'exact'], ['31001', 'all', 'MATCH', 'exact'], ['31055', 'all', 'SUPPRESSED_BY_POLICY', 'rule_reproduced']]);
  });
  test('planted error: one arrest more or less than the origin sum is a MISMATCH', () => {
    const r = run(`${COUNTY_RAW}
      const v = verify(look, [row('nea_cj_fbi_arrests_count_pooled5yr', 2020, '31055', 'white', 111), row('nea_cj_fbi_arrests_count_pooled5yr', 2020, '31109', 'white', 199), row('nea_cj_fbi_arrests_count_pooled5yr', 2020, '31109', 'black', 30)], 0);
      console.log(JSON.stringify(v.out.map((x) => [x.gid, x.race, x.status, x.origin])))`);
    expect(r).toEqual([['31055', 'white', 'MISMATCH', 110], ['31109', 'white', 'MISMATCH', 200], ['31109', 'black', 'MATCH', 30]]);
  });
  test('a rate is the origin-derived count over the served denominator: verified, and a wrong rate is a MISMATCH', () => {
    const r = run(`${COUNTY_RAW}
      const id = 'nea_cj_fbi_arrest_rate_per100k_pooled5yr'; const ex = (den, num) => ({ period: '2016-2020', numerator: num, denominator: den });
      const v = verify(look, [row(id, 2020, '31109', 'white', Math.round(200 / 150000 * 1e6) / 10, ex(150000, 200)), row(id, 2020, '31109', 'white', 133.5, ex(150000, 200)), row(id, 2020, '31001', 'all', null, ex(0, 0), { s: 2, why: 'zero_population' }),
        row(id, 2020, '31109', 'aian', null, ex(400, 7), { s: 2, why: 'low_n' })]);
      console.log(JSON.stringify(v.out.map((x) => [x.race, x.status, x.sub === 'value_differs' ? x.sub : x.status === 'TRANSFORM_EXPLAINED' ? 'ok' : x.sub])))`);
    expect(r).toEqual([['white', 'TRANSFORM_EXPLAINED', 'ok'], ['white', 'MISMATCH', 'value_differs'], ['all', 'NULL_CONFIRMED', 'both_null'], ['aian', 'SUPPRESSED_BY_POLICY', 'rule_reproduced']]);
  });
  test('offense groups: ids summed per agency, agencies with zero arrests contribute nothing, a county with no agency that has arrests is hidden by rule', () => {
    const r = run(`${COUNTY_RAW}
      const id = 'nea_cj_fbi_arrests_homicide_count_pooled5yr';
      const v = verify(look, [row(id, 2020, '31055', 'all', 2 + 3 + 1 + 1), row(id, 2020, '31055', 'black', 4), row(id, 2020, '31055', 'white', 3), row(id, 2025, '31055', 'white', null, { period: '2021-2025' }, { s: 2, why: 'agency_not_reporting' }),
        row(id, 2025, '31109', 'all', null, { period: '2021-2025' }, { s: 2, why: 'api_no_estimate' }), row(id, 2020, '31055', 'white', 4)], 0);
      console.log(JSON.stringify(v.out.map((x) => [x.gid, x.race, x.year, x.status, x.sub, x.origin])))`);
    expect(r).toEqual([['31055', 'all', '2020', 'MATCH', 'exact', 7], ['31055', 'black', '2020', 'MATCH', 'exact', 4], ['31055', 'white', '2020', 'MATCH', 'exact', 3], ['31055', 'white', '2020', 'MISMATCH', 'value_differs', 3],
      ['31055', 'white', '2025', 'SUPPRESSED_BY_POLICY', 'rule_reproduced', 1], ['31109', 'all', '2025', 'SUPPRESSED_BY_POLICY', 'rule_reproduced', 0]]);
  });
  test('SHR victims and offenders (Hispanic from the ethnicity block, all = the race categories) and hate crime (all includes every anti-race bias, incl. Anti-Arab)', () => {
    const r = run(`${COUNTY_RAW}
      const v = verify(look, [row('nea_cj_fbi_shr_homicide_victims_count_pooled5yr', 2020, '31055', 'all', 5 + 20 + 1 + 1), row('nea_cj_fbi_shr_homicide_victims_count_pooled5yr', 2020, '31055', 'hispanic', 4), row('nea_cj_fbi_shr_homicide_victims_count_pooled5yr', 2020, '31055', 'unknown', 1),
        row('nea_cj_fbi_shr_homicide_offenders_count_pooled5yr', 2020, '31055', 'black', 11), row('nea_cj_fbi_shr_homicide_offenders_count_pooled5yr', 2020, '31055', 'black', 12),
        row('nea_cj_fbi_hate_crime_incidents_count_pooled5yr', 2020, '31055', 'all', 6 + 2 + 3 + 1), row('nea_cj_fbi_hate_crime_incidents_count_pooled5yr', 2020, '31055', 'black', 6), row('nea_cj_fbi_hate_crime_offenders_count_pooled5yr', 2020, '31055', 'all', 10),
        row('nea_cj_fbi_hate_crime_offenders_count_pooled5yr', 2020, '31055', 'unknown', 3)], 0);
      console.log(JSON.stringify(v.out.map((x) => [x.race, x.status])))`);
    expect(r).toEqual([['all', 'MATCH'], ['hispanic', 'MATCH'], ['unknown', 'MATCH'], ['black', 'MATCH'], ['black', 'MISMATCH'], ['all', 'MATCH'], ['black', 'MATCH'], ['all', 'MATCH'], ['unknown', 'MISMATCH']]);
  });
  test('a request that is missing, blocked or failed makes the cells unverifiable (never a guess)', () => {
    const r = run(`${COUNTY_RAW}
      const id = 'nea_cj_fbi_arrests_count_pooled5yr';
      const rows = [row(id, 2020, '31109', 'white', 200), row(id, 2020, '31055', 'white', 110)];
      status.set('all|NB0550000|2016-2020', 'missing'); const a = verify(F.countyLookup(idx, status), rows);
      status.set('all|NB0550000|2016-2020', 'blocked'); const b = verify(F.countyLookup(idx, status), rows);
      status.set('all|NB0550000|2016-2020', 'unavailable'); const c = verify(F.countyLookup(idx, status), rows);
      status.set('all|NB0550000|2016-2020', 'ok'); status.set('agencies', 'blocked'); const d = verify(F.countyLookup(idx, status), rows);
      console.log(JSON.stringify([a.unv.map((x) => x.reason), a.out.map((x) => x.status), b.unv.map((x) => x.reason), c.unv.map((x) => x.reason), d.unv.map((x) => x.reason)]))`);
    expect(r[0]).toEqual(['cache_miss_offline']);
    expect(r[1]).toEqual(['MATCH']);
    expect(r[2]).toEqual(['source_blocked']);
    expect(r[3]).toEqual(['source_blocked']);
    expect(r[4]).toEqual(['source_blocked', 'source_blocked']);
  });
  test('a served row of another window or period has no rule (unverifiable, not compared)', () => {
    const r = run(`${COUNTY_RAW}
      const v = verify(look, [row('nea_cj_fbi_arrests_count_pooled5yr', 2020, '31055', 'all', 189, { period: '2021-2025' }), row('nea_cj_fbi_arrests_count_pooled5yr', 2019, '31055', 'all', 189, { period: '2015-2019' })], 0);
      console.log(JSON.stringify([v.out, v.unv.map((x) => x.reason)]))`);
    expect(r[0]).toEqual([]);
    expect(r[1]).toEqual(['no_origin_rule_for_cell', 'no_origin_rule_for_cell']);
  });
  test('the plan is lazy: agency list first, then the all-offense calls, offense calls only for mapped agencies with arrests', () => {
    const r = run(`F._resetState(); F._ST.scope = new Set(['nea_cj_fbi_arrests_homicide_count_pooled5yr']);
      const fam = F.FAMILIES[0]; const items = []; const gen = fam.plan(['county']);
      let n = gen.next(); items.push(n.value.key);
      F._ST.agencies = F.parseAgencies(AG, geo.counties);
      for (let step = gen.next(); !step.done; step = gen.next()) { items.push(step.value.key); if (step.value.kind === 'all') F._ST.totals.set(step.value.ori + '|' + step.value.w, step.value.ori === 'NB0280100' || step.value.ori === 'NB0870100' ? 7 : 0); }
      const off = items.filter((k) => k.startsWith('off|'));
      console.log(JSON.stringify({ first: items[0], all: items.filter((k) => k.startsWith('all|')).length, off: off.length, offOris: [...new Set(off.map((k) => k.split('|')[1]))], shr: items.filter((k) => k.startsWith('shr|')).length }))`);
    expect(r.first).toBe('agencies');
    expect(r.all).toBe(12);        // 6 agencies x 2 windows
    expect(r.offOris).toEqual(['NB0280100', 'NB0870100']);   // mapped to a county and with arrests; the multi-county agency and the zero-arrest ones are not asked
    expect(r.off).toBe(2 * 2 * 21);
    expect(r.shr).toBe(0);         // no SHR series in scope
  });
});

describe('state SHR and hate crime', () => {
  const STATE = `const raw = new Map([['shr|2012', [{ vr: { White: 23, 'Black or African American': 20, Unknown: 0, Asian: 0 }, ve: { 'Hispanic or Latino': 4 }, or: { White: 10, 'Black or African American': 12 }, oe: {} }]],
    ['shr|2022', [{ vr: { White: 20, 'Black or African American': 10 }, ve: {}, or: {}, oe: {} }]],
    ['hate|2012', [{ bias: { 'Anti-Black or African American': 22, 'Anti-White': 13, 'Anti-Hispanic or Latino': 3 }, off: { White: 20, 'Black or African American': 4, Unknown: 0 } }]]]);
  const sidx = F.buildStateIndex(raw); const sst = new Map([['shr|2012', 'ok'], ['shr|2022', 'ok'], ['hate|2012', 'ok'], ['hate|2013', 'missing']]); const slook = F.stateLookup(sidx, sst);
  const srow = (id, year, race, value, ex = null, extra = {}) => ({ id, level: 'state', year, gid: '31', race, value, ex, ...extra });`;
  test('counts, Hispanic ethnicity, rates over the served population, Omaha years hidden by rule', () => {
    const r = run(`${STATE}
      const v = verify(slook, [srow('nea_cj_fbi_shr_homicide_victims_count', 2012, 'all', 43), srow('nea_cj_fbi_shr_homicide_victims_count', 2012, 'hispanic', 4), srow('nea_cj_fbi_shr_homicide_victims_count', 2012, 'black', 20),
        srow('nea_cj_fbi_shr_homicide_victim_rate_per100k', 2012, 'black', Math.round(20 / 86312 * 1e7) / 100, { numerator: 20, denominator: 86312 }), srow('nea_cj_fbi_shr_homicide_victim_rate_per100k', 2012, 'black', 24, { numerator: 20, denominator: 86312 }),
        srow('nea_cj_fbi_shr_homicide_victims_count', 2022, 'all', null, null, { s: 2, why: 'agency_not_reporting' }), srow('nea_cj_fbi_shr_homicide_offenders_count', 2012, 'all', 22),
        srow('nea_cj_fbi_hate_crime_incidents_count', 2012, 'black', 22), srow('nea_cj_fbi_hate_crime_incident_rate_per100k', 2012, 'white', Math.round(13 / 1651149 * 1e7) / 100, { numerator: 13, denominator: 1651149 }),
        srow('nea_cj_fbi_hate_crime_offenders_count', 2012, 'all', 24), srow('nea_cj_fbi_hate_crime_offenders_count', 2012, 'white', 21)], 2);
      console.log(JSON.stringify(v.out.map((x) => [x.id.slice(11), x.race, x.status])))`);
    expect(r).toEqual([['shr_homicide_victims_count', 'all', 'MATCH'], ['shr_homicide_victims_count', 'hispanic', 'MATCH'], ['shr_homicide_victims_count', 'black', 'MATCH'], ['shr_homicide_victim_rate_per100k', 'black', 'TRANSFORM_EXPLAINED'],
      ['shr_homicide_victim_rate_per100k', 'black', 'MISMATCH'], ['shr_homicide_victims_count', 'all', 'SUPPRESSED_BY_POLICY'], ['shr_homicide_offenders_count', 'all', 'MATCH'], ['hate_crime_incidents_count', 'black', 'MATCH'],
      ['hate_crime_incident_rate_per100k', 'white', 'TRANSFORM_EXPLAINED'], ['hate_crime_offenders_count', 'all', 'MATCH'], ['hate_crime_offenders_count', 'white', 'MISMATCH']]);
  });
  test('an unfetched or blocked year is unverifiable', () => {
    const r = run(`${STATE}
      sst.set('hate|2012', 'blocked'); const v = verify(F.stateLookup(sidx, sst), [srow('nea_cj_fbi_hate_crime_incidents_count', 2012, 'black', 22), srow('nea_cj_fbi_hate_crime_incidents_count', 2013, 'black', 1)]);
      console.log(JSON.stringify(v.unv.map((x) => x.reason)))`);
    expect(r).toEqual(['source_blocked', 'cache_miss_offline']);
  });
  test('the state hate-crime rate is built for 2010 onward only (the generator has no population before)', () => {
    const r = run(`const raw = new Map([['hate|2005', [{ bias: { 'Anti-White': 4 }, off: {} }]], ['hate|2011', [{ bias: { 'Anti-White': 4 }, off: {} }]]]); const i = F.buildStateIndex(raw);
      console.log(JSON.stringify([...i.get('nea_cj_fbi_hate_crime_incident_rate_per100k').keys()]))`);
    expect(r).toEqual(['state|31|2011|white']);
  });
});

describe('state covered-population rates', () => {
  const COV = `const flag = 'covered_population_basis;agency_population_coverage_pct=93.11;denominator=PEP_total_population_1829542_x_coverage';
    const body = (race) => ({ 'Arrestee Race': race, 'Offense Category': {}, 'Offense Name': {} });
    const raw = new Map([['all|2010', [body({ White: 60000, 'Black or African American': 20000, Unknown: 3719 })]], ['cov|2010', [{ cov: { Jan: 93.0, Feb: 93.22 } }]]]);
    for (const y of [2010]) for (const id of [11, 12, 30, 50, 55, 60, 70, 90, 150, 152, 153, 154, 155, 157, 158, 159, 160, 220, 230, 260, 290]) raw.set('off|' + id + '|' + y, [body({})]);
    const cidx = F.buildCoveredIndex(raw); const cst = new Map([...raw.keys()].map((k) => [k, 'ok'])); const clook = F.coveredLookup(cidx, cst);`;
  test('the all-offense numerator is re-derived, the coverage factor and the denominator are re-derived from the monthly coverage; a wrong value is a MISMATCH', () => {
    const r = run(`${COV}
      const den = Math.round(1829542 * 93.11 / 100); const id = 'nea_cj_fbi_arrest_rate_per100k_covered_pop';
      const v = verify(clook, [{ id, level: 'state', year: 2010, gid: '31', race: 'all', value: Math.round(83719 / den * 1e6) / 10, ex: { numerator: 83719, denominator: den, quality_flag: flag } },
        { id, level: 'state', year: 2010, gid: '31', race: 'all', value: 5000, ex: { numerator: 83719, denominator: den, quality_flag: flag } }]);
      console.log(JSON.stringify([v.out.map((x) => x.status), cidx.skipped]))`);
    expect(r[0]).toEqual(['TRANSFORM_EXPLAINED', 'MISMATCH']);
    expect(r[1]).toMatchObject({ coverage_checked: 2, coverage_off: 0, denominator_checked: 2, denominator_off: 0 });
  });
  test('a denominator that is not PEP total x coverage is counted, not hidden', () => {
    const r = run(`${COV}
      const id = 'nea_cj_fbi_arrest_rate_per100k_covered_pop';
      verify(clook, [{ id, level: 'state', year: 2010, gid: '31', race: 'all', value: 1, ex: { numerator: 83719, denominator: 1500000, quality_flag: flag } }]);
      console.log(JSON.stringify(cidx.skipped))`);
    expect(r.denominator_off).toBe(1);
  });
});

describe('NIBRS fold series and recipes', () => {
  test('the NIBRS series have no declared pull: every cell is unverifiable no_machine_spec', () => {
    const r = run(`const fam = F.FAMILIES.find((f) => f.name === 'fbi2-nibrs'); const v = verify(fam.lookup(fam.build(new Map()), new Map()), [{ id: 'nea_sj_nibrs_arrests_robbery', level: 'state', year: 2025, gid: '31', race: 'all', value: 100 }]);
      console.log(JSON.stringify([v.out.length, v.unv]))`);
    expect(r[0]).toBe(0);
    expect(r[1]).toEqual([{ id: 'nea_sj_nibrs_arrests_robbery', reason: 'no_machine_spec' }]);
  });
  test('every recipe is valid, key-free, and the NIBRS series (no generator) get none', () => {
    const r = run(`const core = await import(${JSON.stringify(fileUrl(ROOT, 'scripts', 'data-pull', '_shared', 'recipe-core.mjs'))});
      const ids = ['nea_cj_fbi_arrests_count_pooled5yr', 'nea_cj_fbi_arrest_rate_per100k_pooled5yr', 'nea_cj_fbi_arrests_dui_count_pooled5yr', 'nea_cj_fbi_shr_homicide_victims_rate_per100k_pooled5yr', 'nea_cj_fbi_hate_crime_offenders_count_pooled5yr',
        'nea_cj_fbi_shr_homicide_victims_count', 'nea_cj_fbi_hate_crime_incidents_count', 'nea_cj_fbi_arrests_fraud_rate_per100k_covered_pop', 'nea_sj_nibrs_arrests_robbery'];
      const res = ids.map((id) => { const x = F.recipeFor(id, { decimals: 1, origin: { system: 'fbi-cde' } }); return x ? core.validateRecipe({ contract_version: 1, series_id: id, ...x.recipe }).concat(JSON.stringify(x.recipe).match(/[?&](api_?key|key)=|registrationkey=/i) ? ['credential'] : []) : null; });
      console.log(JSON.stringify(res))`);
    expect(r.slice(0, 8).every((x: any) => Array.isArray(x) && x.length === 0)).toBe(true);
    expect(r[8]).toBeNull();
  });
});
