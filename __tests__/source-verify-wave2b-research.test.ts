/**
 * Wave 2B research bulk files: CDC/ATSDR SVI + EJI (research-cdc.mjs), Child Opportunity Index (research-coi.mjs), County Health Rankings and Opportunity Atlas (research-chr.mjs).
 * Offline fixtures only: tiny in-memory csv text, no shards, no network, no API key, no original file. Planted-error tests (alter one served value in a fixture and prove the check flags it).
 * The modules are ES modules, so they run in a child `node`.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const BE = path.join(ROOT, 'scripts', 'audits', 'source-verify', 'lib', 'backends');
const url = (f: string) => 'file:///' + path.join(BE, f).replace(/\\/g, '/');

function run(code: string): any {
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env: { ...process.env, SOURCE_VERIFY_OFFLINE: '1' } });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

/** a recorder that keeps what the sink reports, and a manifest of one series (decimals as the registry declares) */
const SINK = `import * as R from ${JSON.stringify(url('research.mjs'))};
const out = []; const unv = [];
const rec = { cell: (c) => out.push({ id: c.id, status: c.res.status, sub: c.res.sub, served: c.served.value, origin: c.origin && c.origin.value, root: c.diag && c.diag.root_cause, moe: c.res.moe }), unverifiableCell: (c) => unv.push({ id: c.id, reason: c.reason }), noteOrigin: () => {} };
const manifest = new Proxy({}, { get: () => ({ decimals: 0 }) });
const sink = R.makeSink({ rec, manifest });
const row = (o) => ({ level: 'tract', year: '2022', id: 'x', gid: '31001000100', race: 'all', meas: '', value: null, s: 0, why: null, moe: null, ...o });`;

describe('SVI: percentile ranks re-read from the publisher file (x100, -999 = no data)', () => {
  const TXT = 'ST,FIPS,RPL_THEMES,RPL_THEME1,R_PL_THEMES\n31,31001000100,0.5432,0.1,0.25\n31,31001000200,-999,0.9,-999\n31,31001000300,,0.5,\n';
  const go = (served: any[], year = '2022') => run(`${SINK}
import * as C from ${JSON.stringify(url('research-cdc.mjs'))};
const t = C.parseTable(${JSON.stringify(TXT)}, 'FIPS', 11);
for (const s of ${JSON.stringify(served)}) { const d = C.sviOrigin(t, s.id, ${JSON.stringify(year)}, s.gid, 'tract'); if (d.unver) sink.unver(row(s), d.unver); else sink.cell(row({ ...s, year: ${JSON.stringify(year)} }), d.origin, 'fx', d.note || ''); }
console.log(JSON.stringify({ out, unv }));`);

  test('a published fraction served x100 with two decimals is TRANSFORM_EXPLAINED', () => {
    const r = go([{ id: 'nea_env_svi_overall', gid: '31001000100', value: 54.32, s: 0 }]);
    expect(r.out[0].status).toBe('TRANSFORM_EXPLAINED'); expect(r.out[0].origin).toBeCloseTo(54.32, 9);
  });
  test('planted error: a rank off by one point is a MISMATCH', () => {
    const ok = go([{ id: 'nea_env_svi_overall', gid: '31001000100', value: 54.32 }]).out[0];
    const bad = go([{ id: 'nea_env_svi_overall', gid: '31001000100', value: 55.32 }]).out[0];
    expect(ok.status).toBe('TRANSFORM_EXPLAINED'); expect(bad.status).toBe('MISMATCH');
  });
  test('-999 is no data: a served number is a MISMATCH, a served null is NULL_CONFIRMED; blank = no value', () => {
    const r = go([{ id: 'nea_env_svi_overall', gid: '31001000200', value: 50 }, { id: 'nea_env_svi_overall', gid: '31001000200', value: null }, { id: 'nea_env_svi_overall', gid: '31001000300', value: null }]);
    expect(r.out.map((x: any) => x.status)).toEqual(['MISMATCH', 'NULL_CONFIRMED', 'NULL_CONFIRMED']); expect(r.out[0].sub).toBe('origin_is_sentinel_served_has_value');
  });
  test('the 2010 release spells the column R_PL_*; a geography missing from the file is not invented', () => {
    const r = go([{ id: 'nea_env_svi_overall', gid: '31001000100', value: 25 }, { id: 'nea_env_svi_overall', gid: '31999999999', value: 25 }], '2010');
    expect(r.out[0].status).toBe('TRANSFORM_EXPLAINED'); expect(r.out[1].status).toBe('MISMATCH'); expect(r.out[1].sub).toBe('value_without_origin_estimate');
  });
  test('a series outside the documented columns is not verified (no_origin_rule_for_cell)', () => {
    const r = go([{ id: 'nea_env_svi_unknown_theme', gid: '31001000100', value: 1 }]);
    expect(r.unv[0].reason).toBe('no_origin_rule_for_cell'); expect(r.out.length).toBe(0);
  });
});

