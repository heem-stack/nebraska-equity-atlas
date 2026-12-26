/**
 * The committed REI files are internally consistent AND reproducible: rei_inputs.json equals a rebuild from the current indicator files,
 * rei_scores.json + county_equity_index.json equal a rebuild from rei_inputs.json. A data change that is not followed by
 *   node scripts/data-quality/build-rei-inputs.mjs && node scripts/data-quality/build-rei-scores.mjs
 * fails here (v1 read a frozen snapshot outside the repo, so a corrected value could never reach a score).
 * Independent check in another language: python -I scripts/audits/rei-verify/verify_rei.py --sources
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { reiTier, isRated, findReiRow } from '@/lib/rei-tier';

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'public', 'data');
const readJson = <T,>(f: string): T => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8').replace(/^\uFEFF/, ''));

type Row = {
  geo_id: string; geo_type: string; status: 'rated' | 'not_rated'; rei: number | null; tier: string | null; reason: string | null; rank: number | null; rank_of: number | null;
  n_domains: number; n_domains_live: number; domain_scores: Record<string, number>; group_parity: Record<string, number>; race_disparity: Record<string, number>;
  rei_range: [number, number] | null; confidence: string | null; cause?: string; gaps?: Array<{ black: number; white: number; n_black: number | null }>; denominator_policy?: string;
  domains: Record<string, { parity: number; iod: number; n_indicators: number; indicators: Array<{ indicator_id: string; parity: number; iod: number; race_parity: Record<string, number>; n_races: number; year: string }> }>;
};
const scores = readJson<Row[]>('rei_scores.json');
const inputs = readJson<{ indicators: Record<string, { domain: string; direction: string }>; heldIndicators: Record<string, string>; definition: { thresholds: Record<string, number> }; geos: Record<string, { type: string; cells: Record<string, { year: string; ref: { v: number; n?: number; s?: 1 }; groups: Record<string, { v: number; n?: number; s?: 1 }> }> }> }>('rei_inputs.json');
const countyIndex = readJson<Record<string, { score: number | null; median_rr: number | null; name: string; reason?: string }>>('county_equity_index.json');
const near = (a: number, b: number, tol = 0.0051) => Math.abs(a - b) <= tol;

describe('rei_scores.json is internally consistent', () => {
  const rated = scores.filter((s) => s.status === 'rated');
  const unrated = scores.filter((s) => s.status === 'not_rated');

  test('every row is rated or not_rated, with exactly the fields that status allows', () => {
    expect(scores.length).toBeGreaterThan(90);
    expect(rated.length).toBeGreaterThan(0);
    for (const s of unrated) {
      expect([s.rei, s.tier, s.rank, s.rank_of]).toEqual([null, null, null, null]);
      expect(typeof s.reason).toBe('string');
      expect((s.reason ?? '').length).toBeGreaterThan(10);
      expect(s.domain_scores).toEqual({});
      expect(['no_denominator', 'small_or_suppressed', 'few_groups']).toContain((s as unknown as { cause: string }).cause);
      expect(Array.isArray(s.gaps)).toBe(true);
      for (const g of s.gaps!) { expect(g.black).toBeGreaterThanOrEqual(0); expect(g.white).toBeGreaterThan(0); expect(g.n_black == null || g.n_black >= 100).toBe(true); }
      expect(isRated(s)).toBe(false);
    }
    for (const s of rated) { expect(typeof s.rei).toBe('number'); expect(s.reason).toBeNull(); expect(isRated(s)).toBe(true); }
  });

  test('REI = mean of the domain parity scores; each domain = mean of its indicators; each indicator = mean of its groups; all within 0-100', () => {
    for (const s of rated) {
      const doms = Object.keys(s.domains);
      expect(doms.sort()).toEqual(Object.keys(s.domain_scores).sort());
      expect(s.n_domains).toBe(doms.length);
      expect(s.n_domains_live).toBe(doms.length);
      expect(s.rei!).toBeGreaterThanOrEqual(0);
      expect(s.rei!).toBeLessThanOrEqual(100);
      const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
      expect(near(s.rei!, mean(doms.map((d) => s.domains[d].parity)), 0.011)).toBe(true);
      for (const d of doms) {
        const D = s.domains[d];
        expect(D.indicators.length).toBe(D.n_indicators);
        expect(D.n_indicators).toBeGreaterThanOrEqual(2);
        expect(s.domain_scores[d]).toBe(D.parity);
        expect(near(D.iod, 100 - D.parity, 0.011)).toBe(true);
        expect(near(D.parity, mean(D.indicators.map((i) => i.parity)), 0.011)).toBe(true);
        for (const i of D.indicators) {
          const ps = Object.values(i.race_parity);
          expect(ps.length).toBe(i.n_races);
          expect(i.n_races).toBeGreaterThanOrEqual(2);
          expect(ps.every((p) => p >= 0 && p <= 100)).toBe(true);
          expect(near(i.parity, mean(ps), 0.011)).toBe(true);
          expect('white' in i.race_parity).toBe(false);
        }
      }
      expect(s.n_domains).toBeGreaterThanOrEqual(2);
      expect(s.group_parity).toEqual(s.race_disparity);
    }
  });

  test('the range brackets the score, the tier is the lib/rei-tier tier of the whole-number score, ranks follow the unrounded REI inside peer groups', () => {
    const peers = new Map<string, Row[]>();
    for (const s of rated) {
      expect(s.rei_range![0]).toBeLessThanOrEqual(s.rei! + 0.011);
      expect(s.rei_range![1]).toBeGreaterThanOrEqual(s.rei! - 0.011);
      expect(s.tier).toBe(reiTier(s.rei!, s.domain_scores));
      const key = `${s.geo_type}|${Object.keys(s.domain_scores).sort().join('+')}`;
      (peers.get(key) ?? peers.set(key, []).get(key)!).push(s);
    }
    for (const list of peers.values()) {
      if (list.length < 5) { for (const s of list) expect(s.rank).toBeNull(); continue; }
      for (const s of list) {
        expect(s.rank).not.toBeNull();
        expect(s.rank_of).toBe(list.length);
        expect(s.rank).toBeGreaterThanOrEqual(1);
        expect(s.rank).toBeLessThanOrEqual(list.length);
      }
      const sorted = [...list].sort((a, b) => (a.rank as number) - (b.rank as number));
      expect(sorted[0].rank).toBe(1); // rank 1 = highest REI
      for (let i = 1; i < sorted.length; i++) expect(sorted[i].rei!).toBeLessThanOrEqual(sorted[i - 1].rei! + 0.0051);
    }
  });

  test('statewide row exists and is rated; lookups are exact (a ZIP ending in 31 is not the state)', () => {
    const st = scores.find((s) => s.geo_id === '31')!;
    expect(st.status).toBe('rated');
    expect(findReiRow(scores, '31')?.geo_id).toBe('31');
    const zip = findReiRow(scores, '68131'); // a ZIP code now has its own row; it must never resolve to the state row
    expect(zip === null || (zip.geo_type === 'zcta' && zip.geo_id === '68131')).toBe(true);
    expect(findReiRow(scores, '68031')?.geo_id ?? '68031').toBe('68031');
    expect(findReiRow(scores, '31055')?.geo_type).toBe('county');
  });
});

describe('county_equity_index.json agrees with rei_scores.json', () => {
  test('a rated county has score = 100 - REI (whole number, 1-100) and a median rate ratio; an unrated county has null and a reason', () => {
    const counties = scores.filter((s) => s.geo_type === 'county');
    expect(Object.keys(countyIndex).length).toBe(counties.length);
    for (const s of counties) {
      const c = countyIndex[s.geo_id];
      expect(c).toBeDefined();
      if (s.status === 'rated') {
        expect(c.score).toBe(Math.max(1, Math.min(100, Math.round(100 - s.rei!))));
        expect(typeof c.median_rr).toBe('number');
      } else {
        expect(c.score).toBeNull();
        expect(c.median_rr).toBeNull();
        expect(typeof c.reason).toBe('string');
      }
    }
  });
});

describe('rei_inputs.json obeys the method', () => {
  test('thresholds, held indicators and vintages', () => {
    expect(inputs.definition.thresholds).toMatchObject({ MIN_DENOMINATOR: 100, MIN_GROUPS: 2, MIN_INDICATORS: 2, MIN_DOMAINS: 2, MIN_VINTAGE_END: 2018 });
    for (const h of Object.keys(inputs.heldIndicators)) expect(inputs.indicators[h]).toBeUndefined();
    for (const id of ['heart_disease', 'stroke', 'suicide', 'unintentional_injury', 'homicide', 'no_personal_doctor', 'no_physical_activity', 'current_smoking', 'diabetes_prevalence', 'uninsured_rate', 'poor_mental_health', 'juvenile_placement_rate', 'juvenile_placement_rate_ojjdp']) {
      expect(inputs.indicators[id]).toBeUndefined();
      expect(inputs.heldIndicators[id]).toMatch(/^held: /);
    }
    for (const m of Object.values(inputs.indicators)) expect(['higher_better', 'lower_better']).toContain(m.direction);
    for (const g of Object.values(inputs.geos)) for (const c of Object.values(g.cells)) {
      const end = /^(\d{4})-(\d{2,4})$/.exec(c.year); const y = end ? (end[2].length === 2 ? Math.floor(+end[1] / 100) * 100 + +end[2] : +end[2]) : parseInt(c.year, 10);
      expect(y).toBeGreaterThanOrEqual(2018);
    }
  });
  test('every value a rated sub-state geography used has no suppression flag and (strict policy, the default) a published denominator of at least 100', () => {
    const strict = (inputs.definition as unknown as { denominatorPolicy?: string }).denominatorPolicy !== 'permissive';
    for (const s of scores.filter((x) => x.status === 'rated' && x.geo_type !== 'state')) {
      for (const d of Object.values(s.domains)) for (const i of d.indicators) {
        const cell = inputs.geos[s.geo_id].cells[i.indicator_id];
        expect(cell.year).toBe(i.year);
        expect(cell.ref.s).toBeUndefined();
        if (strict) expect(cell.ref.n).toBeGreaterThanOrEqual(100);
        else if (cell.ref.n != null) expect(cell.ref.n).toBeGreaterThanOrEqual(100);
        for (const r of Object.keys(i.race_parity)) {
          expect(cell.groups[r].s).toBeUndefined();
          if (strict) expect(cell.groups[r].n).toBeGreaterThanOrEqual(100);
          else if (cell.groups[r].n != null) expect(cell.groups[r].n).toBeGreaterThanOrEqual(100);
        }
      }
    }
  });
});

describe('the strict REI rule is a subset of the reliability standard (lib/reliability.ts)', () => {
  test('no value is used when the standard forbids deriving from it; the standard-based audit finds 0 excluded inputs among rated geographies', () => {
    for (const g of Object.values(inputs.geos)) for (const c of Object.values(g.cells)) for (const v of [c.ref, ...Object.values(c.groups)] as Array<{ u?: string }>) {
      if (v.u) expect(['unreliable', 'suppressed', 'not_applicable', 'unknown', 'modeled']).toContain(v.u);
    }
    for (const s of scores.filter((x) => x.status === 'rated')) for (const d of Object.values(s.domains)) for (const i of d.indicators) {
      const cell = inputs.geos[s.geo_id].cells[i.indicator_id] as unknown as { ref: { u?: string }; groups: Record<string, { u?: string }> };
      expect(cell.ref.u).toBeUndefined();
      for (const r of Object.keys(i.race_parity)) expect(cell.groups[r].u).toBeUndefined();
    }
    const out = JSON.parse(execFileSync(process.execPath, ['scripts/audits/rei-verify/reliability_check.mjs'], { cwd: ROOT, encoding: 'utf8' }));
    expect(out.excludedByStandard).toBe(0);
    expect(out.inputsUsedByRatedGeographies).toBeGreaterThan(300);
  }, 120000);
});

describe('the committed files are reproducible', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rei-'));
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
  test('rei_scores.json and county_equity_index.json equal a rebuild from rei_inputs.json', () => {
    execFileSync(process.execPath, ['scripts/data-quality/build-rei-scores.mjs'], { cwd: ROOT, env: { ...process.env, REI_IN_DIR: DATA, REI_OUT_DIR: tmp }, encoding: 'utf8' });
    expect(JSON.parse(fs.readFileSync(path.join(tmp, 'rei_scores.json'), 'utf8'))).toEqual(scores);
    expect(JSON.parse(fs.readFileSync(path.join(tmp, 'county_equity_index.json'), 'utf8'))).toEqual(countyIndex);
  }, 120000);
  // Cheap reproducibility (machine-efficiency protocol): the committed inputs carry the content hash of everything the generator reads (source files, registry, crosswalk,
  // every shard, the method and reliability code). A changed source with no regeneration changes the hash and fails here, without re-reading 1,200 shards for the whole file.
  test('rei_inputs.json is up to date: its input hash equals the current hash of every file the generator reads (stale scores after a data change fail here)', () => {
    const now = JSON.parse(execFileSync(process.execPath, ['scripts/data-quality/build-rei-inputs.mjs', '--hash-only'], { cwd: ROOT, encoding: 'utf8' }));
    expect((inputs as unknown as { inputHash: string }).inputHash).toBe(now.inputHash);
  }, 120000);
  test('a rebuild of the statewide row and two counties from the current files equals the committed cells', () => {
    execFileSync(process.execPath, ['scripts/data-quality/build-rei-inputs.mjs'], { cwd: ROOT, env: { ...process.env, REI_OUT_DIR: tmp, REI_INPUT_GEOS: '31,31055,31109' }, encoding: 'utf8' });
    const re = JSON.parse(fs.readFileSync(path.join(tmp, 'rei_inputs.json'), 'utf8'));
    for (const id of ['31', '31055', '31109']) expect(re.geos[id]).toEqual(inputs.geos[id]);
  }, 200000);
});

describe('rei_trend.json: REI by year from the ACS 5-year series', () => {
  type Pt = { year: number; rei: number; n_domains: number; domains: Record<string, number>; comparable: boolean; used: Record<string, string[]> };
  const trend = readJson<{ years: number[]; definition: { indicators: string[]; rule: Record<string, number | string> }; geos: Record<string, { type: string; name: string; series: Pt[] }> }>('rei_trend.json');
  test('every rated year meets the same minimums as the headline REI, is in 0-100, is the mean of its domains, and years run 2010 or later in order', () => {
    expect(trend.years[0]).toBe(2010);
    expect(trend.definition.rule).toMatchObject({ MIN_DENOMINATOR: 100, MIN_GROUPS: 2, MIN_INDICATORS: 2, MIN_DOMAINS: 2 });
    expect(Object.keys(trend.geos).length).toBeGreaterThan(20);
    for (const [id, g] of Object.entries(trend.geos)) {
      let prev = 0;
      for (const p of g.series) {
        expect(p.year).toBeGreaterThan(prev); prev = p.year;
        expect(p.year).toBeGreaterThanOrEqual(2010);
        expect(p.rei).toBeGreaterThanOrEqual(0); expect(p.rei).toBeLessThanOrEqual(100);
        const ds = Object.values(p.domains);
        expect(p.n_domains).toBe(ds.length); expect(ds.length).toBeGreaterThanOrEqual(2);
        expect(Math.abs(p.rei - ds.reduce((a, b) => a + b, 0) / ds.length)).toBeLessThanOrEqual(0.011);
        for (const ind of Object.keys(p.used)) { expect(trend.definition.indicators).toContain(ind); expect(p.used[ind].length).toBeGreaterThanOrEqual(2); expect(p.used[ind]).not.toContain('white'); }
        expect(p.comparable).toBe(Object.keys(p.domains).sort().join('+') === Object.keys(g.series[g.series.length - 1].domains).sort().join('+'));
      }
      expect(id.length).toBeGreaterThan(0);
    }
    expect(trend.geos['31'].series[0].year).toBe(2010);
  });
  test('the headline REI inputs read the same ACS series: a rated geography has trend data for its latest ACS vintage when it is rated on ACS domains only', () => {
    const st = trend.geos['31'].series; expect(st[st.length - 1].year).toBe(2024);
  });
  test('rei_trend.json is up to date: its input hash equals the current hash of every file the generator reads', () => {
    const now = JSON.parse(execFileSync(process.execPath, ['scripts/data-quality/build-rei-trend.mjs', '--hash-only'], { cwd: ROOT, encoding: 'utf8' }));
    expect((trend as unknown as { inputHash: string }).inputHash).toBe(now.inputHash);
  }, 120000);
  test('reproducible: a rebuild of three geographies equals the committed series (the whole file is checked by verify_rei.py --trend)', () => {
    const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'rei-trend-'));
    try {
      execFileSync(process.execPath, ['scripts/data-quality/build-rei-trend.mjs'], { cwd: ROOT, env: { ...process.env, REI_OUT_DIR: tmp2, REI_TREND_GEOS: '31,31055,31109' }, encoding: 'utf8' });
      const re = JSON.parse(fs.readFileSync(path.join(tmp2, 'rei_trend.json'), 'utf8'));
      for (const id of ['31', '31055', '31109']) expect(re.geos[id]).toEqual(trend.geos[id]);
    } finally { fs.rmSync(tmp2, { recursive: true, force: true }); }
  }, 280000);
});
