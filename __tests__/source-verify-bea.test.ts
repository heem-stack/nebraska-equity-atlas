/**
 * source-of-origin verifier, BEA Regional API backend (scripts/audits/source-verify/lib/backends/bea.mjs).
 * Small fixtures only: a loopback server plays the BEA API (no network, no key). The modules are ES modules, so they run in a child `node`.
 * Covers: the value markers (D) (NA) (L) (NM) and the API's 0-for-withheld, the UNIT_MULT multiplier, line selection, derived shares, a PLANTED ERROR
 * that must be flagged MISMATCH, offline reproduction of the online result from the cache, no credential in any cache file, and the generated specs.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const SV = path.join(ROOT, 'scripts', 'audits', 'source-verify');
const url = (...p: string[]) => 'file:///' + path.join(SV, ...p).replace(/\\/g, '/');
const SECRET = 'BEAKEYSECRET9876543210';

function node(code: string, env: Record<string, string> = {}): any {
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env: { ...process.env, ...env } });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

const tmpDirs: string[] = [];
const mkTmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sv-bea-')); tmpDirs.push(d); return d; };
afterAll(() => { for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true }); });

/** the small pure helpers of the backend */
const pure = (body: string) => node(`const B = await import(${JSON.stringify(url('lib', 'backends', 'bea.mjs'))}); ${body}`, { BEA_API_KEY: SECRET });

describe('BEA value parsing: markers, zero-for-withheld, unit multiplier', () => {
  test('numbers (with thousands separators) parse; (D) (NA) (L) (NM) (T) are markers, never numbers', () => {
    const r = pure(`console.log(JSON.stringify(['12,345', '2045694', '-1,250.5', '0', '(D)', '(NA)', '(L)', '(NM)', '(T)', '', '  ', 'n/a'].map((s) => B.parseDataValue(s))))`);
    expect(r[0]).toEqual({ kind: 'number', value: 12345 });
    expect(r[1]).toEqual({ kind: 'number', value: 2045694 });
    expect(r[2]).toEqual({ kind: 'number', value: -1250.5 });
    expect(r[3]).toEqual({ kind: 'number', value: 0 });
    expect(r.slice(4, 9).map((x: any) => [x.kind, x.marker])).toEqual([['marker', '(D)'], ['marker', '(NA)'], ['marker', '(L)'], ['marker', '(NM)'], ['marker', '(T)']]);
    expect(r[9].kind).toBe('empty');
    expect(r[10].kind).toBe('empty');
    expect(r[11].kind).toBe('marker');
  });

  test('UNIT_MULT scales the published number to the unit the pipeline serves (thousands of dollars -> dollars)', () => {
    const r = pure(`console.log(JSON.stringify([
      B.originNumber({ DataValue: '2045694', UNIT_MULT: '3' }),
      B.originNumber({ DataValue: '73,512', UNIT_MULT: '0' }),
      B.originNumber({ DataValue: '1.5', UNIT_MULT: '6' }),
      B.originNumber({ DataValue: '(D)', UNIT_MULT: '3' }),
      B.originNumber({ DataValue: '104.3' }),
    ]))`);
    expect(r).toEqual([2045694000, 73512, 1500000, null, 104.3]);
  });
});

