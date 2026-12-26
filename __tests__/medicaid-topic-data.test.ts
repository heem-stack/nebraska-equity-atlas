/**
 * topic-medicaid regression tests (staged files and fixtures only; no network).
 * The small staged files (CMS state tables, Scorecard, Core Set, SDUD, Marketplace, SAHIE backfill) are checked in full; the large ACS files are not read here
 * (the independent re-pull of a seeded sample is verify_acs_cms.py, result in fix-reports/topic-medicaid.md).
 *  - structure: required fields, canonical race slugs, unique keys, units, suppression semantics (never 0 for a suppressed cell)
 *  - metadata: every staged id has metadata with a unit from the data standard, a direction, a source, a per text for rates; labels unique; inferUnit() agrees with the declared unit
 *  - anchors confirmed against the live sources by the verification scripts
 *  - Python unit tests of the pull helpers run when python is available
 */
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { inferUnit } from '../lib/canonical/units';

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'public', 'data');
const MAN = path.join(ROOT, 'scripts', 'data-pull', 'manifests');
const RACES = new Set(['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other']);
const UNITS = new Set(['percent', 'count', 'rate', 'usd', 'index', 'years', 'ratio']);
const META_UNITS = new Set(['percent_0_100', 'count', 'rate', 'usd', 'index', 'years', 'ratio']);
type Row = { indicator_id: string; indicator: string; domain: string; geography_id: string; geography_level: string; geography_name?: string; race_group: string; value: number | null; unit: string; year: number; moe?: number | null; numerator?: number | null; denominator?: number | null; suppressed: boolean; suppression_reason?: string; source: string };
const load = (f: string): Row[] => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
const SMALL = [
  'geo_indicators_health_insurance_cms_medicaid_state_2013_2026.json',
  'geo_indicators_health_insurance_cms_scorecard_state_2016_2025.json',
  'geo_indicators_health_insurance_cms_coreset_state_2021_2025.json',
  'geo_indicators_health_insurance_cms_sdud_state_1991_2025.json',
  'geo_indicators_health_insurance_cms_marketplace_state_2016_2026.json',
  'geo_indicators_health_insurance_cms_medicare_enrollment_state_county_2013_2025.json',
  'geo_indicators_health_insurance_cms_medicare_geovar_state_county_2014_2024.json',
  'geo_indicators_health_insurance_cms_medicaid_opioid_state_county_2013_2024.json',
  'geo_indicators_health_insurance_sahie_backfill_2006_2014.json',
  'geo_indicators_health_insurance_cms_quality_history_state_2014_2020.json',
  'geo_indicators_health_insurance_acs1_statecounty_2010_2025.json',
  'geo_indicators_health_insurance_acs1_place_2010_2025.json',
];
const meta = JSON.parse(fs.readFileSync(path.join(MAN, 'health_insurance_medicaid_indicator_metadata.json'), 'utf8')) as Record<string, any>;
const EXISTING = new Set(['sahie_uninsured_under65_pct', 'sahie_uninsured_under19_pct', 'acs5_c27001_uninsured_pct', 'acs5_c27001_uninsured_19_64_pct', 'acs5_c27001_uninsured_under19_pct']);
const present = SMALL.filter((f) => fs.existsSync(path.join(DATA, f)));

describe('topic-medicaid staged files', () => {
  it('all staged small files exist', () => { expect(present).toEqual(SMALL); });
  for (const f of present) {
    const rows = load(f);
    describe(f, () => {
      it('has required fields, canonical races, valid units and unique keys', () => {
        const seen = new Set<string>();
        for (const r of rows) {
          expect(r.domain).toBe('health_insurance');
          expect(RACES.has(r.race_group)).toBe(true);
          expect(UNITS.has(r.unit)).toBe(true);
          expect(['state', 'county', 'place', 'zcta']).toContain(r.geography_level);
          expect(Number.isInteger(r.year)).toBe(true);
          expect(typeof r.source).toBe('string');
          const k = `${r.indicator_id}|${r.geography_id}|${r.race_group}|${r.year}`;
          expect(seen.has(k)).toBe(false);
          seen.add(k);
        }
      });
      it('never stores 0 or a sentinel for a suppressed cell; suppressed rows carry a reason', () => {
        for (const r of rows) {
          if (r.suppressed) { expect(r.value).toBeNull(); expect(r.suppression_reason).toBeTruthy(); }
          else { expect(typeof r.value).toBe('number'); expect(r.value as number).toBeGreaterThan(-1e8); }
        }
      });
      it('percent values are within 0-100 and derived values equal numerator / denominator where both are carried', () => {
        for (const r of rows) {
          if (r.value == null) continue;
          if (r.unit === 'percent') expect(r.value).toBeGreaterThanOrEqual(meta[r.indicator_id]?.signed ? -100 : 0);
          if (r.unit === 'percent') expect(r.value).toBeLessThanOrEqual(100);
          if (r.unit === 'percent' && r.numerator != null && r.denominator) expect(Math.abs((r.numerator / r.denominator) * 100 - r.value)).toBeLessThan(0.06); // CMS publishes some shares rounded to 0.1
        }
      });
      it('every id has metadata (ids that extend existing site series keep their registry entry)', () => { for (const id of new Set(rows.map((r) => r.indicator_id))) if (!EXISTING.has(id)) expect(meta[id]).toBeTruthy(); });
    });
  }
});

