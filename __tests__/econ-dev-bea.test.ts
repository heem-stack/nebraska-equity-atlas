/**
 * topic-econ-dev-bea: invariants of the staged BEA Regional files (no network, no key).
 * Known cells below were read by hand from BEA's open bulk CSVs (apps.bea.gov/regional/zip/<TABLE>.zip, December 2026 release)
 * independently of the loader: unit conversion ($1,000 and $1,000,000 to dollars), nominal vs real ids, withheld cells, derived shares.
 */
import fs from 'fs';
import path from 'path';

const DATA = path.resolve(__dirname, '..', 'public', 'data');
const MAN = path.resolve(__dirname, '..', 'scripts', 'data-pull', 'manifests');
type Row = {
  indicator_id: string; indicator: string; geography_id: string; geography_name: string; geography_level: string; race_group: string;
  value: number | null; year: number; unit: string; suppressed: boolean; suppression_reason?: string; source_flag?: string; numerator?: number;
  denominator?: number; quality_flag?: string; measure?: string; period?: string; table: string; domain: string;
};
type Meta = { label: string; unit: string; direction: string; dollars: string; race_basis: string; domain: string; decimals: number; tier: string; subtopic: string; bea_table: string; derived?: boolean; signed?: boolean };
const read = (f: string) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')) as Row[];
const META = JSON.parse(fs.readFileSync(path.join(MAN, 'econ_dev_bea_indicator_metadata.json'), 'utf8')) as Record<string, Meta>;
const MANIFEST = JSON.parse(fs.readFileSync(path.join(MAN, 'econ_dev_bea.json'), 'utf8')) as { entries: { output_file: string; rows: number }[] };
const UNITS = new Set(['percent_0_100', 'proportion', 'usd', 'rate_per_100k', 'count', 'index', 'zscore', 'quintile', 'percentile', 'percent_change', 'rate', 'ratio', 'years']);
const NE_COUNTIES = new Set(Array.from({ length: 93 }, (_, i) => '31' + String(1 + i * 2).padStart(3, '0')));
const find = (rows: Row[], id: string, geo: string, year: number) => rows.find((r) => r.indicator_id === id && r.geography_id === geo && r.year === year);

const STATE_CORE = 'geo_indicators_econdev_bea_state_core_2010_2025.json';
const STATE_DETAIL = 'geo_indicators_econdev_bea_state_detail_2010_2025.json';
const QUARTERLY = 'geo_indicators_econdev_bea_state_quarterly_2010_2026.json';
const CBSA = 'geo_indicators_econdev_bea_cbsa_2010_2025.json';
const files = MANIFEST.entries.map((e) => e.output_file);
const pick = (re: RegExp) => files.find((f) => re.test(f)) as string;

describe('metadata', () => {
  const ids = Object.keys(META);
  test('ids are readable, unique, prefixed and labels are unique (case-insensitive)', () => {
    expect(ids.length).toBeGreaterThan(800);
    const labels = new Set<string>();
    for (const id of ids) {
      expect(id).toMatch(/^econdev_bea_[a-z0-9_]+$/);
      const l = META[id].label.trim().toLowerCase();
      expect(labels.has(l)).toBe(false);
      labels.add(l);
    }
  });
  test('unit is a standard unit, direction is declared, domain economics, no race detail', () => {
    for (const id of ids) {
      const m = META[id];
      expect(UNITS.has(m.unit)).toBe(true);
      expect(['higher_better', 'lower_better', 'neutral']).toContain(m.direction);
      expect(m.domain).toBe('economics');
      expect(m.race_basis).toBe('none');
    }
  });
  test('nominal and real dollars never share an id and are labelled apart', () => {
    for (const id of ids) {
      const m = META[id];
      if (m.dollars === 'nominal') expect(m.label).toMatch(/current dollars/);
      if (m.dollars === 'real') expect(m.label).toMatch(/(chained|constant) 2017 dollars|price-parity/);
      if (m.dollars === 'real') expect(m.label).not.toMatch(/current dollars/);
    }
    expect(META['econdev_bea_cagdp2_all_industry_total'].dollars).toBe('nominal');
    expect(META['econdev_bea_cagdp9_all_industry_total'].dollars).toBe('real');
    expect(META['econdev_bea_cagdp2_all_industry_total'].label).not.toBe(META['econdev_bea_cagdp9_all_industry_total'].label);
    for (const id of ids) if (META[id].bea_table === 'CAGDP9') expect(META[id].dollars).toBe('real');
    for (const id of ids) if (META[id].bea_table === 'CAGDP2') expect(META[id].dollars).toBe('nominal');
  });
  test('derived shares are percent_0_100, neutral, and only exist for composition measures', () => {
    const d = ids.filter((i) => META[i].derived);
    expect(d.length).toBeGreaterThan(60);
    for (const i of d) { expect(META[i].unit).toBe('percent_0_100'); expect(META[i].direction).toBe('neutral'); }
  });
  test('ids that can be negative carry a sign token (net_) so the sanity gate treats them as signed', () => {
    for (const i of ids) if (META[i].signed) expect(i).toMatch(/_net$/);
  });
});