describe('BEA response indexing: line selection, release note, credential scrub', () => {
  const body = (extra: object = {}) => ({
    BEAAPI: {
      Request: { RequestParam: [{ ParameterName: 'USERID', ParameterValue: SECRET }, { ParameterName: 'TABLENAME', ParameterValue: 'CAINC1' }] },
      Results: {
        Data: [
          { Code: 'CAINC1-1', GeoFips: '31001', GeoName: 'Adams', TimePeriod: '2024', CL_UNIT: 'Thousands of dollars', UNIT_MULT: '3', DataValue: '100' },
          { Code: 'CAINC1-2', GeoFips: '31001', GeoName: 'Adams', TimePeriod: '2024', CL_UNIT: 'Number of persons', UNIT_MULT: '0', DataValue: '31,000' },
          { Code: 'CAINC1-3', GeoFips: '31001', GeoName: 'Adams', TimePeriod: '2024', CL_UNIT: 'Dollars', UNIT_MULT: '0', DataValue: '(D)' },
        ],
        Notes: [{ NoteRef: ' ', NoteText: 'Last updated: December 2, 2026-- new statistics for 2025; revised statistics for 2009-2024.' }],
      },
    },
    ...extra,
  });

  test('every (table, line, geography, period) is its own cell; the line is read from Code', () => {
    const r = pure(`const ix = B.indexData('CAINC1', ${JSON.stringify(body())});
      const g = (l) => ix.cells.get('CAINC1|' + l + '|31001|2024');
      console.log(JSON.stringify({ n: ix.cells.size, l1: g(1)?.value, l2: g(2)?.value, l3: g(3), release: ix.release, error: ix.error }))`);
    expect(r.n).toBe(3);
    expect(r.l1).toBe(100000);   // line 1 in thousands of dollars
    expect(r.l2).toBe(31000);    // line 2 persons: same geography and year, a different cell
    expect(r.l3.marker).toBe('(D)');
    expect(r.l3.value).toBeNull();
    expect(r.release).toBe('December 2, 2026');
    expect(r.error).toBeNull();
  });

  test('a Code that belongs to another table is ignored (no cross-table bleed)', () => {
    const b = body();
    (b.BEAAPI.Results.Data as any[]).push({ Code: 'CAINC4-1', GeoFips: '31001', GeoName: 'Adams', TimePeriod: '2024', CL_UNIT: 'Dollars', UNIT_MULT: '0', DataValue: '999' });
    const r = pure(`const ix = B.indexData('CAINC1', ${JSON.stringify(b)}); console.log(JSON.stringify({ n: ix.cells.size, has: ix.cells.has('CAINC4|1|31001|2024') }))`);
    expect(r).toEqual({ n: 3, has: false });
  });

  test('an API error body is reported as an error, not as empty data', () => {
    const err = { BEAAPI: { Request: {}, Error: { APIErrorCode: '41', APIErrorDescription: 'Multiple parameter values were supplied for a parameter that only allows single values.' } } };
    const r = pure(`const ix = B.indexData('CAINC1', ${JSON.stringify(err)}); console.log(JSON.stringify({ n: ix.cells.size, error: ix.error }))`);
    expect(r.n).toBe(0);
    expect(r.error).toMatch(/41/);
  });

  test('scrubBody removes the UserID BEA echoes in the request and any other occurrence of the key value', () => {
    const r = pure(`const b = ${JSON.stringify(body())}; b.BEAAPI.Results.Notes.push({ NoteRef: 'x', NoteText: 'echo ${SECRET} here' });
      const out = B.scrubBody(b); console.log(JSON.stringify({ text: JSON.stringify(out) }))`);
    expect(r.text).not.toContain(SECRET);
    expect(r.text).toContain('TABLENAME');
  });
});

describe('request plan: few requests, never a multi-geography ALL request (the API forbids it)', () => {
  test('state: one request, LineCode=ALL, GeoFips=31000, explicit years', () => {
    const r = pure(`console.log(JSON.stringify(B.planRequests({ table: 'SAGDP2', lines: [1, 2, 3], level: 'state', counties: [], years: [2010, 2011] })))`);
    expect(r).toHaveLength(1);
    expect(r[0].params).toMatchObject({ method: 'GetData', DataSetName: 'Regional', TableName: 'SAGDP2', LineCode: 'ALL', GeoFips: '31000', Year: '2010,2011' });
  });

  test('county with few lines: one request per line over all counties; with many lines: one request per county with LineCode=ALL', () => {
    const counties = ['31001', '31003', '31005', '31007'];
    const few = pure(`console.log(JSON.stringify(B.planRequests({ table: 'CAINC1', lines: [1, 2, 3], level: 'county', counties: ${JSON.stringify(counties)}, years: [2024] })))`);
    expect(few).toHaveLength(3);
    expect(few.map((x: any) => x.params.LineCode)).toEqual(['1', '2', '3']);
    expect(few[0].params.GeoFips).toBe('31001,31003,31005,31007');
    const many = pure(`console.log(JSON.stringify(B.planRequests({ table: 'CAINC5N', lines: [1, 2, 3, 4, 5, 6, 7, 8, 9], level: 'county', counties: ${JSON.stringify(counties)}, years: [2024] })))`);
    expect(many).toHaveLength(4);
    expect(many.every((x: any) => x.params.LineCode === 'ALL' && !x.params.GeoFips.includes(','))).toBe(true);
  });

  test('quarterly tables ask for Year=ALL; no request carries the credential', () => {
    const r = pure(`console.log(JSON.stringify(B.planRequests({ table: 'SQINC1', lines: [1], level: 'state', counties: [], years: [2010], quarterly: true })))`);
    expect(r[0].params.Year).toBe('ALL');
    expect(JSON.stringify(r)).not.toMatch(/UserID|userid/i);
  });
});