describe('topic-medicaid metadata', () => {
  const entries = Object.entries(meta);
  it('has a unit from the data standard, a direction, source and definition for every id', () => {
    for (const [id, m] of entries) {
      expect(META_UNITS.has(m.unit)).toBe(true);
      expect(['higher_better', 'lower_better', 'neutral']).toContain(m.direction);
      expect(m.source).toBeTruthy();
      expect(m.definition.length).toBeGreaterThan(30);
      expect(m.domain).toBe('health_insurance');
      if (m.unit === 'rate') expect(m.per).toBeTruthy();
      expect(id).toMatch(/^nea_/);
    }
  });
  it('labels are unique (case-insensitive) and readable in full', () => {
    const seen = new Map<string, string>();
    for (const [id, m] of entries) {
      const k = (m.label as string).toLowerCase();
      expect(seen.has(k)).toBe(false);
      seen.set(k, id);
      expect(m.label.length).toBeLessThanOrEqual(240);
    }
  });
  it('ids avoid the words that lib/canonical/units.ts inferUnit() misreads as a different unit', () => {
    const bad = Object.keys(meta).filter((id) => /income|wage|earning|salary|revenue|mortality|incarcera|rate_per_100k/.test(id));
    expect(bad).toEqual([]);
    for (const id of Object.keys(meta)) if (meta[id].unit === 'usd' || meta[id].unit === 'index') expect(['usd', 'index', 'count']).toContain(inferUnit('', id));
  });
  it('race-specific ids declare a race basis', () => {
    for (const [, m] of entries) expect(m.race_basis).toBeTruthy();
  });
});

describe('topic-medicaid anchors (confirmed against the live sources by the verification scripts)', () => {
  const cms = present.includes(SMALL[0]) ? load(SMALL[0]) : [];
  const get = (id: string, year: number) => cms.find((r) => r.indicator_id === id && r.year === year && r.race_group === 'all');
  it('Nebraska Medicaid and CHIP enrollment, December 2024 (updated report) = 346,843', () => { expect(get('nea_mcd_enrollment_total_dec', 2024)?.value).toBe(346843); });
  it('Medicaid expansion adult group started in 2020 (no enrollees in earlier years)', () => { expect(get('nea_mcd_expansion_adults_dec', 2019)).toBeUndefined(); expect(get('nea_mcd_expansion_adults_dec', 2020)?.value).toBe(28609); });
  it('2024 renewals: 333,028 due, 216,177 renewed', () => { expect(get('nea_mcd_renewals_due_year', 2024)?.value).toBe(333028); expect(get('nea_mcd_renewed_year', 2024)?.value).toBe(216177); });
  it('comprehensive managed care share rounds to 99.6% in 2018', () => { expect(Math.round((get('nea_mcd_mc_comprehensive_share_pct', 2018)?.value as number) * 10) / 10).toBe(99.6); });
  it('federal fiscal year 2016 medical assistance: federal share + state share = total computable', () => {
    const t = get('nea_mcd_fy_total_computable', 2016)!.value as number;
    expect((get('nea_mcd_fy_federal_share', 2016)!.value as number) + (get('nea_mcd_fy_state_share', 2016)!.value as number)).toBeCloseTo(t, -1);
  });
  it('TAF eligibility groups add to the average monthly total in 2022 within 1%', () => {
    const ids = cms.filter((r) => /^nea_mcd_taf_elig_.*_avg_monthly$/.test(r.indicator_id) && r.year === 2022 && r.value != null);
    const prog = cms.filter((r) => /^nea_mcd_taf_program_.*_avg_monthly$/.test(r.indicator_id) && r.year === 2022 && r.value != null);
    const a = ids.reduce((s, r) => s + (r.value as number), 0);
    const b = prog.reduce((s, r) => s + (r.value as number), 0);
    expect(Math.abs(a - b) / b).toBeLessThan(0.01);
  });
});

