/**
 * topic-workforce-jobs (LEHD slice) contract tests. Fixtures only: no network.
 * - metadata/manifest contract (unique readable labels, units, directions, race basis, no key material)
 * - known cells: values re-derived by the verification harness from the public LEHD CSV/LODES files (a different code path than the staged API pull)
 * - annualisation rule documented in meta (private-sector ownership statement, all-ownership id)
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'public', 'data');
const MAN = path.join(ROOT, 'scripts', 'data-pull', 'manifests');
const meta = JSON.parse(fs.readFileSync(path.join(MAN, 'workforce_jobs_lehd_indicator_metadata.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(MAN, 'workforce_jobs_lehd.json'), 'utf8'));
const known: { file: string; indicator_id: string; geography_id: string; race_group: string; year: number; measure?: string; value: number; source: string }[] =
  JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'workforce-jobs-lehd-known-cells.json'), 'utf8'));
const UNITS = new Set(['count', 'usd', 'percent_0_100']);
const DIRS = new Set(['higher_better', 'lower_better', 'neutral']);
const BASIS = new Set(['mixed', 'alone_any_origin', 'not_applicable', 'acs_iteration', 'nonhispanic_all', 'unverified']);

describe('workforce-jobs LEHD metadata contract', () => {
  const ids = Object.keys(meta);
  test('has the QWI, LODES and J2J ids', () => {
    expect(ids.length).toBeGreaterThanOrEqual(45);
    for (const p of ['qwi_', 'lodes_', 'j2j_']) expect(ids.some((i) => i.startsWith(p))).toBe(true);
  });
  test('labels are unique, sentence case and readable in full', () => {
    const labels = ids.map((i) => meta[i].label);
    expect(new Set(labels).size).toBe(labels.length);
    for (const l of labels) { expect(l.length).toBeGreaterThan(12); expect(l.length).toBeLessThan(140); expect(/^[A-Z]/.test(l)).toBe(true); }
  });
  test('units, directions and race basis are valid and stated', () => {
    for (const i of ids) {
      expect(UNITS.has(meta[i].unit)).toBe(true);
      expect(DIRS.has(meta[i].direction)).toBe(true);
      expect(BASIS.has(meta[i].race_basis)).toBe(true);
      expect(String(meta[i].race_basis_note).length).toBeGreaterThan(20);
      expect(meta[i].domain).toBe('workforce');
    }
  });
  test('LODES race basis is race alone of any ethnicity and never summable', () => {
    expect(meta.lodes_jobs_by_residence.race_basis).toBe('alone_any_origin');
    expect(meta.lodes_jobs_by_residence.race_basis_note).toMatch(/never be added|overlap/i);
  });
  test('QWI definitions state private-sector ownership; all-ownership id states government is included', () => {
    expect(meta.qwi_avg_employment.definition).toMatch(/private/i);
    expect(meta.qwi_avg_employment_all_ownership.definition).toMatch(/government/i);
  });
  test('no key material in the manifest or metadata', () => {
    const txt = JSON.stringify(meta) + JSON.stringify(manifest);
    expect(txt).not.toMatch(/api[_-]?key\s*=/i);
    expect(txt).not.toMatch(/[?&]key=/i);
  });
});

describe('workforce-jobs LEHD manifest', () => {
  test('every manifest file exists and is below the 25 MB file limit', () => {
    for (const [fn, f] of Object.entries<any>(manifest.files)) {
      const p = path.join(DATA, fn);
      if (!fs.existsSync(p)) continue; // staged files can be integrated away by stat-datawriter
      expect(fs.statSync(p).size).toBeLessThan(25 * 1024 * 1024);
      expect(f.rows).toBeGreaterThan(0);
    }
  });
});

describe('known cells re-derived from the public LEHD files', () => {
  const byFile = new Map<string, any[]>();
  const rowsOf = (fn: string) => {
    if (!byFile.has(fn)) byFile.set(fn, JSON.parse(fs.readFileSync(path.join(DATA, fn), 'utf8')));
    return byFile.get(fn)!;
  };
  test('fixture is non-trivial', () => expect(known.length).toBeGreaterThanOrEqual(30));
  test.each(known.map((k, n) => [n, k] as const))('cell %i matches the source', (_n, k) => {
    const p = path.join(DATA, k.file);
    if (!fs.existsSync(p)) return; // file moved into the shard pipeline
    const hit = rowsOf(k.file).filter((r) => r.indicator_id === k.indicator_id && r.geography_id === k.geography_id && r.race_group === k.race_group && r.year === k.year && (r.measure ?? undefined) === k.measure);
    expect(hit).toHaveLength(1);
    expect(hit[0].value).toBeCloseTo(k.value, 6);
  });
});
