/**
 * census-verify harness: classification and ACS arithmetic logic, fixtures only (no network, no API key).
 * The harness modules are ES modules, so they are exercised in a child `node` process, as the other .mjs-script tests in this repo do.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const LIB = path.join(ROOT, 'scripts', 'audits', 'census-verify', 'lib');

function run(code: string): any {
  const prelude = `import { classify } from ${JSON.stringify('file:///' + path.join(LIB, 'classify.mjs').replace(/\\/g, '/'))};
import { evaluate, sumVars, cell, isSentinel } from ${JSON.stringify('file:///' + path.join(LIB, 'eval.mjs').replace(/\\/g, '/'))};`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `${prelude}\n${code}`], { encoding: 'utf8' });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

const rate = (api: number | null, extra: Record<string, unknown> = {}) => ({ value: api, kind: 'rate', den: 5000, ...extra });

describe('census-verify classify()', () => {
  const c = (served: object, api: object, alts: object[] = []) =>
    run(`console.log(JSON.stringify(classify({ served: ${JSON.stringify(served)}, api: ${JSON.stringify(api)}, alts: ${JSON.stringify(alts)} })))`);

  test('exact and display-rounded values match', () => {
    expect(c({ value: 12.34 }, rate(12.3412)).status).toBe('match');
    expect(c({ value: 12.3 }, rate(12.3412)).status).toBe('rounding');
    expect(c({ value: 12 }, rate(12.3412)).status).toBe('rounding');
  });

  test('a real difference is a mismatch with a severity', () => {
    const r = c({ value: 15.0 }, rate(12.0));
    expect(r.status).toBe('mismatch');
    expect(r.root_cause).toBe('unexplained_numeric_difference');
    expect(['high', 'critical']).toContain(r.severity);
  });

  test('percent vs fraction and x1000 scale errors are named', () => {
    expect(c({ value: 0.2415 }, rate(24.15)).root_cause).toBe('unit_scale_percent_fraction_rate');
    expect(c({ value: 2415 }, rate(2.415)).root_cause).toBe('unit_scale_percent_fraction_rate');
    expect(c({ value: 0.2415 }, rate(24.15)).severity).toBe('critical');
  });

  test('a zero API value never triggers a scale diagnosis', () => {
    const r = c({ value: 5 }, rate(0));
    expect(r.status).toBe('mismatch');
    expect(r.root_cause).toBe('unexplained_numeric_difference');
  });

  test('Census sentinels served as numbers are critical leaks', () => {
    for (const s of [-666666666, -555555555, -222222222, -999999999]) {
      const r = c({ value: s }, rate(10));
      expect(r.root_cause).toBe('margin_of_error_or_suppression_sentinel_leaked_as_value');
      expect(r.severity).toBe('critical');
    }
  });

  test('a value where the API has no estimate is critical; null vs null matches', () => {
    expect(c({ value: 44.4 }, rate(null)).root_cause).toBe('served_value_but_api_has_no_estimate');
    expect(c({ value: null, suppressed: true }, rate(null)).status).toBe('match');
  });

  test('suppression: honoured when the site rule fires, flagged when it does not, gap when unflagged', () => {
    expect(c({ value: null, suppressed: true, reason: 'low_n' }, rate(30, { den: 40, suppressByRule: 'low_n' })).status).toBe('suppressed_ok');
    const over = c({ value: null, suppressed: true, reason: 'low_n' }, rate(30, { den: 5000 }));
    expect(over.status).toBe('coverage_gap');
    expect(over.severity).toBe('low');
    expect(c({ value: null }, rate(30)).root_cause).toBe('served_null_unsuppressed_api_has_value');
  });

  test('race swaps, White alone vs non-Hispanic, and year-label offsets are diagnosed from alternatives', () => {
    expect(c({ value: 26.63 }, rate(8.31), [{ label: 'race:black', value: 26.63 }]).root_cause).toBe('wrong_race_code_or_race_overlap');
    expect(c({ value: 9.1 }, rate(8.31), [{ label: 'white_alone_incl_hispanic', value: 9.1 }]).root_cause).toBe('white_alone_vs_white_non_hispanic');
    expect(c({ value: 11.0 }, rate(10.0), [{ label: 'year:-1', value: 11.0 }]).root_cause).toBe('vintage_year_label_off_by_one');
  });

  test('median kind uses a dollar tolerance and flags bracket-coded values', () => {
    expect(c({ value: 61000 }, { value: 61000.4, kind: 'median' }).status).toBe('match');
    const r = c({ value: 250001 + 5 }, { value: 250001, kind: 'median', coded: 'top_coded' });
    expect(r.status).toBe('mismatch');
  });
});

describe('census-verify evaluate()', () => {
  const ev = (spec: object, vars: object) => run(`console.log(JSON.stringify(evaluate(${JSON.stringify(spec)}, ${JSON.stringify(vars)})))`);
  const V = (E: number, M = 0) => ({ E, M });

  test('rate = 100 * sum(num) / sum(den), with the Census proportion MOE', () => {
    const r = ev({ kind: 'rate', num: [2, 3], den: [1] }, { 1: V(1000, 50), 2: V(300, 30), 3: V(200, 20) });
    expect(r.value).toBeCloseTo(50, 10);
    expect(r.num).toBe(500);
    expect(r.den).toBe(1000);
    expect(r.moe).toBeGreaterThan(0);
  });

  test('den minus lines are subtracted; a non-positive denominator is flagged, not divided', () => {
    const r = ev({ kind: 'rate', num: [3], den: [1], denMinus: [2] }, { 1: V(100), 2: V(20), 3: V(40) });
    expect(r.value).toBeCloseTo(50, 10);
    expect(ev({ kind: 'rate', num: [2], den: [1] }, { 1: V(0), 2: V(0) }).zeroDen).toBe(true);
  });

  test('a null component cell nulls the whole value (sentinel never enters arithmetic)', () => {
    expect(ev({ kind: 'rate', num: [2], den: [1] }, { 1: { E: null, M: null }, 2: V(5) })).toBeNull();
    expect(run(`console.log(JSON.stringify([cell('-666666666'), cell('-555555555').sentinel, cell('1234').v, cell(null).v, isSentinel(-222222222)]))`)).toEqual([{ v: null, sentinel: true, code: -666666666 }, true, 1234, null, true]);
  });

  test('median and ratio kinds; ratio is undefined at a bracket edge', () => {
    expect(ev({ kind: 'median', var: 1 }, { 1: { E: 61000, M: 900, EA: '250,000+' } }).coded).toBe('top_coded');
    expect(ev({ kind: 'median', var: 1 }, { 1: V(61000, 900) }).value).toBe(61000);
    expect(ev({ kind: 'ratio', num: [6], den: [3] }, { 3: V(50000), 6: V(40000) }).value).toBeCloseTo(0.8, 10);
    expect(ev({ kind: 'ratio', num: [6], den: [3] }, { 3: V(250001), 6: V(40000) }).value).toBeNull();
  });

  test('all-race sum of race tables A..G adds estimates and combines MOEs in quadrature', () => {
    const out = run(`console.log(JSON.stringify(sumVars([{ 1: { E: 10, M: 3 } }, { 1: { E: 20, M: 4 } }], [1])))`);
    expect(out[1].E).toBe(30);
    expect(out[1].M).toBeCloseTo(5, 10);
  });
});

describe('census-verify table-driven config specs', () => {
  const SPECS = path.join(ROOT, 'scripts', 'audits', 'census-verify', 'lib', 'specs.mjs');
  const load = () => {
    const code = `import { loadConfigSpecs } from ${JSON.stringify('file:///' + SPECS.replace(/\\/g, '/'))};
      const s = loadConfigSpecs();
      console.log(JSON.stringify({ n: s.length, bad: s.filter((x) => !x.id || !x.table || !['rate','count','median','ratio'].includes(x.kind) || !['iter','all'].includes(x.mode)
        || (x.kind === 'rate' && !(Array.isArray(x.num) && Array.isArray(x.den))) || (x.kind === 'count' && !Array.isArray(x.vars)) || (x.kind === 'median' && typeof x.var !== 'number')).map((x) => x.id),
        ids: s.map((x) => x.id + '|' + x.mode) }));`;
    return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' }).trim().split('\n').pop() as string);
  };

  test('every spec in config/*.json is well formed (id, table, kind, mode, lines)', () => {
    const r = load();
    expect(r.n).toBeGreaterThan(0);
    expect(r.bad).toEqual([]);
  });

  test('no (indicator id, mode) is declared twice (a duplicate would silently shadow)', () => {
    const r = load();
    const seen = new Set<string>();
    const dup: string[] = [];
    for (const k of r.ids as string[]) { if (seen.has(k)) dup.push(k); seen.add(k); }
    expect(dup).toEqual([]);
  });
});