describe('EJI: module / domain / indicator rules by release', () => {
  const TXT = 'GEOID,RPL_EJI,RPL_EBM,RPL_CBM,EPL_NPL,E_NPL,E_IMPWTR,E_OZONE\n31001000100,0.5,0.25,0.75,0.9,12.34,0.5,3.2\n31001000200,-999,0.1,0.1,-999,-999,0.2,1\n';
  const go = (served: any[], year = '2024') => run(`${SINK}
import * as C from ${JSON.stringify(url('research-cdc.mjs'))};
const t = C.parseTable(${JSON.stringify(TXT)}, 'GEOID', 11);
for (const s of ${JSON.stringify(served)}) { const d = C.ejiOrigin(t, s.id, ${JSON.stringify(year)}, s.gid); if (d.unver) sink.unver(row(s), d.unver); else sink.cell(row({ ...s, year: ${JSON.stringify(year)} }), d.origin, 'fx', d.note || ''); }
console.log(JSON.stringify({ out, unv }));`);

  test('rank columns x100, indicator values as published, watershed fraction x100', () => {
    const r = go([{ id: 'nea_env_eji_overall', gid: '31001000100', value: 50 }, { id: 'nea_env_eji_rank_near_superfund', gid: '31001000100', value: 90 }, { id: 'nea_env_eji_value_near_superfund', gid: '31001000100', value: 12.34 },
      { id: 'nea_env_eji_value_impaired_watershed', gid: '31001000100', value: 50 }, { id: 'nea_env_eji_value_ozone_days', gid: '31001000100', value: 3.2 }]);
    expect(r.out.map((x: any) => x.status)).toEqual(['TRANSFORM_EXPLAINED', 'TRANSFORM_EXPLAINED', 'MATCH', 'TRANSFORM_EXPLAINED', 'MATCH']);
  });
  test('planted error: a value that is the fraction instead of the percent is flagged', () => {
    const r = go([{ id: 'nea_env_eji_value_impaired_watershed', gid: '31001000100', value: 0.5 }]);
    expect(r.out[0].status).toBe('MISMATCH'); expect(r.out[0].sub).toBe('served_is_one_hundredth_of_origin');
  });
  test('the 2022 release has no climate module and no indicator columns: those ids are not verified for 2022', () => {
    const r = go([{ id: 'nea_env_eji_climate_burden', gid: '31001000100', value: 75 }, { id: 'nea_env_eji_rank_near_superfund', gid: '31001000100', value: 90 }, { id: 'nea_env_eji_env_burden', gid: '31001000100', value: 25 }], '2022');
    expect(r.unv.map((x: any) => x.id)).toEqual(['nea_env_eji_climate_burden', 'nea_env_eji_rank_near_superfund']); expect(r.out[0].status).toBe('TRANSFORM_EXPLAINED');
  });
  test('-999 means no data', () => {
    const r = go([{ id: 'nea_env_eji_overall', gid: '31001000200', value: 40 }, { id: 'nea_env_eji_value_near_superfund', gid: '31001000200', value: null }]);
    expect(r.out.map((x: any) => x.status)).toEqual(['MISMATCH', 'NULL_CONFIRMED']);
  });
});

