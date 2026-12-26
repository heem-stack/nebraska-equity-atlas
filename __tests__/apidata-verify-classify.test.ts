/**
 * stat-apidata: classification logic of the api.data.gov / non-Census audit harness.
 * Pure functions with fixtures: no network, no keys.
 */
const { compare, classify, tolerance, ROOT } = require('../scripts/audits/apidata-verify/lib/classify.cjs');
const { redact } = require('../scripts/audits/apidata-verify/lib/http.cjs');
const ledgerMod = require('../scripts/audits/apidata-verify/lib/ledger.cjs');
const { rng, sample, countySample, NE_COUNTIES } = require('../scripts/audits/apidata-verify/lib/served.cjs');

describe('apidata-verify classify', () => {
  test('counts must match exactly, rates within display rounding', () => {
    expect(compare(13631, 13631, 'count').match).toBe(true);
    expect(compare(13632, 13631, 'count').match).toBe(false);
    expect(compare(13527.8, 13527.83, 'per_100k').match).toBe(true);
    expect(compare(13527.8, 13537.8, 'per_100k').match).toBe(false);
    expect(tolerance('percent', 50)).toBeGreaterThan(0.005);
  });

  test('null handling: both null matches, served-missing and source-missing are named', () => {
    expect(classify({ served: null, source: null, unit: 'count' }).match).toBe(true);
    const sm = classify({ served: null, source: 12, unit: 'count' });
    expect(sm.rootCause).toBe(ROOT.served_missing);
    const so = classify({ served: 12, source: null, unit: 'count' });
    expect(so.rootCause).toBe(ROOT.source_missing);
  });

  test('suppression sentinels leaking into served values are critical', () => {
    for (const s of [-666666666, -999999999, -888888888, -222222222]) {
      const r = classify({ served: s, source: null, unit: 'dollars' });
      expect(r.rootCause).toBe(ROOT.sentinel_leak);
      expect(r.severity).toBe('critical');
    }
  });

  test('scale errors are recognised from the ratio', () => {
    expect(classify({ served: 12.5, source: 0.125, unit: 'percent' }).rootCause).toBe(ROOT.unit_x100);
    expect(classify({ served: 0.125, source: 12.5, unit: 'percent' }).rootCause).toBe(ROOT.unit_div100);
    expect(classify({ served: 52000, source: 52, unit: 'count' }).rootCause).toBe(ROOT.unit_x1000);
    expect(classify({ served: 52, source: 52000, unit: 'count' }).rootCause).toBe(ROOT.unit_div1000);
    expect(classify({ served: 400, source: 200, unit: 'count' }).rootCause).toBe(ROOT.double_count);
  });

  test('named hypotheses from the source module win over generic ratios', () => {
    const r = classify({ served: 3451.2, source: 4210.9, unit: 'per_100k', candidates: { denominator_covered_pop: 3451.2 } });
    expect(r.rootCause).toBe(ROOT.denominator_covered_pop);
    expect(r.match).toBe(false);
    const y = classify({ served: 90, source: 100, unit: 'count', candidates: { year_minus1: 90 } });
    expect(y.rootCause).toBe(ROOT.year_minus1);
    const race = classify({ served: 49196, source: 13631, unit: 'count', candidates: { other_race: 49196 } });
    expect(race.rootCause).toBe(ROOT.other_race);
    const hisp = classify({ served: 880, source: 910, unit: 'count', candidates: { hispanic_included: 880 } });
    expect(hisp.rootCause).toBe(ROOT.hispanic_included);
  });

  test('a rate that is not numerator/denominator is flagged as a wrong-base rate', () => {
    const r = classify({ served: 100, source: 150, unit: 'per_100k', servedNum: 30, servedDen: 40000, rateScale: 1e5 });
    expect(r.rootCause).toBe(ROOT.rate_recompute);
  });

  test('severity follows the relative difference', () => {
    expect(classify({ served: 100, source: 300, unit: 'count' }).severity).toBe('critical');
    expect(classify({ served: 100, source: 118, unit: 'count' }).severity).toBe('high');
    expect(classify({ served: 100, source: 103, unit: 'count' }).severity).toBe('medium');
    expect(classify({ served: 1000, source: 1004, unit: 'count' }).severity).toBe('low');
  });

  test('unclassified disagreements stay unclassified (no guessing)', () => {
    const r = classify({ served: 71, source: 100, unit: 'count' });
    expect(r.rootCause).toBe(ROOT.unclassified);
    expect(r.match).toBe(false);
  });
});