/** a loopback BEA API + the verifier run on small served fixtures; returns the tallies of an online run and of an offline re-run */
function scenario(opts: { plant?: boolean } = {}): any {
  const tmp = mkTmp();
  const script = `import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
    const B = await import(${JSON.stringify(url('lib', 'backends', 'bea.mjs'))});
    const K = await import(${JSON.stringify(url('lib', 'cache.mjs'))});
    const { Recorder } = await import(${JSON.stringify(url('lib', 'recorder.mjs'))});
    const PLANT = ${opts.plant ? 'true' : 'false'};
    // ---- the fake BEA API: CAINC1 lines 1-3 and CAINC4 lines 10 and 45, state + 2 counties, 2023 and 2024
    const GEOS = ['31000', '31001', '31003'];
    const data = [];
    const add = (table, line, unit, mult, f) => { for (const g of GEOS) for (const y of ['2023', '2024']) data.push({ Code: table + '-' + line, GeoFips: g, GeoName: 'n' + g, TimePeriod: y, CL_UNIT: unit, UNIT_MULT: String(mult), DataValue: f(g, y) }); };
    add('CAINC1', 1, 'Thousands of dollars', 3, (g, y) => (g === '31003' && y === '2023' ? '(D)' : String(1000 + Number(g.slice(2)))));
    add('CAINC1', 2, 'Number of persons', 0, (g, y) => (g === '31001' ? '(NA)' : g === '31003' ? '0' : '1,500,000'));
    add('CAINC1', 3, 'Dollars', 0, (g) => (g === '31003' ? '(L)' : '52000'));
    add('CAINC4', 10, 'Thousands of dollars', 3, (g) => (g === '31003' ? '3000' : '1000'));
    add('CAINC4', 45, 'Thousands of dollars', 3, (g) => (g === '31001' ? '(NM)' : g === '31003' ? '1000' : '250'));
    add('CAINC4', 61, 'Thousands of dollars', 3, () => '-250000');
    for (const [i, q] of ['Q1', 'Q2', 'Q3', 'Q4'].entries()) data.push({ Code: 'SQINC1-1', GeoFips: '31000', GeoName: 'Nebraska', TimePeriod: '2023' + q, CL_UNIT: 'Thousands of dollars', UNIT_MULT: '3', DataValue: String(4001 + i) });
    let requests = 0; const seen = [];
    const srv = http.createServer((q, s) => {
      requests++; seen.push(q.url);
      const u = new URL(q.url, 'http://x'); const p = Object.fromEntries(u.searchParams);
      const lines = p.LineCode === 'ALL' ? null : p.LineCode.split(',');
      const geos = p.GeoFips.split(','); const years = p.Year === 'ALL' ? null : p.Year.split(',');
      const rows = data.filter((r) => r.Code.startsWith(p.TableName + '-') && (!lines || lines.includes(r.Code.split('-')[1])) && geos.includes(r.GeoFips) && (!years || years.includes(r.TimePeriod)));
      s.setHeader('content-type', 'application/json');
      s.end(JSON.stringify({ BEAAPI: { Request: { RequestParam: [{ ParameterName: 'USERID', ParameterValue: process.env.BEA_API_KEY }, { ParameterName: 'TABLENAME', ParameterValue: p.TableName }] }, Results: { Statistic: 's', Data: rows, Notes: [{ NoteRef: ' ', NoteText: 'Last updated: December 2, 2026-- new statistics for 2025; revised statistics for 2009-2024.' }] } } }));
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const base = 'http://127.0.0.1:' + srv.address().port + '/api/data';
    // ---- specs and served rows
    const L = (table, line, mult, bea_unit) => ({ kind: 'line', table, line, geos: 'cs', mult, bea_unit });
    const entries = new Map([
      ['pi', L('CAINC1', 1, 3, 'Thousands of dollars')],
      ['pop', L('CAINC1', 2, 0, 'Number of persons')],
      ['pcpi', L('CAINC1', 3, 0, 'Dollars')],
      ['share_net', { kind: 'share', geos: 'cs', num: { table: 'CAINC4', line: 45 }, den: { table: 'CAINC4', line: 10 } }],
      ['net_adj', L('CAINC4', 61, 3, 'Thousands of dollars')],
      ['qinc', { kind: 'line', table: 'SQINC1', line: 1, geos: 's', mult: 3, bea_unit: 'Thousands of dollars', quarterly: true }],
      ['nope', { kind: 'line', table: 'CAEMP25N', line: 10, geos: 'cs', mult: 0, bea_unit: 'Number of jobs', api: false }],
    ]);
    const meta = new Map([...entries.keys()].map((k) => [k, { decimals: k === 'share_net' ? 1 : 0 }]));
    const row = (gid, value, extra = {}) => ({ gid, race: 'all', value, s: value === null ? 2 : 0, why: value === null ? 'withheld_disclosure' : null, moe: null, src: 'f', ...extra });
    const servedFor = (year) => new Map([
      ['pi', year === '2024' ? [row('31', 1000000 + ${opts.plant ? 7000 : 0}), row('31001', 1001000), row('31003', 1003000)] : [row('31', 1000000), row('31001', 1001000), row('31003', null)]],
      ['pop', [row('31', 1500000), row('31001', 77), row('31003', 5)]],
      ['pcpi', [row('31', 52000), row('31001', 52000), row('31003', null, { why: 'less_than_threshold' })]],
      ['share_net', [row('31', 25), row('31001', 25), row('31003', 33.333333)]],
      ['nope', [row('31', 9)]],
      ['net_adj', [row('31', -250000000), row('31001', -250000000), row('31003', -666666666)]],
      ...(year === '2023' ? [['qinc', [row('31', 4001000), row('31', 4002000), row('31', 4003000), row('31', 4004000)]]] : []),
    ]);
    const quarterlyRows = (level, year, id) => (level === 'state' && year === '2023' && id === 'qinc' ? ['Q1', 'Q2', 'Q3', 'Q4'].map((q, i) => ({ ...row('31', 4001000 + 1000 * i), meas: q })) : []);
    const run = async (offline) => {
      K.setOffline(offline);
      B.configure({ base, gapMs: 1, counties: ['31001', '31003'], years: [2023, 2024] });
      const rec = new Recorder({}); const memo = new Map(); const before = requests;
      for (const level of ['state', 'county']) for (const year of ['2023', '2024']) {
        const served = servedFor(year);
        for (const [id, rows] of served) served.set(id, rows.filter((r) => (level === 'state' ? r.gid === '31' : r.gid !== '31')));
        await B.verifyLevelYear({ level, year, served, entries, meta, rec, memo, quarterlyRows });
      }
      const j = rec.toJSON();
      return { tallies: j.tallies, unverifiable: j.unverifiable, mismatches: Object.values(j.mismatchSamples).flat().map((m) => ({ id: m.id, level: m.level, gid: m.gid, year: m.year, served: m.served, origin: m.origin, sub: m.sub })), requests: requests - before };
    };
    const online = await run(false);
    const offline = await run(true);
    srv.close();
    const files = []; const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); f.isDirectory() ? walk(p) : files.push(p); } };
    walk(process.env.SOURCE_VERIFY_CACHE);
    const cached = files.filter((f) => f.endsWith('.json')).map((f) => f + '\\n' + fs.readFileSync(f, 'utf8')).join('\\n');
    console.log(JSON.stringify({ online, offline, leaked: cached.includes(process.env.BEA_API_KEY), cacheFiles: files.length, urlsWithKey: seen.filter((u) => u.includes('UserID=')).length, urlsTotal: seen.length, tableUrls: seen.map((u) => new URL(u, 'http://x').searchParams.get('TableName')) }));`;
  return node(script, { SOURCE_VERIFY_CACHE: tmp, SOURCE_VERIFY_SCRATCH: tmp, BEA_API_KEY: SECRET });
}