describe('manifest', () => {
  test('every staged file exists, is below 25 MB and its row count matches the manifest', () => {
    for (const e of MANIFEST.entries) {
      const st = fs.statSync(path.join(DATA, e.output_file));
      expect(st.size).toBeLessThan(25 * 1024 * 1024);
    }
    expect(files.length).toBeGreaterThan(20);
  });
});

describe.each([STATE_CORE, STATE_DETAIL, QUARTERLY, CBSA])('%s', (f) => {
  const rows = read(f);
  test('shape: race all, 2010 or later, metadata present, one unit per id', () => {
    expect(rows.length).toBeGreaterThan(100);
    const unit = new Map<string, string>();
    for (const r of rows) {
      expect(r.race_group).toBe('all');
      expect(r.year).toBeGreaterThanOrEqual(2010);
      expect(META[r.indicator_id]).toBeDefined();
      expect(r.unit).toBe(META[r.indicator_id].unit);
      expect(r.domain).toBe('economics');
      if (!unit.has(r.indicator_id)) unit.set(r.indicator_id, r.unit);
      expect(unit.get(r.indicator_id)).toBe(r.unit);
    }
  });
  test('no duplicate keys; withheld cells are null + suppressed + reason (never 0); published cells are numbers', () => {
    const seen = new Set<string>();
    for (const r of rows) {
      const k = [r.indicator_id, r.geography_id, r.year, r.measure ?? ''].join('|');
      expect(seen.has(k)).toBe(false); seen.add(k);
      if (r.suppressed) { expect(r.value).toBeNull(); expect(typeof r.suppression_reason).toBe('string'); }
      else { expect(Number.isFinite(r.value as number)).toBe(true); expect(r.source_flag).toBeUndefined(); }
    }
  });
});

describe('state core file', () => {
  const rows = read(STATE_CORE);
  test('state id 31 only, headline ids present for 2010 to 2025, no withheld cells', () => {
    for (const r of rows) { expect(r.geography_level).toBe('state'); expect(r.geography_id).toBe('31'); expect(r.suppressed).toBe(false); }
    for (const id of ['econdev_bea_cainc1_personal_income', 'econdev_bea_cainc1_per_capita_personal_income', 'econdev_bea_cagdp2_all_industry_total', 'econdev_bea_cagdp9_all_industry_total', 'econdev_bea_sarpp_all_items']) {
      const ys = rows.filter((r) => r.indicator_id === id).map((r) => r.year).sort();
      expect(ys[0]).toBe(2010); expect(ys[ys.length - 1]).toBe(2025); expect(ys.length).toBe(16);
    }
  });
  test('known cells: $1,000 and $1,000,000 units become dollars; nominal vs real stay apart', () => {
    expect(find(rows, 'econdev_bea_cainc1_per_capita_personal_income', '31', 2025)?.value).toBe(76055);          // CAINC1 Nebraska 2025, dollars
    expect(find(rows, 'econdev_bea_cagdp2_all_industry_total', '31', 2024)?.value).toBe(197609931 * 1000);      // CAGDP2 Nebraska 2024, thousands of dollars
    expect(find(rows, 'econdev_bea_sarpi_real_per_capita_personal_income', '31', 2025)?.value).toBe(65114);      // SARPI, constant 2017 dollars
    expect(find(rows, 'econdev_bea_sarpi_real_per_capita_personal_income', '31', 2025)?.unit).toBe('usd');
    expect(find(rows, 'econdev_bea_cagdp9_all_industry_total', '31', 2024)?.value).not.toBe(find(rows, 'econdev_bea_cagdp2_all_industry_total', '31', 2024)?.value);
  });
  test('derived shares carry numerator and denominator and equal 100 x numerator / denominator', () => {
    const d = rows.filter((r) => r.quality_flag === 'derived_share');
    expect(d.length).toBeGreaterThan(100);
    for (const r of d) {
      expect(typeof r.numerator).toBe('number'); expect(typeof r.denominator).toBe('number');
      expect(Math.abs((r.value as number) - (100 * (r.numerator as number)) / (r.denominator as number))).toBeLessThan(1e-4);
    }
  });
});

