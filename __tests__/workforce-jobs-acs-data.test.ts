/**
 * topic-workforce-jobs / ACS: invariants of the staged ACS workforce files, the indicator metadata, and an independent fixture of
 * Census values (numerator/denominator re-pulled with an explicit-variable API call, a different path from the generator).
 * No network. Reads the small state+county files only (the tract/ZCTA files are checked by the generator's own intake gates).
 */
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'public', 'data');
const MAN = path.join(ROOT, 'scripts', 'data-pull', 'manifests');
type Row = { indicator_id: string; indicator: string; geography_id: string; geography_level: string; race_group: string; value: number | null; unit: string;
  year: number; moe?: number; numerator?: number; denominator?: number; suppressed: boolean; suppression_reason?: string; reliability?: string; source: string; table: string };
const read = (f: string) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')) as Row[];
const meta = JSON.parse(fs.readFileSync(path.join(MAN, 'workforce_jobs_acs_indicator_metadata.json'), 'utf8')) as Record<string, any>;
const FIX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'workforce-jobs-acs-known-cells.json'), 'utf8')) as
  { indicator_id: string; geography_id: string; year: number; race_group: string; numerator: number; denominator: number; value: number; moe: number | null }[];
const FILES = fs.readdirSync(DATA).filter((f) => /^geo_indicators_workforce_acs_.*_state_county_\d{4}_\d{4}\.json$/.test(f) /* staged data files only; the *_suppressed.json companions are written by the integration step with its own reasons (e.g. high_moe) */);
const CANON = new Set(['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other']);
const REASONS = new Set(['no_estimate', 'zero_population', 'small_denominator', 'numerator_exceeds_denominator']);

describe('indicator metadata', () => {
  const ids = Object.keys(meta);
  test('every staged id has complete, honest metadata', () => {
    expect(ids.length).toBeGreaterThanOrEqual(80);
    for (const id of ids) {
      const m = meta[id];
      expect(m.unit).toBe('percent');
      expect(['higher_better', 'lower_better', 'neutral']).toContain(m.direction);
      expect(typeof m.label).toBe('string');
      expect(m.label.length).toBeGreaterThan(8);
      expect(m.race_basis_note.length).toBeGreaterThan(20);
      expect(m.source).toMatch(/American Community Survey/);
      if (m.comparableAcrossRaces) {
        expect(m.race_basis).toBe('acs_iteration');
        expect(m.race_basis_note).toMatch(/never sum/); // overlapping groups must carry the warning
      } else expect(m.race_basis).toBe('all_race_only');
    }
  });
  test('labels are unique among the new ids (LABEL_DUP) and ACS 1-year labels say so', () => {
    const seen = new Map<string, string>();
    for (const id of ids) {
      const l = meta[id].label.toLowerCase();
      expect(seen.has(l) ? `${id} duplicates ${seen.get(l)}` : null).toBeNull();
      seen.set(l, id);
      if (id.endsWith('_1yr')) expect(meta[id].label).toMatch(/\(ACS 1-year\)$/);
    }
  });
  test('no API key or key-shaped query parameter in any manifest, metadata or script', () => {
    const dir = path.join(ROOT, 'scripts', 'data-pull', 'workforce_jobs', 'acs');
    const files = [path.join(MAN, 'workforce_jobs_acs.json'), path.join(MAN, 'workforce_jobs_acs_indicator_metadata.json'),
      ...fs.readdirSync(dir).filter((f) => /\.(py|md)$/.test(f)).map((f) => path.join(dir, f))];
    for (const f of files) expect(fs.readFileSync(f, 'utf8')).not.toMatch(/[?&](key|api_key)=[A-Za-z0-9]{8,}/);
  });
});

describe('staged state and county files', () => {
  const rows = FILES.flatMap((f) => read(f));
  test('files exist and are large enough to matter', () => {
    expect(FILES.length).toBeGreaterThanOrEqual(10);
    expect(rows.length).toBeGreaterThan(50000);
  });
  test('values are percents in 0-100 with the shipped numerator/denominator; null always carries a reason, never 0', () => {
    const bad: string[] = []; // plain loop (no per-row expect): the files hold about 100,000 rows
    for (const r of rows) {
      const id = `${r.indicator_id}|${r.geography_id}|${r.year}|${r.race_group}`;
      if (!CANON.has(r.race_group) || r.unit !== 'percent') bad.push(`${id} race/unit`);
      if (r.value === null) {
        if (r.suppressed !== true || !REASONS.has(r.suppression_reason as string)) bad.push(`${id} null without reason`);
      } else if (r.suppressed !== false || r.value < 0 || r.value > 100 || (r.denominator as number) < 100 || (r.numerator as number) > (r.denominator as number)
        || Math.abs(r.value - (100 * (r.numerator as number)) / (r.denominator as number)) >= 0.006) bad.push(`${id} value ${r.value} n ${r.numerator} d ${r.denominator}`);
      if (bad.length > 5) break;
    }
    expect(bad).toEqual([]);
  });
  test('no duplicate (indicator, geography, year, race) key', () => {
    const k = new Set<string>(); let dup = 0;
    for (const r of rows) { const key = `${r.indicator_id}|${r.geography_id}|${r.year}|${r.race_group}`; if (k.has(key)) dup++; k.add(key); }
    expect(dup).toBe(0);
  });
  test('every ACS 5-year state/county row has year 2010-2024 and every ACS 1-year row is not 2020', () => {
    let bad = 0;
    for (const r of rows) {
      if (r.source.startsWith('ACS5')) { if (r.year < 2010 || r.year > 2024) bad++; } else if (r.year === 2020 || r.year < 2010) bad++;
    }
    expect(bad).toBe(0);
  });
  test('race-alone groups appear only on the race-iterated measures; the all-race tables never carry race detail', () => {
    let bad = 0;
    for (const r of rows) if ((!meta[r.indicator_id]?.comparableAcrossRaces && r.race_group !== 'all') || !meta[r.indicator_id]) bad++;
    expect(bad).toBe(0);
  });
});

describe('independent Census fixture (explicit-variable API call, cell numbers hard-coded)', () => {
  const idx = new Map<string, Row>();
  for (const f of FILES) for (const r of read(f)) idx.set([r.indicator_id, r.geography_id, r.year, r.race_group].join('|'), r);
  test('fixture is non-trivial', () => expect(FIX.length).toBeGreaterThanOrEqual(40));
  test.each(FIX.map((x) => [`${x.indicator_id} ${x.geography_id} ${x.year} ${x.race_group}`, x] as const))('%s', (_n, x) => {
    const r = idx.get([x.indicator_id, x.geography_id, x.year, x.race_group].join('|'));
    expect(r).toBeDefined();
    expect(r!.numerator).toBe(x.numerator);
    expect(r!.denominator).toBe(x.denominator);
    expect(Math.abs((r!.value as number) - x.value)).toBeLessThan(0.006);
    if (x.moe !== null && r!.moe !== undefined) expect(Math.abs(r!.moe - x.moe)).toBeLessThan(0.016);
  });
});

describe('generator unit tests (python, fixtures only)', () => {
  test('python -m unittest test_acs passes', () => {
    const dir = path.join(ROOT, 'scripts', 'data-pull', 'workforce_jobs', 'acs');
    const py = spawnSync('python', ['-m', 'unittest', 'test_acs'], { cwd: dir, encoding: 'utf8' });
    if (py.error) return; // python not available on this machine: skip
    expect(py.stderr).toMatch(/OK/);
  }, 60000);
});
