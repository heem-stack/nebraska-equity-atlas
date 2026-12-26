/**
 * topic-econ-dev (API-only scope): invariants of the two BEA files staged from the BEA API (no network, no key).
 * Known cells were read from the BEA API responses (Regional PARPP, NIPA T20304) independently of the builder.
 */
import fs from 'fs';
import path from 'path';

const DATA = path.resolve(__dirname, '..', 'public', 'data');
const MAN = path.resolve(__dirname, '..', 'scripts', 'data-pull', 'manifests');
type Row = {
  indicator_id: string; geography_id: string; geography_name: string; geo_type: string; geography_level: string; race_group: string;
  value: number | null; year: number; unit: string; suppressed: boolean; source_flag?: string; table: string; domain: string; period: string; source: string;
};
type Meta = { label: string; unit: string; direction: string; domain: string; race_basis: string; precision_basis: string; precision_coverage: { value_rows: number; with_moe: number }; definition: string };
const PORTION = 'geo_indicators_econdev_bea_api_state_portion_rpp_2010_2025.json';
const PCE = 'geo_indicators_econdev_bea_api_us_pce_price_2010_2025.json';
const read = (f: string) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')) as Row[];
const META = JSON.parse(fs.readFileSync(path.join(MAN, 'econ_dev_bea_api_indicator_metadata.json'), 'utf8')) as Record<string, Meta>;
const MANIFEST = JSON.parse(fs.readFileSync(path.join(MAN, 'econ_dev_bea_api.json'), 'utf8')) as { entries: { output_file: string; rows: number; indicators: string[] }[] };
const cell = (rows: Row[], id: string, year: number) => rows.find((r) => r.indicator_id === id && r.year === year);

describe('portion regional price parities (PARPP / PAIRPD)', () => {
  const rows = read(PORTION);
  test('192 rows, 12 ids x 16 years, all on the Nebraska state geography with their own ids', () => {
    expect(rows.length).toBe(192);
    expect(new Set(rows.map((r) => r.indicator_id)).size).toBe(12);
    for (const r of rows) {
      expect(r.geography_id).toBe('31');
      expect(r.geo_type).toBe('state');
      expect(r.race_group).toBe('all');
      expect(r.unit).toBe('index');
      expect(r.indicator_id).toMatch(/^econdev_bea_(parpp|pairpd)_(metro|nonmetro)_portion_/);
      expect(r.year).toBeGreaterThanOrEqual(2010);
      expect(r.year).toBeLessThanOrEqual(2025);
    }
  });
  test('known cells from the API: metro and nonmetro portion all-items RPP', () => {
    expect(cell(rows, 'econdev_bea_parpp_metro_portion_all_items', 2010)?.value).toBeCloseTo(95.49, 3);
    expect(cell(rows, 'econdev_bea_parpp_metro_portion_all_items', 2022)?.value).toBeCloseTo(92.074, 3);
    expect(cell(rows, 'econdev_bea_parpp_nonmetro_portion_all_items', 2010)?.value).toBeCloseTo(86.346, 3);
    expect(cell(rows, 'econdev_bea_parpp_nonmetro_portion_all_items', 2022)?.value).toBeCloseTo(85.441, 3);
  });
  test('metro portion prices above the nonmetro portion every year', () => {
    for (let y = 2010; y <= 2025; y++) {
      const m = cell(rows, 'econdev_bea_parpp_metro_portion_all_items', y)?.value as number;
      const n = cell(rows, 'econdev_bea_parpp_nonmetro_portion_all_items', y)?.value as number;
      expect(m).toBeGreaterThan(n);
    }
  });
  test('no value is 0 or negative (a withheld cell would be null with a source_flag)', () => {
    for (const r of rows) {
      if (r.value === null) { expect(r.suppressed).toBe(true); expect(r.source_flag).toMatch(/^\(/); } else { expect(r.suppressed).toBe(false); expect(r.value).toBeGreaterThan(0); }
    }
  });
});

describe('national PCE price indexes (NIPA Table 2.3.4)', () => {
  const rows = read(PCE);
  test('192 rows, 12 ids x 16 years, United States, 2017 = 100', () => {
    expect(rows.length).toBe(192);
    for (const r of rows) {
      expect(r.geo_type).toBe('us');
      expect(r.geography_name).toBe('United States');
      expect(r.unit).toBe('index');
      expect(r.table).toMatch(/^NIPA T20304:\d+$/);
      expect(r.source).toMatch(/NIPA/);
    }
    for (const id of new Set(rows.map((r) => r.indicator_id))) expect(cell(rows, id, 2017)?.value).toBeCloseTo(100, 1);
  });
  test('known cells from the API', () => {
    expect(cell(rows, 'econdev_bea_nipa_pce_price_index_total', 2010)?.value).toBeCloseTo(90.514, 3);
    expect(cell(rows, 'econdev_bea_nipa_pce_price_index_total', 2022)?.value).toBeCloseTo(116.038, 3);
    expect(cell(rows, 'econdev_bea_nipa_pce_price_index_services', 2022)?.value).toBeCloseTo(116.978, 3);
  });
  test('the national series says it is not a Nebraska price level', () => {
    for (const id of new Set(rows.map((r) => r.indicator_id))) expect(META[id].definition).toMatch(/NATIONAL series/);
  });
});

describe('metadata and manifest', () => {
  test('every staged id has metadata with the project precision fields, and every metadata id is staged', () => {
    const staged = new Set([...read(PORTION), ...read(PCE)].map((r) => r.indicator_id));
    expect(Object.keys(META).sort()).toEqual([...staged].sort());
    for (const id of staged) {
      const m = META[id];
      expect(m.domain).toBe('economics');
      expect(m.race_basis).toBe('none');
      expect(m.precision_basis).toBe('source_publishes_none');
      expect(m.precision_coverage.with_moe).toBe(0);
      expect(m.precision_coverage.value_rows).toBe(16);
      expect(['higher_better', 'lower_better', 'neutral']).toContain(m.direction);
    }
  });
  test('labels are unique and manifest row counts match the files', () => {
    const labels = Object.values(META).map((m) => m.label.toLowerCase());
    expect(new Set(labels).size).toBe(labels.length);
    for (const e of MANIFEST.entries) expect(e.rows).toBe(read(e.output_file).length);
  });
  test('ids do not collide with the registered econdev_bea ids', () => {
    const reg = JSON.parse(fs.readFileSync(path.join(MAN, 'econ_dev_bea_indicator_metadata.json'), 'utf8')) as Record<string, unknown>;
    for (const id of Object.keys(META)) expect(reg[id]).toBeUndefined();
  });
});