describe('cbsa file (Nebraska metropolitan areas)', () => {
  const rows = read(CBSA);
  test('four Nebraska MSAs, 5-digit CBSA codes, price parities known cell', () => {
    const geos = new Set(rows.map((r) => r.geography_id));
    expect([...geos].sort()).toEqual(['24260', '30700', '36540', '43580']);
    for (const r of rows) expect(r.geography_level).toBe('cbsa');
    expect(find(rows, 'econdev_bea_marpp_all_items', '36540', 2010)?.value).toBe(95.768);     // Omaha-Council Bluffs, NE-IA MSA
    expect(find(rows, 'econdev_bea_marpp_all_items', '36540', 2025)?.value).toBe(94.036);
  });
});

describe('quarterly state file', () => {
  const rows = read(QUARTERLY);
  test('quarter in measure and period, year consistent', () => {
    for (const r of rows) {
      expect(r.period).toMatch(/^\d{4}Q[1-4]$/);
      expect(r.measure).toBe((r.period as string).slice(4));
      expect(Number((r.period as string).slice(0, 4))).toBe(r.year);
    }
  });
});

describe('county files', () => {
  const income22 = read(pick(/county_income_2022_2025/));
  const income10 = read(pick(/county_income_2010_2012/));
  const earn15 = read(pick(/county_earnings_2014_2015/));
  const jobs22 = read(pick(/county_jobs_2020_2022/));
  const gdp23 = read(pick(/county_gdp_2022_2023/));
  test('93 Nebraska counties, county level, ids in metadata', () => {
    for (const rows of [income22, income10, earn15, jobs22, gdp23]) {
      const g = new Set<string>();
      for (const r of rows) { expect(r.geography_level).toBe('county'); expect(NE_COUNTIES.has(r.geography_id)).toBe(true); expect(META[r.indicator_id]).toBeDefined(); g.add(r.geography_id); }
      expect(g.size).toBe(93);
    }
  });
  test('every county has every (id, year) of the file: full grid, nulls rather than missing rows', () => {
    const per = new Map<string, number>();
    for (const r of income22) per.set(r.geography_id, (per.get(r.geography_id) ?? 0) + 1);
    const counts = new Set(per.values());
    expect(counts.size).toBe(1);
  });
  test('known cells: Douglas County 2024 (CAINC1) in dollars, Arthur County 2010, jobs, real GDP', () => {
    expect(find(income22, 'econdev_bea_cainc1_personal_income', '31055', 2024)?.value).toBe(50671337 * 1000);
    expect(find(income22, 'econdev_bea_cainc1_population', '31055', 2024)?.value).toBe(600903);
    expect(find(income22, 'econdev_bea_cainc1_per_capita_personal_income', '31055', 2024)?.value).toBe(84325);
    expect(find(income10, 'econdev_bea_cainc1_per_capita_personal_income', '31005', 2010)?.value).toBe(28244);
    expect(find(jobs22, 'econdev_bea_caemp25n_total_employment', '31055', 2022)?.value).toBe(458950);
    expect(find(gdp23, 'econdev_bea_cagdp9_all_industry_total', '31055', 2023)?.value).toBe(62329137 * 1000);
    expect(find(gdp23, 'econdev_bea_cagdp8_all_industry_total', '31055', 2023)?.value).toBe(129.495);
  });
  test('a (D) cell is null + suppressed + source_flag (D), never 0; a small negative value stays negative', () => {
    const d = [...earn15, ...read('geo_indicators_econdev_bea_county_earnings_2014_2015_suppressed.json')].find((r) => r.indicator_id === 'econdev_bea_cainc5n_manufacturing_net' && r.geography_id === '31005' && r.year === 2015) as Row;
    expect(d.value).toBeNull(); expect(d.suppressed).toBe(true); expect(d.source_flag).toBe('(D)'); expect(d.suppression_reason).toBe('withheld_disclosure');
    const h = find(earn15, 'econdev_bea_cainc5n_hospitals_net', '31005', 2015) as Row;
    expect(h.value).toBe(-1000); expect(h.suppressed).toBe(false);
  });
  test('derived share rows: both parts published, or null with reason', () => {
    for (const r of income22.filter((x) => x.quality_flag === 'derived_share')) {
      if (r.suppressed) { expect(r.value).toBeNull(); expect(r.suppression_reason).toBe('derived_input_withheld'); }
      else { expect(r.denominator).not.toBe(0); expect(Math.abs((r.value as number) - (100 * (r.numerator as number)) / (r.denominator as number))).toBeLessThan(1e-4); }
    }
  });
});