const sum = (t: Record<string, any>, field: string, pick?: (k: string) => boolean) => Object.entries(t).filter(([k]) => (pick ? pick(k) : true)).reduce((a, [, v]) => a + (v[field] || 0), 0);
const byId = (t: Record<string, any>, id: string) => ({
  MATCH: sum(t, 'MATCH', (k) => k.startsWith(id + '|')), TRANSFORM_EXPLAINED: sum(t, 'TRANSFORM_EXPLAINED', (k) => k.startsWith(id + '|')), MISMATCH: sum(t, 'MISMATCH', (k) => k.startsWith(id + '|')),
  NULL_CONFIRMED: sum(t, 'NULL_CONFIRMED', (k) => k.startsWith(id + '|')), SUPPRESSED_BY_POLICY: sum(t, 'SUPPRESSED_BY_POLICY', (k) => k.startsWith(id + '|')), rows: sum(t, 'rows', (k) => k.startsWith(id + '|')),
});

describe('verifyLevelYear on a loopback BEA API (clean fixture)', () => {
  const r = scenario();

  test('a value published in thousands of dollars and served in dollars is TRANSFORM_EXPLAINED (unit multiplier), counts and per-capita values are MATCH', () => {
    const pi = byId(r.online.tallies, 'pi');
    // pi: state 2023+2024, county 31001 2023+2024, county 31003 2024 = 5 verified; 31003 2023 is (D) at the origin and null + suppressed when served
    expect(pi.TRANSFORM_EXPLAINED).toBe(5);
    expect(pi.NULL_CONFIRMED).toBe(1);
    expect(pi.MISMATCH).toBe(0);
    const pcpi = byId(r.online.tallies, 'pcpi');
    expect(pcpi.MATCH).toBe(4);   // per capita dollars: published unit = served unit
    expect(pcpi.NULL_CONFIRMED).toBe(2);   // county 31003: origin (L), served null + less_than_threshold
    expect(pcpi.MISMATCH).toBe(0);
  });

  test('line selection: population (line 2) and personal income (line 1) of the same geography and year never mix', () => {
    const pop = byId(r.online.tallies, 'pop');
    expect(pop.rows).toBe(6);
    expect(pop.MATCH).toBe(2);   // the state, both years: 1,500,000 persons (line 2), not the 1,000,000 dollars of line 1 nor the 52,000 of line 3
    // a mixed-up line would show an origin of 1,001,000 or 52,000 on the mismatches; the origin of a pop mismatch is only ever "no value" or the API's 0
    const origins = r.online.mismatches.filter((m: any) => m.id === 'pop').map((m: any) => m.origin);
    expect(origins.every((o: number | null) => o === null || o === 0)).toBe(true);
  });

  test('(NA) at the origin with a served number is a MISMATCH; the API showing a withheld cell as 0 is not an estimate for a served number either', () => {
    // pop: county 31001 origin (NA) but served 77 (x2 years) -> MISMATCH; county 31003 origin "0" and served 5 -> MISMATCH; state matches
    const pop = byId(r.online.tallies, 'pop');
    expect(pop.MATCH).toBe(2);
    expect(pop.MISMATCH).toBe(4);
    const subs = r.online.mismatches.filter((m: any) => m.id === 'pop').map((m: any) => m.sub);
    expect(subs).toContain('value_without_origin_estimate');
  });

  test('a served cell suppressed with the origin marker (D) is NULL_CONFIRMED, not verified and not a mismatch', () => {
    expect(byId(r.online.tallies, 'pi').NULL_CONFIRMED).toBe(1);
  });

  test('a derived share is recomputed from the two published lines (num / den x 100) and a withheld input gives no value', () => {
    // share_net = CAINC4 line 45 / line 10: state 250/1000 = 25 (2 years) verified; 31001 numerator is (NM) with a served 25 -> MISMATCH; 31003 1000/3000 = 33.3333333.. served at 6 decimals
    const s = byId(r.online.tallies, 'share_net');
    expect(s.TRANSFORM_EXPLAINED).toBe(4);
    expect(s.MISMATCH).toBe(2);
    expect(r.online.mismatches.filter((m: any) => m.id === 'share_net').every((m: any) => m.gid === '31001')).toBe(true);
  });

  test('a real BEA value below -100,000,000 dollars is verified (the Census sentinel rule must not fire), a served sentinel that is not the published value still is a MISMATCH', () => {
    const n = byId(r.online.tallies, 'net_adj');
    expect(n.TRANSFORM_EXPLAINED).toBe(4);   // state and county 31001, both years: -250,000 thousand = -250,000,000 dollars, published and served
    expect(n.MISMATCH).toBe(2);              // county 31003 served -666666666 while BEA publishes -250,000 thousand
    const subs = r.online.mismatches.filter((m: any) => m.id === 'net_adj').map((m: any) => `${m.gid}:${m.sub}`);
    expect(subs.sort()).toEqual(['31003:sentinel_served_as_value', '31003:sentinel_served_as_value']);
  });

  test('quarterly rows are matched on the quarter (the extract carries none), each against its own TimePeriod', () => {
    const q = byId(r.online.tallies, 'qinc');
    expect(q.TRANSFORM_EXPLAINED).toBe(4);
    expect(q.MISMATCH).toBe(0);
  });

  test('a series whose table the API does not publish is UNVERIFIABLE bulk_file_not_api and no request is made for it', () => {
    const un = Object.entries(r.online.unverifiable).filter(([k]) => k.startsWith('nope|'));
    expect(un.length).toBeGreaterThan(0);
    expect(un.every(([k]) => k.endsWith('|bulk_file_not_api'))).toBe(true);
    expect(r.tableUrls).not.toContain('CAEMP25N');
  });

  test('few requests, none carries the credential in its recorded form, and the cache holds no key', () => {
    expect(r.online.requests).toBeGreaterThan(0);
    expect(r.online.requests).toBeLessThanOrEqual(12);
    expect(r.leaked).toBe(false);
  });

  test('offline re-run from the cache reproduces the online numbers exactly and makes no request', () => {
    expect(r.offline.requests).toBe(0);
    expect(r.offline.tallies).toEqual(r.online.tallies);
    expect(r.offline.unverifiable).toEqual(r.online.unverifiable);
    expect(r.offline.mismatches).toEqual(r.online.mismatches);
  });
});

