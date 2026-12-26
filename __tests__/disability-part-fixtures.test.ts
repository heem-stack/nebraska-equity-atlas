/**
 * topic-disability-dd, parts IDEA / benefits (SSA, Medicare, HUD) / Medicaid HCBS and Nebraska DD / NSCH: fixture rules.
 * Reads only the small hand-checked fixtures in __tests__/fixtures and the provenance manifests (no network, no large file reads).
 * Rules: suppressed rows are null with a reason (never 0), published percent values stay in 0-100, race slugs are canonical,
 * geography is a valid level, every fixture id has indicator metadata, and no metadata label repeats across the four parts.
 */
import fs from 'fs';
import path from 'path';

const FIX = path.resolve(__dirname, 'fixtures');
const MAN = path.resolve(__dirname, '..', 'scripts', 'data-pull', 'manifests');
const read = (p: string) => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
type Row = { indicator_id: string; geography_id: string; geography_level: string; race_group: string; value: number | null; unit: string; suppressed: boolean; suppression_reason?: string; year: number | string };
const CANON = new Set(['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other']);
const PARTS: Record<string, { fixture: string; meta: string }> = {
  idea: { fixture: 'disability-idea-sample.json', meta: 'disability_idea_indicator_metadata.json' },
  benefits: { fixture: 'disability-benefits-sample.json', meta: 'disability_benefits_indicator_metadata.json' },
  hcbs_dd: { fixture: 'disability-hcbs-dd-sample.json', meta: 'disability_hcbs_dd_indicator_metadata.json' },
  nsch: { fixture: 'disability-nsch-sample.json', meta: 'disability_nsch_indicator_metadata.json' },
};
const rowsOf = (j: unknown): Row[] => (Array.isArray(j) ? j : ((j as { rows: Row[] }).rows ?? []));

describe.each(Object.entries(PARTS))('disability part %s: fixture and metadata', (_name, p) => {
  const rows = rowsOf(read(path.join(FIX, p.fixture)));
  const meta = read(path.join(MAN, p.meta)) as Record<string, { label: string; unit: string; direction: string; comparableAcrossRaces: boolean; definition: string; source: string }>;

  test('fixture is non-empty and contains at least one suppressed row', () => {
    expect(rows.length).toBeGreaterThan(10);
    expect(rows.some((r) => r.suppressed)).toBe(true);
  });
  test('suppressed rows: null value with a reason; published rows: finite value', () => {
    const bad = rows.filter((r) => (r.suppressed ? !(r.value === null && r.suppression_reason) : !Number.isFinite(r.value as number)));
    expect(bad.map((r) => `${r.indicator_id}|${r.year}|${r.race_group}`)).toEqual([]);
  });
  test('percent values within 0-100; levels and race slugs canonical', () => {
    const bad = rows.filter((r) => (r.unit === 'percent' && r.value !== null && (r.value < 0 || r.value > 100)) || !CANON.has(r.race_group) || !['state', 'county', 'place', 'zcta', 'tract'].includes(r.geography_level));
    expect(bad.map((r) => `${r.indicator_id}|${r.geography_level}|${r.race_group}`)).toEqual([]);
  });
  test('no duplicate key inside the fixture', () => {
    const keys = rows.map((r) => [r.indicator_id, r.geography_id, r.year, r.race_group].join('|'));
    expect(new Set(keys).size).toBe(keys.length);
  });
  test('every fixture id has metadata with unit, direction, definition and source', () => {
    const missing = [...new Set(rows.map((r) => r.indicator_id))].filter((id) => !meta[id]);
    expect(missing).toEqual([]);
    for (const id of new Set(rows.map((r) => r.indicator_id))) {
      const m = meta[id];
      expect(['percent_0_100', 'count', 'rate', 'rate_per_100k', 'usd', 'ratio', 'years', 'index']).toContain(m.unit);
      expect(['higher_better', 'lower_better', 'neutral']).toContain(m.direction);
      expect(m.definition.length).toBeGreaterThan(20);
      expect(m.source.length).toBeGreaterThan(5);
    }
  });
});

test('metadata labels are unique across all four parts and the Census/CDC parts', () => {
  const seen = new Map<string, string>();
  const dups: string[] = [];
  for (const f of fs.readdirSync(MAN).filter((x) => /^disability_.*_indicator_metadata\.json$/.test(x))) {
    for (const [id, m] of Object.entries(read(path.join(MAN, f)) as Record<string, { label: string }>)) {
      const k = m.label.toLowerCase();
      if (seen.has(k)) dups.push(`${id} duplicates ${seen.get(k)}`);
      seen.set(k, id);
    }
  }
  expect(dups).toEqual([]);
});
