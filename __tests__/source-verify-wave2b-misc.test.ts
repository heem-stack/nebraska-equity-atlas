/**
 * Wave 2B "misc" backend (scripts/audits/source-verify/lib/backends/misc*.mjs): FEMA OpenFEMA, NOAA nClimDiv + Storm Events, U.S. Drought Monitor, FEMA NRI, SSA, HUD, USDA ERS / NASS.
 * Tiny in-memory fixtures only: no shards, no network, no API key, no downloaded file. Every family has a planted-error test (a changed served value is flagged MISMATCH while the unchanged one passes).
 * The modules are ES modules, so they run in a child `node`.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const BE = path.join(ROOT, 'scripts', 'audits', 'source-verify', 'lib', 'backends');
const url = (f: string) => 'file:///' + path.join(BE, f).replace(/\\/g, '/');
const libUrl = (f: string) => 'file:///' + path.join(ROOT, 'scripts', 'audits', 'source-verify', 'lib', f).replace(/\\/g, '/');

function run(code: string): any {
  const prelude = `import * as FEMA from ${JSON.stringify(url('misc-fema.mjs'))};
import * as NOAA from ${JSON.stringify(url('misc-noaa.mjs'))};
import * as USDM from ${JSON.stringify(url('misc-usdm.mjs'))};
import * as NRI from ${JSON.stringify(url('misc-nri.mjs'))};
import * as SSA from ${JSON.stringify(url('misc-ssa.mjs'))};
import * as HUD from ${JSON.stringify(url('misc-hud.mjs'))};
import * as USDA from ${JSON.stringify(url('misc-usda.mjs'))};
import * as X from ${JSON.stringify(url('misc-xlsx.mjs'))};
import { compareCell } from ${JSON.stringify(libUrl('compare.mjs'))};
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import zlib from 'node:zlib';
const cmp = (value, origin, decimals = 0) => compareCell({ served: { value, suppressed: false, reason: null, decimals }, origin, backend: 'misc' }).status;`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `${prelude}\n${code}`], { encoding: 'utf8', env: { ...process.env, SOURCE_VERIFY_OFFLINE: '1' } });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

describe('FEMA OpenFEMA rules', () => {
  const FAKE = `const decl = new Map([['31001|2019|all', new Set(['DR-4420-NE', 'EM-3500-NE'])], ['31001|2019|flood', new Set(['DR-4420-NE'])]]);
    const claims = { county: new Map([['31001|2019', [3, 1250.456]]]), zcta: new Map(), tract: new Map() };
    const pen = new Map([['31001', { f: '31001', t: 1000, c: 12, ts: 80, cs: 20 }]]);
    const src = { declIndex: async () => ({ status: 'ok', m: decl }), claimIndex: async () => ({ status: 'ok', m: claims }), iaIndex: async () => ({ status: 'ok', m: { county: new Map([['31001|2019', [40, 5000.5]]]), zcta: new Map(), tract: new Map() } }), penIndex: async () => ({ status: 'ok', m: pen }) };
    const d = (id, level, gid, year) => FEMA.deriveFemaCell({ r: { id, level, gid, year }, src });`;
  test('declaration counts, claims, payments, penetration and IA come from the origin index; a changed served value is a MISMATCH', () => {
    const r = run(`${FAKE}
      const a = await d('nea_env_fema_declarations_all', 'county', '31001', '2019'); const f = await d('nea_env_fema_declarations_flood', 'county', '31001', '2019'); const s = await d('nea_env_fema_declarations_storm', 'county', '31001', '2019');
      const c = await d('nea_env_nfip_claims', 'county', '31001', '2019'); const p = await d('nea_env_nfip_paid', 'county', '31001', '2019'); const pn = await d('nea_env_nfip_penetration', 'county', '31001', '2026'); const ps = await d('nea_env_nfip_penetration_sfha', 'county', '31001', '2026');
      const ia = await d('nea_env_fema_ia_registrations', 'county', '31001', '2019'); const none = await d('nea_env_nfip_claims', 'county', '31003', '2019');
      console.log(JSON.stringify({ a: a.origin.value, f: f.origin.value, s: s.origin.value, c: c.origin.value, p: p.origin.value, pn: pn.origin.value, ps: ps.origin.value, ia: ia.origin.value, none: none.origin.found,
        ok: cmp(2, a.origin), bad: cmp(3, a.origin), okp: cmp(1250.46, p.origin), badp: cmp(1250.47 + 1, p.origin), okpn: cmp(0.012, pn.origin, 6), badpn: cmp(0.021, pn.origin, 6), noneBad: cmp(4, none.origin) }))`);
    expect(r).toMatchObject({ a: 2, f: 1, s: 0, c: 3, p: 1250.46, pn: 0.012, ps: 0.25, ia: 40, none: false });
    expect(r.ok).toBe('TRANSFORM_EXPLAINED'); expect(r.bad).toBe('MISMATCH'); expect(r.okp).toBe('TRANSFORM_EXPLAINED'); expect(r.badp).toBe('MISMATCH');
    expect(r.okpn).toBe('TRANSFORM_EXPLAINED'); expect(r.badpn).toBe('MISMATCH'); expect(r.noneBad).toBe('MISMATCH');
  });
});

describe('NOAA nClimDiv and Storm Events', () => {
  test('nClimDiv county file: fixed-width Nebraska rows, monthly values, missing months leave the year without a value', () => {
    const r = run(`const row = (cty, el, y, v) => '25' + cty + el + y + ' ' + v.map((x) => x.toFixed(2).padStart(7)).join('');
      const t = [row('001', '02', '1990', Array(12).fill(50)), row('001', '02', '1991', [...Array(11).fill(50), -99.9]), '01001' + '02' + '1990' + ' ' + Array(12).fill('99.00').join(' '), row('003', '01', '1990', Array(12).fill(2))].join('\\n');
      const tm = NOAA.parseClimdiv(t, 'tmpccy'); const pc = NOAA.parseClimdiv(t, 'pcpncy');
      console.log(JSON.stringify({ keys: Object.keys(tm), pc: Object.keys(pc), v: tm['31001|1990'].length, miss: tm['31001|1991'][11] }))`);
    expect(r.keys).toEqual(['31001|1990', '31001|1991']); expect(r.pc).toEqual(['31003|1990']); expect(r.v).toBe(12); expect(r.miss).toBe(-99.9);
  });
  test('derived climate values and a planted error', () => {
    const r = run(`const v = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120];
      const src = { build: async () => ({ status: 'ok', files: [{ name: 'climdiv-tmpccy-v1.0.0-20261207' }, { name: 'climdiv-pcpncy-v1.0.0-20261207' }, { name: 'climdiv-tmaxcy-v1.0.0-20261207' }], data: { tmpccy: { '31001|1990': v }, pcpncy: { '31001|1990': v }, tmaxcy: { '31001|1990': v } } }) };
      const d = (id) => NOAA.deriveNoaaCell({ r: { id, level: 'county', gid: '31001', year: '1990' }, src });
      const t = await d('nea_env_climate_temp_annual'); const p = await d('nea_env_climate_precip_annual'); const x = await d('nea_env_climate_summer_tmax');
      console.log(JSON.stringify({ t: t.origin.value, p: p.origin.value, x: x.origin.value, ok: cmp(65, t.origin, 3), bad: cmp(65.5, t.origin, 3) }))`);
    expect(r.t).toBe(65); expect(r.p).toBe(780); expect(r.x).toBe(70); expect(r.ok).toBe('TRANSFORM_EXPLAINED'); expect(r.bad).toBe('MISMATCH');
  });
  test('Storm Events: county-type Nebraska rows, one count per EVENT_ID, K/M/B damage, quoted line breaks do not split a record', () => {
    const r = run(`const H = 'BEGIN_YEARMONTH,EVENT_ID,STATE,STATE_FIPS,YEAR,EVENT_TYPE,CZ_TYPE,CZ_FIPS,INJURIES_DIRECT,DEATHS_DIRECT,DAMAGE_PROPERTY,DAMAGE_CROPS,EVENT_NARRATIVE';
      const t = [H,
        '199805,1,"NEBRASKA",31,1998,"Tornado","C",1,2,1,"10.00K","0.00K","a narrative',
        'with a line break, and a comma"',
        '199805,2,"NEBRASKA",31,1998,"Hail","C",1,0,0,"1.50M","2.00K","x"',
        '199805,2,"NEBRASKA",31,1998,"Hail","C",1,0,0,"1.50M","2.00K","duplicate event id"',
        '199805,3,"NEBRASKA",31,1998,"Tstm Wind","C",1,0,0,"","","x"',
        '199805,4,"NEBRASKA",31,1998,"Flash Flood","C",3,0,0,"0.00K","1.00B","x"',
        '199805,5,"NEBRASKA",31,1998,"Winter Storm","Z",9,0,0,"5.00K","0.00K","zone event"',
        '199805,6,"IOWA",19,1998,"Tornado","C",1,0,0,"0.00K","0.00K","other state"'].join('\\n');
      const agg = new Map(); const stats = { rows: 0, zone: 0, dup: 0 }; NOAA.aggStorm(t, agg, new Set(), stats);
      console.log(JSON.stringify({ a: agg.get('31001|1998'), b: agg.get('31003|1998'), stats, keys: [...agg.keys()] }))`);
    expect(r.a).toEqual([1, 1, 1, 0, 3, 10000 + 1500000 + 2000]); expect(r.b).toEqual([0, 0, 0, 1, 0, 1e9]); expect(r.stats).toEqual({ rows: 4, zone: 1, dup: 1 }); expect(r.keys).toEqual(['31001|1998', '31003|1998']);
  });
  test('storm cell: a county-year without any event is a true 0; a planted change is a MISMATCH', () => {
    const r = run(`const src = { build: async () => ({ status: 'ok', years: [1998], data: { '31001|1998': [1, 1, 1, 0, 3, 1512000] } }) };
      const d = (id, gid) => NOAA.deriveNoaaCell({ r: { id, level: 'county', gid, year: '1998' }, src });
      const t = await d('nea_env_storm_tornadoes', '31001'); const z = await d('nea_env_storm_tornadoes', '31005'); const dm = await d('nea_env_storm_damage', '31001'); const y = await NOAA.deriveNoaaCell({ r: { id: 'nea_env_storm_hail', level: 'county', gid: '31001', year: '1980' }, src });
      console.log(JSON.stringify({ t: t.origin.value, z: z.origin.value, dm: dm.origin.value, ok: cmp(0, z.origin), bad: cmp(1, z.origin), badd: cmp(1512001, dm.origin), y }))`);
    expect(r).toMatchObject({ t: 1, z: 0, dm: 1512000, ok: 'TRANSFORM_EXPLAINED', bad: 'MISMATCH', badd: 'MISMATCH' }); expect(r.y.unver).toBe('origin_not_published');
  });
  test('the directory listing selects the newest compile of every year and element', () => {
    const r = run(`const html = ['climdiv-tmpccy-v1.0.0-20261107', 'climdiv-tmpccy-v1.0.0-20261207', 'StormEvents_details-ftp_v1.0_d2006_c20260323.csv.gz', 'StormEvents_details-ftp_v1.0_d2006_c20261119.csv.gz', 'StormEvents_locations-ftp_v1.0_d2006_c20261119.csv.gz'].map((n) => '<a href="' + n + '">x</a>').join('');
      console.log(JSON.stringify(NOAA.parseListing(html)))`);
    expect(r.clim.tmpccy).toBe('climdiv-tmpccy-v1.0.0-20261207'); expect(r.best['2006']).toBe('StormEvents_details-ftp_v1.0_d2006_c20261119.csv.gz');
  });
});

describe('U.S. Drought Monitor', () => {
  test('weekly maps of the year give the mean D1, mean D3 and the count over 50 percent; a map that arrived after the pull is diagnosed, never excused', () => {
    const r = run(`const csv = 'FIPS,MapDate,D1,D3\\n' + ['31001,20190101,60,10', '31001,20190108,40,0', '31001,20190115,80,30', '31001,20181225,99,99'].join('\\n');
      const m = USDM.parseUsdm(csv, 2019); const src = { year: async () => ({ status: 'ok', m }) };
      const d = (id, value) => USDM.deriveUsdmCell({ r: { id, level: 'county', gid: '31001', year: '2019', value }, src });
      const a = await d('nea_env_drought_d1_area_mean', 60); const b = await d('nea_env_drought_d3_area_mean', 13.333); const c = await d('nea_env_drought_weeks_over_half', 2);
      const late = await d('nea_env_drought_d1_area_mean', 50);
      console.log(JSON.stringify({ n: m.get('31001|2019').length, a: a.origin.value, b: b.origin.value, c: c.origin.value, ok: cmp(60, a.origin, 3), bad: cmp(61, a.origin, 3), okc: cmp(2, c.origin), badc: cmp(3, c.origin), late: late.why, lateStatus: cmp(50, late.origin, 3) }))`);
    expect(r.n).toBe(3); expect(r.a).toBe(60); expect(r.b).toBeCloseTo(13.3333, 3); expect(r.c).toBe(2);
    expect(r.ok).toBe('TRANSFORM_EXPLAINED'); expect(r.bad).toBe('MISMATCH'); expect(r.okc).toBe('TRANSFORM_EXPLAINED'); expect(r.badc).toBe('MISMATCH');
    expect(r.late).toBe('origin_has_1_newer_weekly_map_after_pull'); expect(r.lateStatus).toBe('MISMATCH');
  });
});

describe('FEMA National Risk Index', () => {
  test('a score is a value only with a risk rating; placeholders are not values; a planted change is a MISMATCH', () => {
    const r = run(`const m = new Map([['31001', { RISK_SCORE: 64.3, RISK_RATNG: 'Relatively High', WFIR_EALT: 0, WFIR_EALR: 'No Expected Annual Losses', WFIR_RISKS: 0, WFIR_RISKR: 'No Rating', DRGT_RISKS: 0, DRGT_RISKR: 'Relatively Low', LNDS_EALT: 0, LNDS_EALR: 'Not Applicable' }]]);
      const src = { level: async () => ({ status: 'ok', m }) };
      const d = (id) => NRI.deriveNriCell({ r: { id, level: 'county', gid: '31001', year: '2025' }, src });
      const a = await d('nea_env_nri_risk_score'); const w = await d('nea_env_nri_wildfire_eal'); const wr = await d('nea_env_nri_wildfire_risk'); const dr = await d('nea_env_nri_drought_risk'); const l = await d('nea_env_nri_landslide_eal');
      console.log(JSON.stringify({ a: a.origin.value, w: w.origin.value, wr: wr.origin.found, dr: dr.origin.found, drw: dr.why, l: l.origin.found, ok: cmp(64.3, a.origin, 1), bad: cmp(64.4, a.origin, 1), zeroOk: cmp(0, w.origin), served: cmp(12, wr.origin) }))`);
    expect(r).toMatchObject({ a: 64.3, w: 0, wr: false, dr: false, drw: 'origin_zero_risk_score_placeholder', l: false, ok: 'MATCH', bad: 'MISMATCH', zeroOk: 'MATCH', served: 'MISMATCH' });
  });
  test('field table: composite and per-hazard fields', () => {
    const r = run(`console.log(JSON.stringify([NRI.NRI_FIELDS.nea_env_nri_eal_total, NRI.NRI_FIELDS.nea_env_nri_riverine_flooding_risk, NRI.NRI_FIELDS.nea_env_nri_ice_storm_eal, Object.keys(NRI.NRI_FIELDS).length]))`);
    expect(r[0]).toEqual({ f: 'EAL_VALT', rf: 'EAL_RATNG' }); expect(r[1]).toEqual({ f: 'IFLD_RISKS', rf: 'IFLD_RISKR', hazScore: true }); expect(r[2]).toEqual({ f: 'ISTM_EALT', rf: 'ISTM_EALR' }); expect(r[3]).toBe(30);
  });
});

describe('SSA statistical compendium', () => {
  test('html editions: county names (including the "Hitchock" misprint), footnote letters and withheld cells', () => {
    const r = run(`const rows = (n) => Array.from({ length: n }, (_, i) => '<tr><td>filler</td></tr>').join('');
      const html = '<table>' + rows(60) + '<tr><td>Nebraska c</td><td>21,054</td><td>2,453</td><td>18,601</td><td>3,373</td><td>13,454</td><td>4,227</td><td>8,539</td><td>$7,224</td></tr><tr><td>Adams</td><td>399</td><td>39</td><td>360</td><td>74</td><td>256</td><td>69</td><td>164</td><td>129</td></tr><tr><td>Hitchock</td><td>11</td><td>a</td><td>a</td><td>(1)</td><td>a</td><td>a</td><td>a</td><td>3</td></tr></table>';
      const t = SSA.parseSsiHtml(html);
      console.log(JSON.stringify({ state: t.state, adams: t.counties['31001'], hitch: t.counties['31087'], n: Object.keys(t.counties).length, fips: [SSA.FIPS_BY_NAME.size, SSA.FIPS_BY_NAME.get('york'), SSA.FIPS_BY_NAME.get('keyapaha'), SSA.FIPS_BY_NAME.get('mcpherson')] }))`);
    expect(r.state[0]).toBe(21054); expect(r.state[7]).toBe(7224); expect(r.adams[0]).toBe(399); expect(r.hitch).toEqual([11, null, null, null, null, null, null, 3]); expect(r.n).toBe(2);
    expect(r.fips).toEqual([94, '31185', '31103', '31117']);
  });
  test('derived cells (count, share, ratio) and planted errors; a withheld origin cell under a served value is a MISMATCH', () => {
    const r = run(`const o4 = { state: [378332, 0, 0, 0, 0, 0, 37084, 246, 5649], counties: { '31001': [7050, 0, 0, 0, 0, 0, 800, 5, 85], '31003': [1615, 0, 0, 0, 0, 0, null, 0, 15] } };
      const o5 = { state: [709432, 0, 0, 0, 0, 0, 55076], counties: {} };
      const ssi = { state: [28077, 2552, 25525, 4106, 17890, 6081, 9757, 19995], counties: { '31001': [517, 34, 483, 72, 356, 89, 219, 374] } };
      const D = { oasdi4: { 2024: o4 }, oasdi5: { 2024: o5 }, ssi: { 2024: ssi }, zip: { 2024: { zips: { '68620': [[715, 560, 45]], '68623': [[80, 55, 15]], '99999': [[10, 5, 1], [10, 5, 1]] } } } };
      const src = { get: () => ({ data: D }), acs: new Map(), rec: null };
      const d = (id, level, gid) => SSA.deriveSsaCell({ r: { id, level, gid, year: '2024' }, src });
      const w = await d('dd.ssa.oasdi_disabled_workers', 'county', '31001'); const sh = await d('dd.ssa.oasdi_disabled_worker_share', 'county', '31001'); const wz = await d('dd.ssa.oasdi_disabled_workers', 'county', '31003');
      const avg = await d('dd.ssa.oasdi_disabled_worker_avg_benefit', 'state', '31'); const pay = await d('dd.ssa.ssi_avg_monthly_payment', 'state', '31'); const zp = await d('dd.ssa.oasdi_zip_disabled_workers', 'zcta', '68620'); const zs = await d('dd.ssa.oasdi_zip_disabled_worker_share', 'zcta', '68623'); const dup = await d('dd.ssa.oasdi_zip_disabled_workers', 'zcta', '99999');
      console.log(JSON.stringify({ w: w.origin.value, sh: sh.origin.value, wz: wz.origin.found, avg: avg.origin.value, pay: pay.origin.value, zp: zp.origin.value, zs: zs.origin.value, dup: dup.unver,
        ok: cmp(800, w.origin), bad: cmp(805, w.origin), oksh: cmp(11.3475, sh.origin, 4), badsh: cmp(11.9, sh.origin, 4), withheldBad: cmp(30, wz.origin), okzs: cmp(18.75, zs.origin, 4), badzp: cmp(716, zp.origin) }))`);
    expect(r.w).toBe(800); expect(r.sh).toBeCloseTo(11.3475, 3); expect(r.wz).toBe(false); expect(r.avg).toBeCloseTo(55076000 / 37084, 6); expect(r.pay).toBeCloseTo(19995000 / 28077, 6); expect(r.zp).toBe(45); expect(r.zs).toBeCloseTo(18.75, 6); expect(r.dup).toBe('no_origin_rule_for_cell');
    expect(r.ok).toBe('MATCH'); expect(r.bad).toBe('MISMATCH'); expect(r.oksh).toBe('TRANSFORM_EXPLAINED'); expect(r.badsh).toBe('MISMATCH'); expect(r.withheldBad).toBe('MISMATCH'); expect(r.okzs).toBe('TRANSFORM_EXPLAINED'); expect(r.badzp).toBe('MISMATCH');
  });
});

describe('xlsx reader (HUD, SSA)', () => {
  test('a stored-zip workbook with shared strings, numbers and an inline string is read; the streaming reader yields the same rows', () => {
    const r = run(`
      const crc = (b) => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } let x = 0xffffffff; for (const v of b) x = t[(x ^ v) & 255] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; };
      const files = { '[Content_Types].xml': '<Types/>', 'xl/workbook.xml': '<workbook><sheets><sheet name="Table 3 - Nebraska" sheetId="1" r:id="rId1"/></sheets></workbook>',
        'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
        'xl/sharedStrings.xml': '<sst><si><t>code</t></si><si><t>program_label</t></si><si><t>Summary of All HUD Programs</t></si><si><t>31</t></si></sst>',
        'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><t>pct</t></is></c></row><row r="2"/><row r="3"><c r="A3" t="s"><v>3</v></c><c r="B3" t="s"><v>2</v></c><c r="C3"><v>42</v></c></row></sheetData></worksheet>' };
      const parts = []; const cd = []; let off = 0;
      for (const [name, text] of Object.entries(files)) { const nb = Buffer.from(name); const data = Buffer.from(text); const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt32LE(crc(data), 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(nb.length, 26);
        parts.push(h, nb, data); const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(crc(data), 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(nb.length, 28); c.writeUInt32LE(off, 42); cd.push(c, nb); off += 30 + nb.length + data.length; }
      const cdb = Buffer.concat(cd); const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(Object.keys(files).length, 8); e.writeUInt16LE(Object.keys(files).length, 10); e.writeUInt32LE(cdb.length, 12); e.writeUInt32LE(off, 16);
      const f = path.join(os.tmpdir(), 'misc-test-' + process.pid + '.xlsx'); fs.writeFileSync(f, Buffer.concat([...parts, cdb, e]));
      const w = X.readXlsx(f); const rows = []; for await (const row of X.xlsxRows(f)) rows.push(row); fs.unlinkSync(f);
      console.log(JSON.stringify({ name: w.sheets[0].name, rows: w.sheets[0].rows, srows: rows }))`);
    expect(r.name).toBe('Table 3 - Nebraska'); expect(r.rows[0]).toEqual(['code', 'program_label', 'pct']); expect(r.rows[2]).toEqual(['31', 'Summary of All HUD Programs', 42]); expect(r.srows).toEqual([['code', 'program_label', 'pct'], ['31', 'Summary of All HUD Programs', 42]]);
  });
});

describe('HUD Picture of Subsidized Households', () => {
  test('a published whole percent is a MATCH; the -1/-4/-5 and NA codes are not values; a planted change is a MISMATCH', () => {
    const r = run(`const t = { '31001': { pct_disabled_all: 18, pct_disabled_lt62: -4, pct_disabled_ge62: 'NA', pct_disabled_head: 52 }, '3112345': { pct_disabled_all: 20 }, '31003': { pct_disabled_all: 5, __dup: true } };
      const src = { get: async () => ({ data: { county: { 2024: t }, place: { 2024: { '3112345': t['3112345'] } }, state: {}, tract: {} } }), placeFips: () => new Map([['City:Abie', '3112345']]) };
      const d = (id, level, gid, year = '2024') => HUD.deriveHudCell({ r: { id, level, gid, year }, src });
      const a = await d('dd.hud.disabled_persons_pct', 'county', '31001'); const b = await d('dd.hud.disabled_head_under62_pct', 'county', '31001'); const c = await d('dd.hud.disabled_head_62plus_pct', 'county', '31001'); const p = await d('dd.hud.disabled_persons_pct', 'place', 'City:Abie'); const dup = await d('dd.hud.disabled_persons_pct', 'county', '31003'); const y = await d('dd.hud.disabled_persons_pct', 'county', '31001', '1999'); const none = await d('dd.hud.disabled_persons_pct', 'county', '31005');
      console.log(JSON.stringify({ a: a.origin.value, b: b.origin.found, bw: b.why, c: c.origin.found, p: p.origin.value, dup: dup.unver, y: y.unver, none: none.origin.found, ok: cmp(18, a.origin), bad: cmp(19, a.origin), badNull: cmp(30, b.origin), okp: cmp(20, p.origin) }))`);
    expect(r).toMatchObject({ a: 18, b: false, bw: 'origin_code_-4', c: false, p: 20, dup: 'no_origin_rule_for_cell', y: 'origin_not_published', none: false, ok: 'MATCH', bad: 'MISMATCH', badNull: 'MISMATCH', okp: 'MATCH' });
  });
});

describe('USDA ERS Atlas and NASS Census of Agriculture', () => {
  test('ERS: the variable is checked against its published long name; a published column value matches; a planted change is a MISMATCH', () => {
    const r = run(`const D = { status: 'ok', lookup: { BlackNonHispanicNum2020: 'Population size Non-Hispanic African American, 2020', WhiteNonHispanicNum2020: 'Population size Non-Hispanic White, 2020' }, tables: { 'People.csv': { '31001': { BlackNonHispanicNum2020: '247', WhiteNonHispanicNum2020: '' } } } };
      const src = { ersData: async () => D };
      const d = (race) => USDA.deriveUsdaCell({ r: { id: 'rural_ers_population_2020', level: 'county', gid: '31001', race, year: '2020' }, src });
      const b = await d('black'); const w = await d('white'); const x = await d('multiracial');
      console.log(JSON.stringify({ b: b.origin.value, w: w.origin.found, x: x.unver, ok: cmp(247, b.origin), bad: cmp(248, b.origin) }))`);
    expect(r).toMatchObject({ b: 247, w: false, x: 'no_origin_rule_for_cell', ok: 'MATCH', bad: 'MISMATCH' });
  });
  test('NASS: SHORT_DESC mapping by race and year, (D) and (Z) are not values, comma numbers parse; planted change is a MISMATCH', () => {
    const r = run(`const data = { '31001|PRODUCERS, BLACK OR AFRICAN AMERICAN - NUMBER OF PRODUCERS': ['1,234'], '31003|PRODUCERS, BLACK OR AFRICAN AMERICAN - NUMBER OF PRODUCERS': ['(D)'], '31001|FARM OPERATIONS - ACRES OPERATED': ['350,000'], '31001|OPERATORS, MULTI-RACE - NUMBER OF OPERATORS': ['7'] };
      const src = { nassData: async () => ({ status: 'ok', data }) };
      const d = (id, race, gid, year) => USDA.deriveUsdaCell({ r: { id, level: 'county', gid, race, year }, src });
      const a = await d('rural_nass_ag_producers', 'black', '31001', '2022'); const b = await d('rural_nass_ag_producers', 'black', '31003', '2022'); const c = await d('rural_nass_ag_farm_acres', 'all', '31001', '2022'); const o = await d('rural_nass_ag_operators', 'multiracial', '31001', '2012'); const u = await d('rural_nass_ag_producers', 'multiracial', '31001', '2022');
      console.log(JSON.stringify({ a: a.origin.value, b: b.origin.found, bw: b.why, c: c.origin.value, o: o.origin.value, u: u.origin.found, ok: cmp(1234, a.origin), bad: cmp(1243, a.origin), badD: cmp(5, b.origin) }))`);
    expect(r).toMatchObject({ a: 1234, b: false, bw: 'nass_value_(D)', c: 350000, o: 7, u: false, ok: 'MATCH', bad: 'MISMATCH', badD: 'MISMATCH' });
  });
});