describe('PLANTED ERROR: one altered served value must be flagged', () => {
  const clean = scenario();
  const planted = scenario({ plant: true });

  test('a state personal-income value moved by 7,000 dollars (one unit of the published thousands is 1,000) becomes exactly one more MISMATCH', () => {
    const a = byId(clean.online.tallies, 'pi');
    const b = byId(planted.online.tallies, 'pi');
    expect(b.MISMATCH).toBe(a.MISMATCH + 1);
    expect(b.TRANSFORM_EXPLAINED).toBe(a.TRANSFORM_EXPLAINED - 1);
    const m = planted.online.mismatches.find((x: any) => x.id === 'pi' && x.gid === '31' && x.year === '2024');
    expect(m).toBeDefined();
    expect(m.served).toBe(1007000);
    expect(m.origin).toBe(1000000);
  });

  test('the planted error is reproduced offline from the cache', () => {
    expect(planted.offline.tallies).toEqual(planted.online.tallies);
    expect(planted.offline.mismatches).toEqual(planted.online.mismatches);
  });
});

describe('series specs derived from the BEA metadata of the pull (build-bea-specs.mjs)', () => {
  const spec = (id: string, meta: object) => node(`const S = await import(${JSON.stringify(url('build-bea-specs.mjs'))}); console.log(JSON.stringify(S.specFromMeta(${JSON.stringify(id)}, ${JSON.stringify(meta)})))`);

  test('a county + state line: table, line, geography and the unit multiplier come from bea_table / bea_line_code / bea_unit', () => {
    const s = spec('econdev_bea_cainc5n_x', { bea_table: 'CAINC5N', bea_line_code: 90, bea_unit: 'Thousands of dollars', geos: 'cs' });
    expect(s).toMatchObject({ kind: 'line', table: 'CAINC5N', line: 90, geos: 'cs', mult: 3, bea_unit: 'Thousands of dollars', api: true });
  });

  test('a derived share carries numerator and denominator lines', () => {
    const s = spec('econdev_bea_share_net_earnings_of_personal_income', { bea_table: 'CAINC4/CAINC4', bea_line_code: '45/10', bea_unit: 'derived share', geos: 'cs', derived: true });
    expect(s).toMatchObject({ kind: 'share', num: { table: 'CAINC4', line: 45 }, den: { table: 'CAINC4', line: 10 }, api: true });
  });

  test('tables the API does not publish (CAEMP25N, CAINC35, CAINC45) are flagged api:false', () => {
    for (const t of ['CAEMP25N', 'CAINC35', 'CAINC45']) expect(spec('x_' + t, { bea_table: t, bea_line_code: 10, bea_unit: 'Number of jobs', geos: 'cs' }).api).toBe(false);
    expect(spec('x_share', { bea_table: 'CAEMP25N/CAEMP25N', bea_line_code: '40/10', bea_unit: 'derived share', geos: 'cs', derived: true }).api).toBe(false);
  });

  test('the Nebraska metro / nonmetro portion price parities live on 31998 / 31999 (served on the state geography)', () => {
    expect(spec('econdev_bea_parpp_metro_portion_goods', { bea_table: 'PARPP', bea_line_code: 2, bea_unit: 'Index', geos: 's' }).geo_fips).toBe('31998');
    expect(spec('econdev_bea_pairpd_nonmetro_portion_implicit_regional_price_deflator', { bea_table: 'PAIRPD', bea_line_code: 1, bea_unit: 'Index', geos: 's' }).geo_fips).toBe('31999');
  });

  test('quarterly series are flagged, an unknown unit text is refused (never guessed)', () => {
    expect(spec('econdev_bea_sqinc1_personal_income', { bea_table: 'SQINC1', bea_line_code: 1, bea_unit: 'Thousands of dollars', geos: 's', quarterly: true }).quarterly).toBe(true);
    expect(spec('x', { bea_table: 'CAINC1', bea_line_code: 1, bea_unit: 'Furlongs', geos: 'cs' })).toBeNull();
  });
});