describe('COI: ZIP-code columns of the original zips', () => {
  const ROWS = { '68104|2024': { z_SE_EO_stt: '-0.375677508931778', r_HE_EP_nat: '90', c5_SE_EI_stt: 'Very Low', c5_HE_HE_stt: 'High', r_HE_nat: '62' }, '68104|2013': { z_SE_EO_stt: '' } };
  const go = (served: any[]) => run(`${SINK}
import * as C from ${JSON.stringify(url('research-coi.mjs'))};
for (const s of ${JSON.stringify(served)}) { const d = C.coiOrigin(${JSON.stringify(ROWS)}, s.id, s.gid, s.year); if (d.unver) sink.unver(row(s), d.unver); else sink.cell(row({ ...s, level: 'zcta' }), d.origin, d.request, d.note || ''); }
console.log(JSON.stringify({ out, unv }));`);

  test('z-score, score and level-label cells are matched to the dictionary columns', () => {
    const r = go([{ id: 'coi30_employment_opp_zcta', gid: '68104', year: '2024', value: -0.375677508931778 }, { id: 'coi30_he_env_quality', gid: '68104', year: '2024', value: 90 },
      { id: 'coi30_income_quintile_zcta', gid: '68104', year: '2024', value: 1 }, { id: 'coi30_health_environment_quintile_zcta', gid: '68104', year: '2024', value: 4 }, { id: 'coi30_he_overall', gid: '68104', year: '2024', value: 62 }]);
    expect(r.out.map((x: any) => x.status)).toEqual(['MATCH', 'MATCH', 'TRANSFORM_EXPLAINED', 'TRANSFORM_EXPLAINED', 'MATCH']);
  });
  test('planted error: a z-score or a level that differs from the origin is a MISMATCH', () => {
    const r = go([{ id: 'coi30_employment_opp_zcta', gid: '68104', year: '2024', value: -0.4567 }, { id: 'coi30_income_quintile_zcta', gid: '68104', year: '2024', value: 2 }, { id: 'coi30_he_env_quality', gid: '68104', year: '2024', value: 91 }]);
    expect(r.out.map((x: any) => x.status)).toEqual(['MISMATCH', 'MISMATCH', 'MISMATCH']);
  });
  test('a ZIP-year the file lacks, or a blank cell, gives the served value no origin', () => {
    const r = go([{ id: 'coi30_employment_opp_zcta', gid: '68104', year: '2013', value: 0.1 }, { id: 'coi30_employment_opp_zcta', gid: '69999', year: '2024', value: 0.1 }]);
    expect(r.out.map((x: any) => x.sub)).toEqual(['value_without_origin_estimate', 'value_without_origin_estimate']);
  });
  test('a value served for a year the ZIP has no observation in is a MISMATCH whose root cause names the year it really belongs to', () => {
    const r = run(`import * as C from ${JSON.stringify(url('research-coi.mjs'))};
const rows = { '69160|2013': { z_HE_HE_stt: '-1.53033405195263' }, '69160|2012': { z_HE_HE_stt: '-1.6' } };
console.log(JSON.stringify(C.coiOrigin(rows, 'coi30_health_environment_zcta', '69160', '2024', -1.5303)));`);
    expect(r.origin.found).toBe(false); expect(r.note).toBe('value_is_the_2013_observation_served_as_2024');
  });
  test('an id without a documented column is not verified', () => { expect(go([{ id: 'coi30_mystery', gid: '68104', year: '2024', value: 1 }]).unv[0].reason).toBe('no_origin_rule_for_cell'); });
});

