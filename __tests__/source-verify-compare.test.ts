/**
 * source-of-origin verifier (scripts/audits/source-verify): comparison logic, baseline check, cache / redaction / offline mode.
 * Small fixtures only: no real shards, no network beyond a loopback server, no API key. The modules are ES modules, so they run in a child `node`.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const LIB = path.join(ROOT, 'scripts', 'audits', 'source-verify', 'lib');
const url = (f: string) => 'file:///' + path.join(LIB, f).replace(/\\/g, '/');

function run(code: string, env: Record<string, string> = {}): any {
  const prelude = `import * as C from ${JSON.stringify(url('compare.mjs'))};
import * as B from ${JSON.stringify(url('baseline.mjs'))};
import * as X from ${JSON.stringify(url('redact.mjs'))};
import * as Q from ${JSON.stringify(url('quality.mjs'))};`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `${prelude}\n${code}`], { encoding: 'utf8', env: { ...process.env, ...env } });
  return JSON.parse(out.trim().split('\n').pop() as string);
}
const cmp = (served: object, origin: object) => run(`console.log(JSON.stringify(C.compareCell({ served: ${JSON.stringify(served)}, origin: ${JSON.stringify(origin)} })))`);
const O = (value: number | null, extra: object = {}) => ({ found: value !== null, value, directlyPublished: true, ...extra });

describe('compareCell: MATCH / TRANSFORM_EXPLAINED / MISMATCH', () => {
  test('an exact published count is a MATCH', () => {
    const r = cmp({ value: 12345 }, O(12345));
    expect(r.status).toBe('MATCH');
    expect(r.sub).toBe('exact');
  });

  test('a value within half a unit of the served precision is verified; beyond it is a MISMATCH', () => {
    expect(cmp({ value: 12.34, decimals: 2 }, O(12.3412)).status).toBe('MATCH');
    expect(cmp({ value: 12.34, decimals: 2 }, O(12.3412)).rounded).toBe(true);
    expect(cmp({ value: 12.34, decimals: 2 }, O(12.3461)).status).toBe('MISMATCH');
    expect(cmp({ value: 12.3, decimals: 1 }, O(12.34)).status).toBe('MATCH');
    expect(cmp({ value: 12.3, decimals: 1 }, O(12.36)).status).toBe('MISMATCH');
  });

  test('the tolerance is never looser than the precision the value is written with', () => {
    // registry says 0 decimals but the value is written 12.34: 12.34 vs 12.40 must not pass as "rounded to a whole number"
    expect(cmp({ value: 12.34, decimals: 0 }, O(12.4)).status).toBe('MISMATCH');
    // 52 written as an integer with 0 declared decimals: 52.4 rounds to 52
    expect(cmp({ value: 52, decimals: 0 }, O(52.4)).status).toBe('MATCH');
  });

  test('exact equality is floating-point equality only: an error of 1 on a value near 1 billion is a MISMATCH (Wave 2 integration)', () => {
    // the old rule (relative 1e-9) let $1 on $1,000,000,000 pass as an exact MATCH
    expect(cmp({ value: 1000000001, decimals: 0 }, O(1000000000)).status).toBe('MISMATCH');
    expect(cmp({ value: 999999999, decimals: 0 }, O(1000000000)).status).toBe('MISMATCH');
    expect(cmp({ value: 2500000000, decimals: 0 }, O(2500000002)).status).toBe('MISMATCH');
    // float noise (a few ulps, e.g. a sum of published parts) is still equal
    expect(cmp({ value: 1234567890.1234, decimals: 4 }, O(1234567890.1234 + 1e-7)).status).toBe('MATCH');
    expect(cmp({ value: 0.3, decimals: 1 }, O(0.1 + 0.2)).sub).toBe('exact');
    // rounding to the served precision is the only other allowance: a published 1,000,000,000.4 served as 1,000,000,000 is within half a unit
    const r = cmp({ value: 1000000000, decimals: 0 }, O(1000000000.4));
    expect(r.status).toBe('MATCH');
    expect(r.rounded).toBe(true);
    expect(cmp({ value: 1000000000, decimals: 0 }, O(1000000000.6)).status).toBe('MISMATCH');
  });

  test('a share recomputed from numerator / denominator is TRANSFORM_EXPLAINED and names the transform', () => {
    const r = cmp({ value: 25.0, decimals: 1 }, O(25.0, { directlyPublished: false, transform: 'share_pct_num_over_den' }));
    expect(r.status).toBe('TRANSFORM_EXPLAINED');
    expect(r.sub).toBe('share_pct_num_over_den');
  });

  test('a ratio recompute that does not reproduce the served value is a MISMATCH with a scale hint', () => {
    expect(cmp({ value: 2500, decimals: 0 }, O(25, { directlyPublished: false, transform: 'share_pct_num_over_den' })).sub).toBe('served_is_100x_origin');
    expect(cmp({ value: 0.25, decimals: 2 }, O(25)).sub).toBe('served_is_one_hundredth_of_origin');
  });

  test('documented double rounding of a recomputed share is explained, anything larger is not', () => {
    const t = { directlyPublished: false, transform: 'share_pct_num_over_den' };
    // 14.545454 stored as 14.54 (3-decimal then 2-decimal rounding): 0.0054 is above half a unit but inside the documented 0.0055 bound
    const dr = cmp({ value: 14.54, decimals: 2 }, O(14.545454, t));
    expect(dr.status).toBe('TRANSFORM_EXPLAINED');
    expect(dr.sub).toBe('double_rounding_documented');
    expect(cmp({ value: 14.54, decimals: 2 }, O(14.5499, t)).status).toBe('MISMATCH');
    // a cell still written at 2 decimals although the registry declares 6: the bound follows the written precision
    expect(cmp({ value: 9.07, decimals: 6 }, O(9.075157, t)).sub).toBe('double_rounding_documented');
    // never granted to a published value (a count or a median is not a recomputed rate)
    expect(cmp({ value: 14.54, decimals: 2 }, O(14.545454)).status).toBe('MISMATCH');
  });

  test('a sign flip is only reported when the values really are negatives of each other', () => {
    expect(cmp({ value: -7.5, decimals: 1 }, O(7.5)).sub).toBe('sign_flipped');
    expect(cmp({ value: 7621, decimals: 0 }, O(7622)).sub).toBe('value_differs');
  });

  test('a Census sentinel served as a number is always a MISMATCH', () => {
    expect(cmp({ value: -666666666 }, O(10)).sub).toBe('sentinel_served_as_value');
  });
});

describe('compareCell: suppression, missing origin, nulls', () => {
  test('a cell hidden by a documented rule is SUPPRESSED_BY_POLICY, counted apart from verified', () => {
    const r = cmp({ value: null, suppressed: true, reason: 'low_n' }, O(4.2, { suppressByRule: 'low_n' }));
    expect(r.status).toBe('SUPPRESSED_BY_POLICY');
    expect(r.sub).toBe('rule_reproduced');
  });

  test('a hidden cell whose origin does not trigger the rule is still not a mismatch, but is flagged', () => {
    const r = cmp({ value: null, suppressed: true, reason: 'low_n' }, O(40.2));
    expect(r.status).toBe('SUPPRESSED_BY_POLICY');
    expect(r.sub).toBe('rule_not_reproduced_on_origin');
  });

  test('an origin value dropped with no suppression flag is a MISMATCH', () => {
    expect(cmp({ value: null }, O(7)).status).toBe('MISMATCH');
    expect(cmp({ value: null }, O(7)).sub).toBe('origin_value_dropped_without_suppression');
  });

  test('a served value with no origin estimate (missing origin cell) is a MISMATCH', () => {
    const r = cmp({ value: 3.2 }, { found: false, value: null });
    expect(r.status).toBe('MISMATCH');
    expect(r.sub).toBe('value_without_origin_estimate');
  });

  test('both sides empty is NULL_CONFIRMED and is not a verified value', () => {
    const r = cmp({ value: null }, { found: false, value: null });
    expect(r.status).toBe('NULL_CONFIRMED');
    expect(run(`console.log(JSON.stringify(C.VERIFIED.has('NULL_CONFIRMED')))`)).toBe(false);
  });

  test('MOE is compared separately and reported, never silently folded into the cell status', () => {
    const ok = cmp({ value: 10, decimals: 0, moe: 2.1 }, O(10, { moe: 2.1 }));
    expect(ok.moe).toBe('match');
    const off = cmp({ value: 10, decimals: 0, moe: 5 }, O(10, { moe: 2.1 }));
    expect(off.status).toBe('MATCH');
    expect(off.moe).toBe('off');
    // a served margin that equals the OTHER documented derivation (plain root-sum-of-squares) is a match
    const alt = cmp({ value: 10, decimals: 0, moe: 36.06 }, O(10, { moe: 10, moeAlt: 36.06 }));
    expect(alt.moe).toBe('match');
  });
});

describe('tallies', () => {
  test('verified = MATCH + TRANSFORM_EXPLAINED only; suppressed, null-confirmed and unverifiable are never verified', () => {
    const t = run(`const t = C.newTally();
      const add = (served, res) => C.addToTally(t, served, res);
      add({ value: 1 }, { status: 'MATCH' }); add({ value: 2 }, { status: 'TRANSFORM_EXPLAINED' }); add({ value: 3 }, { status: 'MISMATCH' });
      add({ value: null }, { status: 'SUPPRESSED_BY_POLICY' }); add({ value: null }, { status: 'NULL_CONFIRMED' });
      console.log(JSON.stringify({ t, v: C.verifiedOf(t) }))`);
    expect(t.v).toBe(2);
    expect(t.t.rows).toBe(5);
    expect(t.t.valueRows).toBe(3);
  });
});

describe('baseline check', () => {
  const rep = (series: Record<string, { total: number; verified: number; mismatch: number }>, overall: object = {}) => {
    const s: Record<string, any> = {};
    let total = 0, verified = 0, mm = 0;
    for (const [id, v] of Object.entries(series)) { s[id] = { id, total: v.total, verified: v.verified, tally: { MISMATCH: v.mismatch } }; total += v.total; verified += v.verified; mm += v.mismatch; }
    return { generated_at: 'x', scope: { levels: ['state'] }, overall: { total, verified, MISMATCH: mm, SUPPRESSED_BY_POLICY: 0, UNVERIFIABLE: 0, accounting_gap: 0, ...overall }, by_system: {}, series: s };
  };
  const check = (report: object, baseline: object | null, known: object = {}, strict = false) =>
    run(`console.log(JSON.stringify(B.checkAgainstBaseline({ report: ${JSON.stringify(report)}, baseline: ${JSON.stringify(baseline)}, known: ${JSON.stringify(known)}, strict: ${strict} })))`);
  const base = (r: any) => run(`console.log(JSON.stringify(B.summarizeForBaseline(${JSON.stringify(r)})))`);

  test('an identical run passes', () => {
    const r = rep({ a: { total: 100, verified: 90, mismatch: 0 } });
    expect(check(r, base(r)).ok).toBe(true);
  });

  test('a verified-coverage regression fails', () => {
    const b = base(rep({ a: { total: 100, verified: 90, mismatch: 0 } }));
    const r = check(rep({ a: { total: 100, verified: 80, mismatch: 0 } }), b);
    expect(r.ok).toBe(false);
    expect(r.failures.join(' ')).toMatch(/verified cells regressed 90 -> 80/);
  });

  test('a new or growing mismatch fails; a shrinking one passes', () => {
    const b = base(rep({ a: { total: 100, verified: 90, mismatch: 2 } }));
    expect(check(rep({ a: { total: 100, verified: 90, mismatch: 3 } }), b).ok).toBe(false);
    expect(check(rep({ a: { total: 100, verified: 91, mismatch: 1 } }), b).ok).toBe(true);
    expect(check(rep({ a: { total: 100, verified: 90, mismatch: 2 }, z: { total: 5, verified: 4, mismatch: 1 } }), b).ok).toBe(false);
  });

  test('--strict fails on any mismatch that has no triage entry with an owner and a reason', () => {
    const r = rep({ a: { total: 100, verified: 90, mismatch: 2 } });
    const b = base(r);
    expect(check(r, b, {}, true).ok).toBe(false);
    expect(check(r, b, { a: { owner: 'datawriter', reason: 'sentinel leak' } }, true).ok).toBe(true);
    expect(check(r, b, { a: { owner: 'datawriter', reason: 'sentinel leak', max_cells: 1 } }, true).ok).toBe(false);
  });

  test('a missing baseline fails with an instruction', () => {
    const r = check(rep({ a: { total: 1, verified: 1, mismatch: 0 } }), null);
    expect(r.ok).toBe(false);
    expect(r.failures[0]).toMatch(/--write-baseline/);
  });
});

describe('cache: key redaction, no key in key/records/file names, cache-only mode', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sv-cache-'));
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const SECRET = 'SECRETKEY123456789';

  test('sanitizeUrl and redact strip credentials by shape and by value', () => {
    const r = run(`console.log(JSON.stringify({
      a: X.sanitizeUrl('https://x.test/data?get=A&key=${SECRET}&for=state:31'),
      b: X.sanitizeUrl('https://x.test/d?api_key=${SECRET}'),
      c: X.redact('boom https://x.test/d?registrationkey=${SECRET}&x=1 failed'),
      d: X.sanitizeUrl('https://x.test/d?UserID=${SECRET}&y=2'),
    }))`);
    expect(JSON.stringify(r)).not.toContain(SECRET);
    expect(r.a).toBe('https://x.test/data?get=A&for=state:31');
  });

  test('the request key ignores the credential; a cache miss in offline mode needs no key and returns status missing', () => {
    const r = run(`const K = await import(${JSON.stringify(url('cache.mjs'))});
      K.setOffline(true);
      const k1 = K.requestKey('census', 'https://x.test/a?get=B&${'key'}=AAAAAA1111');
      const k2 = K.requestKey('census', 'https://x.test/a?get=B&${'key'}=BBBBBB2222');
      const res = await K.cachedGet({ source: 'census', vintage: '2099', url: 'https://x.test/never-cached?get=B', keyParam: { name: 'key', env: 'NO_SUCH_KEY_VARIABLE' } });
      console.log(JSON.stringify({ same: k1 === k2, status: res.status, miss: K.stats.miss, live: K.stats.live, listed: [...K.missingRequests] }))`, { SOURCE_VERIFY_CACHE: tmp, SOURCE_VERIFY_SCRATCH: tmp });
    expect(r.same).toBe(true);
    expect(r.status).toBe('missing');
    expect(r.live).toBe(0);
    expect(r.listed).toEqual(['https://x.test/never-cached?get=B']);
  });

  test('a live fetch against a loopback server stores the response keyed without the key; offline then reproduces it', () => {
    const script = `import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
      const K = await import(${JSON.stringify(url('cache.mjs'))});
      let seen = '';
      const srv = http.createServer((q, s) => { seen = q.url; s.setHeader('content-type', 'application/json'); s.end(JSON.stringify([['NAME','B1'],['Nebraska','5']])); });
      await new Promise((r) => srv.listen(0, '127.0.0.1', r));
      const port = srv.address().port;
      const u = 'http://127.0.0.1:' + port + '/data/2024/acs/acs5?get=NAME,B1&for=state:31';
      const live = await K.cachedGet({ source: 'census', vintage: '2024', url: u, keyParam: { name: 'key', env: 'SV_TEST_KEY' }, gapMs: 1 });
      const keyWasSent = seen.includes('key=${SECRET}');
      K.setOffline(true);
      const again = await K.cachedGet({ source: 'census', vintage: '2024', url: u, keyParam: { name: 'key', env: 'SV_TEST_KEY' } });
      srv.close();
      const files = []; const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); f.isDirectory() ? walk(p) : files.push(p); } };
      walk(process.env.SOURCE_VERIFY_CACHE);
      const bodies = files.filter((f) => f.endsWith('.json')).map((f) => f + '\\n' + fs.readFileSync(f, 'utf8')).join('\\n');
      console.log(JSON.stringify({ keyWasSent, liveFrom: live.from, againFrom: again.from, same: JSON.stringify(live.body) === JSON.stringify(again.body), fetchedAt: !!again.fetched_at, vintage: again.vintage, leaked: bodies.includes('${SECRET}'), nfiles: files.filter((f) => f.endsWith('.json')).length }));`;
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', env: { ...process.env, SOURCE_VERIFY_CACHE: tmp, SOURCE_VERIFY_SCRATCH: tmp, SV_TEST_KEY: SECRET } });
    const r = JSON.parse(out.trim().split('\n').pop() as string);
    expect(r.keyWasSent).toBe(true);
    expect(r.liveFrom).toBe('live');
    expect(r.againFrom).toBe('verify');
    expect(r.same).toBe(true);
    expect(r.fetchedAt).toBe(true);
    expect(r.vintage).toBe('2024');
    expect(r.leaked).toBe(false);
    expect(r.nfiles).toBe(1);
  });
});

describe('report accounting', () => {
  test('every served row lands in exactly one bucket and unreached rows carry the manifest reason', () => {
    const r = run(`const R = await import(${JSON.stringify(url('report.mjs'))});
      const { Recorder } = await import(${JSON.stringify(url('recorder.mjs'))});
      const rec = new Recorder({});
      const inventory = { series: {
        a: { domain: 'd', levels: { state: { rows: 4, values: 4, suppressed: 0, years: { 2024: 4 } }, county: { rows: 2, values: 2, suppressed: 0, years: { 2024: 2 } } } },
        b: { domain: 'd', levels: { state: { rows: 3, values: 3, suppressed: 0, years: { 2024: 3 } } } },
      } };
      const manifest = { a: { domain: 'd', origin: { backend: 'acs', system: 'census-acs' } }, b: { domain: 'd', origin: { backend: null, system: 'fbi-cde' }, reason: 'backend_pending', rule: 'rule:fbi-cde' } };
      const cell = (id, level, value, res) => rec.cell({ id, level, year: '2024', gid: 'g', race: 'all', served: { value }, res, origin: null, request: 'r' });
      cell('a', 'state', 1, { status: 'MATCH', sub: 'exact' });
      cell('a', 'state', 2, { status: 'TRANSFORM_EXPLAINED', sub: 't' });
      cell('a', 'state', 3, { status: 'MISMATCH', sub: 'value_differs' });
      cell('a', 'state', null, { status: 'SUPPRESSED_BY_POLICY', sub: 'rule_reproduced' });
      // the county level was not run: its 2 rows must be reported as not_run_in_scope, series b has no backend: backend_pending
      const rep = R.buildReport({ manifest, inventory, rec, levelsRun: ['state'], scope: {} });
      console.log(JSON.stringify({ o: rep.overall, a: rep.series.a, b: rep.series.b }))`);
    const { o, a, b } = r;
    expect(o.accounting_gap).toBe(0);
    expect(o.total).toBe(9);
    expect(o.MATCH + o.TRANSFORM_EXPLAINED + o.MISMATCH + o.SUPPRESSED_BY_POLICY + o.NULL_CONFIRMED + o.UNVERIFIABLE).toBe(9);
    expect(o.verified).toBe(2);
    expect(a.unverifiableByReason.not_run_in_scope).toBe(2);
    expect(b.unverifiableByReason.backend_pending).toBe(3);
    expect(o.unverifiable_by_reason.backend_pending).toBe(3);
  });
});

describe('accuracy and reliability metrics (97% thresholds)', () => {
  const j = (code: string) => run(`console.log(JSON.stringify(${code}))`);

  test('accuracy = verified / comparable; the strict number counts UNVERIFIABLE as not verified; nothing comparable gives null', () => {
    const a = j("Q.accuracyOf({ MATCH: 90, TRANSFORM_EXPLAINED: 7, MISMATCH: 3, UNVERIFIABLE: 100, rows: 250 })");
    expect(a.comparable).toBe(100);
    expect(a.accuracy).toBeCloseTo(0.97, 10);
    expect(a.accuracy_strict).toBeCloseTo(97 / 200, 10);
    expect(a.verified_share).toBeCloseTo(97 / 250, 10);
    expect(j("Q.accuracyOf({ UNVERIFIABLE: 50, rows: 50 })").accuracy).toBeNull();
  });

  test('reliability = 1 - unreliable / published, with the displayed and strict companions', () => {
    const r = j("Q.reliabilityOf({ pub: 100, supp: 5, guard: 2, srcflag: 1, cv: 0, dpm: 3, token: 1, caution: 4, unknown: 10, modeled: 0, na: 0, reliable: 70, zeroEst: 0 })");
    expect(r.unreliable).toBe(7);
    expect(r.reliability).toBeCloseTo(0.93, 10);
    expect(r.reliability_displayed).toBeCloseTo(1 - 5 / 98, 10);
    expect(r.reliability_strict).toBeCloseTo(0.83, 10);
    expect(r.remedy_a_cells).toBe(3);   // precision missing: fixable by pulling it from the origin
    expect(r.remedy_b_cells).toBe(4);   // small population: honest handling, not an update
    expect(j("Q.reliabilityOf({ pub: 0, supp: 9, guard: 0, srcflag: 0, cv: 0, dpm: 0, token: 0, caution: 0, unknown: 0, modeled: 0, na: 0, reliable: 0, zeroEst: 0 })").reliability).toBeNull();
  });

  const mk = (id: string, t: object, rel: object) => ({ id, t, rel });
  const quality = (items: any[], patterns: object = {}) =>
    run(`const items = ${JSON.stringify(items)};
      const series = {}, reliability = {};
      for (const it of items) { series[it.id] = { id: it.id, system: 'census-acs', domain: 'd', total: 1000, tally: it.t }; reliability[it.id] = { levels: { county: it.rel } }; }
      console.log(JSON.stringify(Q.buildQuality({ series, reliability, patterns: ${JSON.stringify(patterns)}, manifest: {} })))`);
  const relRec = (o: object = {}) => ({ pub: 1000, supp: 0, guard: 0, srcflag: 0, cv: 0, dpm: 0, token: 0, caution: 0, unknown: 0, modeled: 0, na: 0, reliable: 1000, zeroEst: 0, flags: {}, codes: {}, ...o });

  test('the 97% boundary: exactly 97% passes, anything under fails, either metric flags the series NEEDS UPDATE', () => {
    const rows = quality([
      mk('exactly97', { MATCH: 97, MISMATCH: 3, rows: 1000 }, relRec({ cv: 30 })),
      mk('acc_below', { MATCH: 96, MISMATCH: 4, rows: 1000 }, relRec()),
      mk('rel_below', { MATCH: 100, rows: 1000 }, relRec({ dpm: 31 })),
      mk('both_below', { MATCH: 90, MISMATCH: 10, rows: 1000 }, relRec({ token: 100 })),
      mk('unmeasured', { UNVERIFIABLE: 1000, rows: 1000 }, relRec({ pub: 0 })),
    ], { acc_below: { value_without_origin_estimate: 4 }, both_below: { served_is_100x_origin: 10 } });
    const by = Object.fromEntries(rows.map((r: any) => [r.series, r]));
    expect(by.exactly97.metric).toBeNull();
    expect(by.acc_below.metric).toBe('accuracy');
    expect(by.rel_below.metric).toBe('reliability');
    expect(by.both_below.metric).toBe('both');
    expect(by.unmeasured.metric).toBeNull();                       // nothing comparable and nothing published: not measurable, never "passing" by accident
    expect(by.unmeasured.accuracy).toBeNull();
    expect(by.acc_below.cause).toMatch(/no reproducible origin estimate/);
    expect(by.both_below.cause).toMatch(/unit or scale mix-up/);
    expect(by.both_below.cells_affected).toBe(10 + 100);
    expect(by.rel_below.remedy).toMatch(/^a: pull missing precision/);
    expect(by.both_below.remedy).toMatch(/b: small population/);
  });

  test('roll-ups sum the counts, they never average series percentages', () => {
    const rows = quality([mk('big', { MATCH: 990, MISMATCH: 10, rows: 1000 }, relRec()), mk('small', { MATCH: 1, MISMATCH: 1, rows: 1000 }, relRec({ pub: 10, cv: 5 }))]);
    const g = run(`console.log(JSON.stringify(Q.rollup(${JSON.stringify(rows)}).all))`);
    expect(g.accuracy).toBeCloseTo(991 / 1002, 10);
    expect(g.reliability).toBeCloseTo(1 - 5 / 1010, 10);
    expect(g.below_accuracy).toBe(1);
  });
});

describe('exceptions file and the quality gate', () => {
  const rowsBelow = [
    { series: 'a', metric: 'accuracy', accuracy: 0.9, reliability: 1, cells_affected: 5 },
    { series: 'nea_civ_x', metric: 'reliability', accuracy: 1, reliability: 0.9, cells_affected: 8 },
    { series: 'b', metric: 'both', accuracy: 0.9, reliability: 0.8, cells_affected: 9 },
    { series: 'ok', metric: null, accuracy: 1, reliability: 1, cells_affected: 0 },
  ];
  const ex = (e: object) => ({ reason: 'reviewed: small county populations, flagged on the site', owner: 'datawriter', date: '2026-12-27', ...e });
  const gate = (exceptions: object[], today = '2026-12-28') =>
    run(`console.log(JSON.stringify(Q.evaluateGate({ rows: ${JSON.stringify(rowsBelow)}, exceptionsDoc: { exceptions: ${JSON.stringify(exceptions)} }, today: '${today}' })))`);

  test('without exceptions every series under a threshold fails the gate; a series at or above passes', () => {
    const g = gate([]);
    expect(g.below.map((r: any) => r.series)).toEqual(['a', 'nea_civ_x', 'b']);
    expect(g.failing).toHaveLength(3);
    expect(g.ok).toBe(false);
  });

  test('a reviewed exception (exact series or prefix) lets the gate pass, and it is still reported', () => {
    const g = gate([ex({ series: 'a', metric: 'accuracy' }), ex({ series_prefix: 'nea_civ_', metric: 'reliability' }), ex({ series: 'b', metric: 'both' })]);
    expect(g.ok).toBe(true);
    expect(g.excepted.map((r: any) => r.series)).toEqual(['a', 'nea_civ_x', 'b']);
    expect(g.excepted[0].exception.owner).toBe('datawriter');
  });

  test('an exception covers only the metric it names; "both" needs both', () => {
    const g = gate([ex({ series: 'a', metric: 'reliability' }), ex({ series: 'b', metric: 'accuracy' })]);
    expect(g.failing.map((r: any) => r.series).sort()).toEqual(['a', 'b', 'nea_civ_x']);
    expect(g.failing.find((r: any) => r.series === 'b').gate_reason).toMatch(/no exception for reliability/);
  });

  test('an invalid entry (no owner, short reason, bad date) never excepts and fails the gate', () => {
    const g = gate([ex({ series: 'a', metric: 'accuracy', owner: '' }), ex({ series: 'b', metric: 'both', reason: 'too short' }), ex({ series: 'nea_civ_x', metric: 'reliability', date: '27/12/2026' })]);
    expect(g.errors).toHaveLength(3);
    expect(g.failing).toHaveLength(3);
    expect(g.ok).toBe(false);
  });

  test('an expired exception stops applying and fails; a floor stops an excepted series from getting worse', () => {
    const expired = gate([ex({ series: 'a', metric: 'accuracy', expires: '2026-12-01' })]);
    expect(expired.expired).toHaveLength(1);
    expect(expired.failing.map((r: any) => r.series)).toContain('a');
    const floored = gate([ex({ series: 'a', metric: 'accuracy', floor: 0.95 }), ex({ series: 'nea_civ_x', metric: 'reliability', floor: 0.85 }), ex({ series: 'b', metric: 'both', floor: 0.7 })]);
    // a: accuracy 0.90 is under its floor 0.95 (fails); nea_civ_x: reliability 0.90 is above its floor 0.85; b: 0.90 / 0.80 are above the floor 0.70
    expect(floored.failing.map((r: any) => r.series)).toEqual(['a']);
    expect(floored.failing[0].gate_reason).toMatch(/below the exception floor 95.00%/);
  });

  test('an exception for a series that now meets the threshold is reported as stale', () => {
    const g = gate([ex({ series: 'ok', metric: 'both' }), ex({ series: 'a', metric: 'accuracy' })]);
    expect(g.stale.map((e: any) => e.series)).toEqual(['ok']);
  });

  test('the proposal is a skeleton for review and is not valid until a human completes it', () => {
    const p = run(`const g = Q.evaluateGate({ rows: ${JSON.stringify(rowsBelow)}, exceptionsDoc: { exceptions: [] } });
      const prop = Q.proposeExceptions(g.below.map((r) => ({ ...r, cause: 'c', owner_proposed: 'o' })));
      console.log(JSON.stringify({ n: prop.exceptions.length, errors: Q.validateExceptions(prop).errors.length }))`);
    expect(p.n).toBe(3);
    expect(p.errors).toBe(3);
  });

  test('the baseline check reports quality failures from the gate', () => {
    const r = run(`const report = { generated_at: 'x', scope: { levels: ['state'] }, overall: { total: 1, verified: 1, MISMATCH: 0, SUPPRESSED_BY_POLICY: 0, UNVERIFIABLE: 0, accounting_gap: 0 }, by_system: {}, series: { a: { id: 'a', total: 1, verified: 1, tally: { MISMATCH: 0 } } } };
      const base = B.summarizeForBaseline(report);
      const gate = Q.evaluateGate({ rows: ${JSON.stringify(rowsBelow)}, exceptionsDoc: { exceptions: [] } });
      console.log(JSON.stringify(B.checkAgainstBaseline({ report, baseline: base, gate })))`);
    expect(r.ok).toBe(false);
    expect(r.failures.join('\n')).toMatch(/NEEDS UPDATE a: accuracy below 97%/);
  });
});