describe('the committed specs and manifest wiring', () => {
  const readJson = (p: string) => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
  const specs = readJson(path.join(SV, 'manifest', 'bea-specs.json'));
  const manifest = readJson(path.join(SV, 'manifest', 'source-manifest.json')).entries;
  const rule = Object.values(manifest).filter((e: any) => e.rule === 'rule:bea' || e.rule === 'hand:bea') as any[];

  test('every BEA series of the manifest has a spec; none is left backend_pending', () => {
    expect(rule.length).toBeGreaterThan(800);
    expect(rule.filter((e) => e.reason === 'backend_pending')).toEqual([]);
    for (const e of rule) expect(specs.series[e.id]).toBeDefined();
  });

  test('API-obtainable series use backend bea with their spec, the others carry the honest reason', () => {
    for (const e of rule) {
      if (specs.series[e.id].api === false) { expect(e.origin.backend).toBeNull(); expect(e.reason).toBe('bulk_file_not_api'); }
      else { expect(e.origin.backend).toBe('bea'); expect(e.origin.bea).toEqual(specs.series[e.id]); expect(e.verifiable).toBe(true); }
    }
  });

  test('the spec file holds no credential', () => {
    expect(JSON.stringify(specs)).not.toMatch(/UserID=|api_?key=|registrationkey=/i);
  });
});