describe('CHR: pooled windows, flags, trends and the 2025 race rows', () => {
  const CODES = 'statecode,countycode,fipscode,v001_rawvalue,v001_flag,v001_race_black,v001_race_black_flag,v001_race_black_cilow,v001_race_black_cihigh,v147_rawvalue,v024_rawvalue,v024_race_white,v024_race_white_cilow,v024_race_white_cihigh';
  const HDR = 'State FIPS Code,County FIPS Code,5-digit FIPS Code,Premature Death raw value,Premature Death flag,Premature Death (Black),Premature Death flag (Black),a,b,Life Expectancy raw value,Children in Poverty raw value,Children in Poverty (White),c,d';
  const A = [HDR, CODES, '00,000,00000,7000,,9000,,8000,10000,79,0.2,0.2,0.1,0.3', '31,000,31000,6000,,"10,000",1,8000,12000,80.5,0.15,0.1,0.05,0.15', '31,001,31001,6500,,,,,,81.2,0.12,0.38053,0.3,0.46', '31,003,31003,6400,,7000,2,,,82,0.11,,,'].join('\n') + '\n';
  const WIN = { '2020': { v001: '2016-2018', v147: '2016-2018' }, '2021': { v001: '2017-2019', v147: '2016-2018' } };
  const go = (served: any[], extra = '', A_TEXT = A) => run(`${SINK}
import * as C from ${JSON.stringify(url('research-chr.mjs'))};
const A = C.parseAnalytic(${JSON.stringify(A_TEXT)});
const rel = { 2020: A, 2021: { names: A.names, rows: A.rows.map((r) => r.map((x, i) => (A.names[i] === 'v147_rawvalue' && r[1] === '001' ? '81.9' : x))) } };
const skipped = []; const hist = C.buildHistory(rel, ${JSON.stringify(WIN)}, skipped);
const trends = C.buildTrends([['2005-2007', 'Premature death', '001', '10', '', '7,705.20', '', '', ''], ['2008', 'Alcohol-impaired driving deaths', '001', '3', '12', '0.2', '', '', ''], ['2009', 'Alcohol-impaired driving deaths', '003', '', '', '0.25', '', '', '']]);
const t25 = C.health2025({ releases: { 2025: A } });
${extra}
for (const s of ${JSON.stringify(served)}) { const d = s.id.startsWith('nea_health') ? C.healthOrigin(row(s), t25) : C.vitalOrigin(row(s), hist, trends); if (d.unver) sink.unver(row(s), d.unver); else sink.cell(row(s), d.origin, d.request, d.note || ''); }
console.log(JSON.stringify({ out, unv, skipped, keys: [...hist.keys()].sort() }));`);

  test('the Nebraska rows are kept, the code row names the columns, a later release replaces an earlier one for the same window', () => {
    const r = go([{ id: 'nea_vital_chr_life_expectancy', level: 'county', gid: '31001', year: '2018', value: 81.9, race: 'all' }, { id: 'nea_vital_chr_life_expectancy', level: 'county', gid: '31001', year: '2018', value: 81.2, race: 'all' }]);
    expect(r.out.map((x: any) => x.status)).toEqual(['MATCH', 'MISMATCH']);   // release 2021 (81.9) replaced release 2020 (81.2) for the window ending 2018
    expect(r.keys).toContain('nea_vital_chr_life_expectancy|31001|2018|all');
    expect(r.keys.some((k: string) => k.startsWith('nea_vital_chr_life_expectancy|31|'))).toBe(true);   // the state row (county code 000) is gid 31
    const lat = go([{ id: 'nea_vital_chr_premature_death_trend', level: 'county', gid: '31003', year: '2019', value: null, race: 'black', s: 2, why: 'suppressed_by_source' }]);
    expect(lat.out[0].status).toBe('SUPPRESSED_BY_POLICY');   // flag 2 = suppressed by the source: the file still carries a value, the site hides it by rule
  });
  test('planted error: a pooled rate off by one is a MISMATCH', () => {
    const ok = go([{ id: 'nea_vital_chr_life_expectancy', level: 'county', gid: '31001', year: '2018', value: 81.9, race: 'all' }]).out[0];
    const bad = go([{ id: 'nea_vital_chr_life_expectancy', level: 'county', gid: '31001', year: '2018', value: 82.9, race: 'all' }]).out[0];
    expect(ok.status).toBe('MATCH'); expect(bad.status).toBe('MISMATCH');
  });
  test('flag 1 keeps the value (unreliable) and thousands commas are read', () => {
    const r = go([{ id: 'nea_vital_chr_premature_death_trend', level: 'state', gid: '31', year: '2018', value: 10000, race: 'black' }]);
    expect(r.out[0].status).toBe('MATCH');
  });
  test('the scale guard drops a release whose units changed (county median outside the plausible range)', () => {
    const B = A.replace('80.5,0.15', '8050,0.15').replace('81.2,0.12', '8120,0.12').replace(',82,0.11', ',8200,0.11');
    const r = go([{ id: 'nea_vital_chr_life_expectancy', level: 'county', gid: '31001', year: '2018', value: 81.2, race: 'all' }], '', B);
    expect(r.skipped.some((x: string) => /2020:v147:scale_guard/.test(x))).toBe(true); expect(r.out[0].status).toBe('MISMATCH'); expect(r.out[0].sub).toBe('value_without_origin_estimate');
  });
  test('trends file: all-race premature death and the alcohol share (numerator / denominator x 100)', () => {
    const r = go([{ id: 'nea_vital_chr_premature_death_trend', level: 'county', gid: '31001', year: '2007', value: 7705.2, race: 'all' }, { id: 'nea_vital_chr_alcohol_impaired_driving_deaths_pct', level: 'county', gid: '31001', year: '2008', value: 25, race: 'all' },
      { id: 'nea_vital_chr_alcohol_impaired_driving_deaths_pct', level: 'county', gid: '31003', year: '2009', value: 25, race: 'all' }, { id: 'nea_vital_chr_alcohol_impaired_driving_deaths_pct', level: 'county', gid: '31001', year: '2008', value: 20, race: 'all' }]);
    expect(r.out.map((x: any) => x.status)).toEqual(['MATCH', 'TRANSFORM_EXPLAINED', 'TRANSFORM_EXPLAINED', 'MISMATCH']);
  });
  test('2025 race rows: percent fractions x100, margin = half the interval width x100, place cells are not published by CHR', () => {
    const r = go([{ id: 'nea_health_chr_children_in_poverty', level: 'county', gid: '31001', year: '2025', value: 38.053, race: 'white', moe: 8 }, { id: 'nea_health_chr_children_in_poverty', level: 'county', gid: '31001', year: '2025', value: 40.053, race: 'white' },
      { id: 'nea_health_chr_children_in_poverty', level: 'place', gid: 'City:Abie', year: '2025', value: null, s: 2, why: 'county_estimate_shown_as_place_value_chr_publishes_no_place_data', race: 'white' }]);
    expect(r.out.map((x: any) => x.status)).toEqual(['TRANSFORM_EXPLAINED', 'MISMATCH', 'NULL_CONFIRMED']); expect(r.out[0].moe).toBe('match');
  });
});