describe('apidata-verify ledger and key safety', () => {
  test('record() only emits non-matching rows and tallies both', () => {
    ledgerMod.rows.length = 0; ledgerMod.tallies.clear();
    ledgerMod.record({ family: 't', indicator_id: 'x', source: 's', geo_level: 'state', geo_id: '31', race: 'all', year: 2020, served: 5, source_value: 5, unit: 'count' });
    ledgerMod.record({ family: 't', indicator_id: 'x', source: 's', geo_level: 'state', geo_id: '31', race: 'all', year: 2021, served: 0.6, source_value: 60, unit: 'percent' });
    expect(ledgerMod.rows).toHaveLength(1);
    expect(ledgerMod.rows[0].root_cause).toBe(ROOT.unit_div100);
    expect(ledgerMod.tallies.get('t')).toEqual({ compared: 2, match: 1, mismatch: 1 });
    const csv = ledgerMod.toCsv();
    expect(csv.split('\n')[0]).toBe('series_id,indicator_id,source,geo_level,geo_id,race,year,served_value,source_value,abs_diff,rel_diff,root_cause,severity,pipeline_step,proposed_fix');
  });

  test('redact() strips key-like query values', () => {
    const out = redact('https://api.usa.gov/x?from=01-2019&API_KEY=abcdefghijklmnopqrstuvwxyz0123456789&type=totals');
    expect(out).not.toContain('abcdefghijklmnopqrstuvwxyz0123456789');
    expect(out).toContain('***');
    expect(redact('https://api.census.gov/data?key=0123456789abcdef0123456789abcdef01234567')).not.toMatch(/0123456789abcdef0123456789abcdef01234567/);
  });

  test('ledger CSV contains no key-shaped strings even when a message embeds one', () => {
    ledgerMod.rows.length = 0;
    ledgerMod.record({ family: 'k', indicator_id: 'x', source: 'https://h/y?api_key=ZZZZZZZZZZZZZZZZZZZZZZZZ', geo_level: 'state', geo_id: '31', race: 'all', year: 1, served: 1, source_value: 2, unit: 'count', proposed_fix: 'see key=ZZZZZZZZZZZZZZZZZZZZ' });
    expect(ledgerMod.toCsv()).not.toMatch(/Z{12,}/);
  });
});

describe('apidata-verify seeded sampling is reproducible', () => {
  test('same seed -> same sample, includes the largest counties', () => {
    expect(countySample(14, 7)).toEqual(countySample(14, 7));
    expect(countySample(14, 7)).not.toEqual(countySample(14, 8));
    expect(countySample(14, 7)).toEqual(expect.arrayContaining(['31055', '31109', '31153']));
    expect(NE_COUNTIES).toHaveLength(93);
    expect(sample([1, 2, 3, 4, 5, 6], 3, 1)).toEqual(sample([1, 2, 3, 4, 5, 6], 3, 1));
    const r = rng(5); const a = r(); expect(a).toBeGreaterThanOrEqual(0); expect(a).toBeLessThan(1);
  });
});

// served.cjs reads core + parts via scripts/data-pull/wiring/lib/state-parts.mjs (ES module). Jest cannot load ESM, so these checks run in a child node process
// (same pattern as census-verify-shard-parts.test.ts); the child require()s served.cjs, which require()s the .mjs (Node >= 22.12).
describe('apidata-verify reads core + parts shards (readGeoShardRows)', () => {
  const { execFileSync } = require('child_process');
  const path = require('path');
  const ROOT_DIR = path.resolve(__dirname, '..');
  const run = (code: string): any => {
    const prelude = `import { createRequire } from 'node:module'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const require = createRequire(${JSON.stringify(path.join(ROOT_DIR, 'x.js'))});
const served = require('./scripts/audits/apidata-verify/lib/served.cjs');
const { readGeoShardRows, splitStateShard } = await import('file:///' + ${JSON.stringify(path.join(ROOT_DIR, 'scripts', 'data-pull', 'wiring', 'lib', 'state-parts.mjs').replace(/\\/g, '/'))});`;
    const out = execFileSync(process.execPath, ['--max-old-space-size=1024', '--input-type=module', '-e', `${prelude}\n${code}`], { encoding: 'utf8', maxBuffer: 1 << 28, cwd: ROOT_DIR });
    return JSON.parse(out.trim().split('\n').pop() as string);
  };

  test('Douglas (31055): loadServed rows equal the shard index total (core + any parts)', () => {
    const r = run(`
      const idx = JSON.parse(fs.readFileSync(path.join(served.SHARDS, 'index.json'), 'utf8'));
      const got = served.loadServed('county', '31055').rows;
      const direct = readGeoShardRows(served.SHARDS, 'county', '31055', served.decodeShard);
      console.log(JSON.stringify({ want: idx.levels.county['31055'].rows, got: got.length, same: JSON.stringify(got) === JSON.stringify(direct) }));
    `);
    expect(r.got).toBe(r.want);
    expect(r.same).toBe(true);
  });

  test('a split Douglas shard (core + part with pruned lookup tables) decodes to the unsplit rows', () => {
    const r = run(`
      const src = JSON.parse(fs.readFileSync(path.join(served.SHARDS, 'county', '31055.json'), 'utf8'));
      const domains = [...new Set(src.ind.map((i) => i[2]))];
      const half = domains.slice(0, Math.max(1, Math.floor(domains.length / 2)));
      const outs = splitStateShard(src, { parts: [{ key: 'partone', domains: half }] });
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'apidata-parts-'));
      fs.mkdirSync(path.join(root, 'county'), { recursive: true });
      for (const o of outs) fs.writeFileSync(path.join(root, 'county', o.key ? '31055.' + o.key + '.json' : '31055.json'), JSON.stringify(o.shard));
      fs.writeFileSync(path.join(root, 'county-parts.json'), JSON.stringify({ v: 1, parts: [{ key: 'partone', ids: ['31055'], domains: half }] }));
      const split = readGeoShardRows(root, 'county', '31055', served.decodeShard);
      const whole = served.decodeShard(src);
      const key = (x) => [x.indicator_id, x.race, x.year, x.value, x.suppressed, x.why, x.meas, x.source, JSON.stringify(x.extra)].join('|');
      const a = split.map(key).sort(), b = whole.map(key).sort();
      fs.rmSync(root, { recursive: true, force: true });
      console.log(JSON.stringify({ parts: outs.length, whole: whole.length, split: split.length, equal: JSON.stringify(a) === JSON.stringify(b) }));
    `);
    expect(r.parts).toBeGreaterThan(1);
    expect(r.whole).toBeGreaterThan(1000);
    expect(r.split).toBe(r.whole);
    expect(r.equal).toBe(true);
  });
});