describe('topic-medicaid 2010-to-latest extensions', () => {
  it('ACS 1-year covers 2010-2025 without a 2020 file and ends in the newest published year', () => {
    const f = 'geo_indicators_health_insurance_acs1_statecounty_2010_2025.json';
    const yrs = new Set(load(f).map((r) => r.year));
    expect(Math.min(...yrs)).toBe(2010);
    expect(Math.max(...yrs)).toBe(2025);
    expect(yrs.has(2020)).toBe(false);
  });
  it('ACS 1-year counties are only the three published at 65,000+ residents', () => {
    const names = new Set(load('geo_indicators_health_insurance_acs1_statecounty_2010_2025.json').filter((r) => r.geography_level === 'county').map((r) => r.geography_name));
    expect([...names].sort()).toEqual(['Douglas County, Nebraska', 'Lancaster County, Nebraska', 'Sarpy County, Nebraska']);
  });
  it('quality-history series stay within the federal fiscal years 2014-2020 and never overlap the Core Set release (2021+)', () => {
    for (const r of load('geo_indicators_health_insurance_cms_quality_history_state_2014_2020.json')) { expect(r.year).toBeGreaterThanOrEqual(2014); expect(r.year).toBeLessThanOrEqual(2020); }
  });
});

describe('topic-medicaid race handling', () => {
  it('Medicare beneficiaries by race are mutually exclusive categories that do not exceed the total', () => {
    const f = 'geo_indicators_health_insurance_cms_medicare_enrollment_state_county_2013_2025.json';
    if (!fs.existsSync(path.join(DATA, f))) return;
    const rows = load(f);
    const st = rows.filter((r) => r.geography_level === 'state' && r.year === 2024);
    const tot = st.find((r) => r.indicator_id === 'nea_medicare_beneficiaries_count')!.value as number;
    const sum = st.filter((r) => r.indicator_id === 'nea_medicare_beneficiaries_race_count' && r.race_group !== 'all').reduce((s, r) => s + ((r.value as number) || 0), 0);
    expect(sum).toBeLessThanOrEqual(tot * 1.001); // CMS race counts and the total are tabulated separately (off by 1 in 2024)
    expect(sum / tot).toBeGreaterThan(0.97);
  });
  it('SAHIE race rows exist only at state level (county estimates are all races)', () => {
    const f = 'geo_indicators_health_insurance_sahie_backfill_2006_2014.json';
    if (!fs.existsSync(path.join(DATA, f))) return;
    for (const r of load(f)) if (r.geography_level === 'county') expect(r.race_group).toBe('all');
  });
});

describe('topic-medicaid reader labels are whole (never truncated)', () => {
  test('no label is cut mid-text: balanced parentheses and brackets, no ellipsis, no dangling joiner, unique', () => {
    const labels = Object.entries(meta).map(([id, m]) => [id, String(m.label)] as const);
    const bad = labels.filter(([, l]) => (l.split('(').length !== l.split(')').length) || (l.split('[').length !== l.split(']').length) || /\.\.\.|\u2026/.test(l) || /(?:\b(?:of|and|or|the|with|for|to|a|in|who|than|at)|[,:;(\-])\s*$/i.test(l));
    expect(bad).toEqual([]);
    const lower = labels.map(([, l]) => l.toLowerCase());
    expect(lower.length - new Set(lower).size).toBe(0);
    expect(Math.max(...labels.map(([, l]) => l.length))).toBeLessThanOrEqual(210);
  });
});

describe('topic-medicaid batch-2 gate fixes', () => {
  it('no unsuppressed percent of exactly 0 carries a MOE above 9 points (ZERO_PCT_HIGH_MOE)', () => {
    for (const f of present) for (const r of load(f)) {
      if (r.unit === 'percent' && !r.suppressed && r.value === 0 && typeof r.moe === 'number') expect(r.moe).toBeLessThanOrEqual(9);
    }
  });
  it('period labels are never a bare YYYY-MM (the validator reads that as a vintage range)', () => {
    for (const f of present) for (const r of load(f) as any[]) if (r.period != null) expect(String(r.period)).not.toMatch(/^\d{4}-\d{2}$/);
  });
  it('every series with a negative source value is declared signed', () => {
    for (const f of present) for (const r of load(f)) {
      if (typeof r.value === 'number' && r.value < 0 && !EXISTING.has(r.indicator_id)) expect(meta[r.indicator_id]?.signed).toBe(true);
    }
  });
  it('ACS 1-year income-band series cover 2011-2016 for the below-138% bands (table layout "Under 1.38")', () => {
    const rows = load('geo_indicators_health_insurance_acs1_statecounty_2010_2025.json').filter((r) => r.indicator_id === 'nea_hi_acs1_uninsured_pov_lt138_all_count' && r.geography_level === 'state' && !r.suppressed);
    const yrs = new Set(rows.map((r) => r.year));
    for (let y = 2010; y <= 2025; y++) if (y !== 2020) expect(yrs.has(y)).toBe(true);
    expect(yrs.has(2020)).toBe(false);
  });
});

describe('topic-medicaid python unit tests', () => {
  it('pass (parse, suppression, strict age-19 cut, MOE formulas)', () => {
    const dir = path.join(ROOT, 'scripts', 'data-pull', 'medicaid');
    const py = spawnSync('python', ['-X', 'utf8', 'test_medicaid.py'], { cwd: dir, encoding: 'utf8' });
    if (py.error) return; // python not available on this machine
    expect(py.stderr + py.stdout).toMatch(/OK/);
  });
});