describe('Opportunity Atlas: rule-hidden cells are reproduced, not counted as verified', () => {
  const TXT = 'state,county,jail_pooled_pooled_p25,jail_pooled_pooled_p25_se,pooled_pooled_count,jail_black_pooled_p25,jail_black_pooled_p25_se,black_pooled_count\n31,1,0.0123,0.004,5000,-0.01,0.02,300\n31,3,0.05,0.02,40,,,\n';
  const go = (served: any[]) => run(`${SINK}
import * as C from ${JSON.stringify(url('research-chr.mjs'))};
const oa = C.parseOa(${JSON.stringify(TXT)});
for (const s of ${JSON.stringify(served)}) { const d = C.oaOrigin(row({ id: 'nea_cj_oa_incarceration_rate_p25_pct', level: 'county', ...s }), oa); if (d.unver) sink.unver(row(s), d.unver); else sink.cell(row({ id: 'nea_cj_oa_incarceration_rate_p25_pct', level: 'county', ...s }), d.origin, d.request, d.note || ''); }
console.log(JSON.stringify({ out, unv }));`);
  test('rate x100 matches; planted error is flagged; a negative estimate and a small cell are hidden by the documented rules', () => {
    const r = go([{ gid: '31001', race: 'all', value: 1.23 }, { gid: '31001', race: 'all', value: 1.5 }, { gid: '31001', race: 'black', value: null, s: 2, why: 'high_moe' }, { gid: '31003', race: 'all', value: null, s: 2, why: 'low_n' }, { gid: '31003', race: 'black', value: null, s: 2, why: 'api_no_estimate' }]);
    expect(r.out.map((x: any) => x.status)).toEqual(['TRANSFORM_EXPLAINED', 'MISMATCH', 'SUPPRESSED_BY_POLICY', 'SUPPRESSED_BY_POLICY', 'NULL_CONFIRMED']);
    expect(r.out[2].sub).toBe('rule_reproduced');
  });
});
