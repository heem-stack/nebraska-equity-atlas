/**
 * topic-econ-dev precision carry (reliability asks): ABS relative standard errors for every employer measure, BDS rate numerators and denominators, the HMDA
 * numerator overlay, the FCC Form 477 county dedupe against topic-rural-data, and the precision_basis recorded in every series definition.
 * Fixtures are re-queried from the Census API one geography at a time (fixtures/econ-dev-precision-cells.json); one assertion per group so a failure lists cases.
 */
import fs from 'node:fs';
import path from 'node:path';

const DATA = path.join(process.cwd(), 'public', 'data');
const MAN = path.join(process.cwd(), 'scripts', 'data-pull', 'manifests');
const OVR = path.join(process.cwd(), 'scripts', 'data-pull', 'econ_dev', 'overlays');
const FX = JSON.parse(fs.readFileSync(path.join(process.cwd(), '__tests__', 'fixtures', 'econ-dev-precision-cells.json'), 'utf8'));
const read = (f: string) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8').replace(/^\uFEFF/, ''));

describe('ABS: published relative standard error becomes a 90% margin of error on every employer measure', () => {
  const rows: any[] = [...read('geo_indicators_econdev_abs_state_county_place_2017_2024.json'), ...read('geo_indicators_econdev_abs_owner_group_state_county_place_2017_2024.json'),
    ...read('geo_indicators_econdev_abs_state_detail_2017_2024.json')];
  const key = (r: any) => [r.indicator_id, r.geography_id, r.year, r.race_group].join('|');
  const staged = new Map<string, any>(rows.filter((r) => r.measure == null).map((r) => [key(r), r]));

  test('fresh API cells: staged value, rse_percent and moe equal the API value, the API RSE and 1.645 x RSE x value', () => {
    const bad: string[] = [];
    for (const c of FX.abs as any[]) {
      const expValue = c.api_value == null ? null : c.api_value * c.unit_multiplier;
      const expMoe = expValue == null || c.api_rse == null ? null : Math.round(1.645 * expValue * c.api_rse) / 100;
      if (c.staged_value !== expValue) bad.push(`${c.indicator_id} ${c.geography_id} ${c.year} ${c.race_group} value ${c.staged_value} vs ${expValue}`);
      if (c.staged_rse !== c.api_rse) bad.push(`${c.indicator_id} ${c.geography_id} ${c.year} rse ${c.staged_rse} vs ${c.api_rse}`);
      if (expMoe != null && Math.abs(c.staged_moe - expMoe) > Math.max(0.011, Math.abs(expMoe) * 1e-9)) bad.push(`${c.indicator_id} ${c.geography_id} ${c.year} moe ${c.staged_moe} vs ${expMoe}`);
      if (c.staged_moe_level !== 0.9) bad.push(`${c.indicator_id} ${c.geography_id} moe_level ${c.staged_moe_level}`);
    }
    expect(bad).toEqual([]);
  });

  test('no employer row has a value, a published RSE and a missing moe; no withheld row carries a moe', () => {
    const bad: string[] = [];
    for (const r of rows) {
      if (!/employer_(firms|employment|payroll|receipts|firm_employment|firm_payroll|firm_receipts)/.test(r.indicator_id) || /nonemployer|share/.test(r.indicator_id)) continue;
      if (r.value == null && (r.moe != null || r.rse_percent != null)) bad.push(`${key(r)} withheld but carries precision`);
      if (r.value != null && r.rse_percent != null && r.moe == null) bad.push(`${key(r)} rse without moe`);
      if (r.moe != null && Math.abs(r.moe - 1.645 * r.value * r.rse_percent / 100) > Math.max(0.011, Math.abs(r.moe) * 1e-6)) bad.push(`${key(r)} moe != 1.645 x RSE x value`);
    }
    expect(bad.slice(0, 10)).toEqual([]);
  });

  test('every employer-measure series now carries a moe on most value rows (the ask: 6 series, 6,417 values without one)', () => {
    const by = new Map<string, [number, number]>();
    for (const r of rows) {
      if (r.value == null || /nonemployer|share/.test(r.indicator_id) || !/employer/.test(r.indicator_id)) continue;
      const a = by.get(r.indicator_id) ?? [0, 0]; a[0]++; if (r.moe != null) a[1]++; by.set(r.indicator_id, a);
    }
    const low = [...by].filter(([, [n, m]]) => m / n < 0.6).map(([id, [n, m]]) => `${id} ${m}/${n}`);
    expect(low).toEqual([]);
    expect(by.size).toBeGreaterThanOrEqual(9);
  });

  test('nonemployer (NES-D) rows carry no moe: the API publishes no RSE for FIRMNOPD / RCPNOPD', () => {
    expect(rows.filter((r) => /nonemployer/.test(r.indicator_id) && r.moe != null).length).toBe(0);
  });

  test('NES-D rows name the programme as a Nonemployer Statistics source (administrative records), not a bare code', () => {
    const nes = rows.filter((r) => /nonemployer/.test(r.indicator_id));
    expect(nes.length).toBeGreaterThan(1000);
    expect(nes.every((r) => /Nonemployer Statistics by Demographics/.test(r.source))).toBe(true);
  });

  test('overlay for the ABS rows already served: same keys carry moe/rse/numerator/denominator and the shares have both counts', () => {
    const ov = JSON.parse(fs.readFileSync(path.join(OVR, 'abs_precision_overlay_existing_rows.json'), 'utf8'));
    expect(ov.n).toBe(ov.rows.length);
    expect(ov.rows.length).toBeGreaterThan(3000);
    const bad = ov.rows.filter((r: any) => /share/.test(r.indicator_id) ? (r.numerator == null || r.denominator == null) : (r.moe == null || r.rse_percent == null));
    expect(bad.length).toBe(0);
  });
});

describe('BDS rates carry the published counts behind them', () => {
  const rows: any[] = read('geo_indicators_econdev_bds_state_county_2010_2023.json');
  const rates = rows.filter((r) => /_rate$/.test(r.indicator_id));

  test('fresh API cells: numerator / denominator reproduce the published rate and equal the API counts', () => {
    const bad: string[] = [];
    for (const c of FX.bds as any[]) {
      const cur = c.api[String(c.year)]; const lag = c.api[String(c.year - 1)];
      const num = cur[c.num_var]; const den = c.den_var === 'ESTAB' ? (cur.ESTAB + lag.ESTAB) / 2 : cur.DENOM;
      if (c.staged_numerator !== num) bad.push(`${c.indicator_id} ${c.geography_id} ${c.year} numerator ${c.staged_numerator} vs ${num}`);
      if (c.staged_denominator !== den) bad.push(`${c.indicator_id} ${c.geography_id} ${c.year} denominator ${c.staged_denominator} vs ${den}`);
      const rateVar = Object.keys(cur).find((k) => k.endsWith('_RATE'))!;
      if (Math.abs(100 * num / den - cur[rateVar]) > 0.06) bad.push(`${c.indicator_id} ${c.geography_id} ${c.year} API rate ${cur[rateVar]} != ${(100 * num / den).toFixed(3)}`);
      if (Math.abs(c.staged_value - cur[rateVar]) > 1e-9) bad.push(`${c.indicator_id} ${c.geography_id} ${c.year} value ${c.staged_value} vs ${cur[rateVar]}`);
    }
    expect(bad).toEqual([]);
  });

  test('every rate row with both counts reproduces its value within 0.06 points; counts are never carried half-way', () => {
    const bad: string[] = [];
    for (const r of rates) {
      const has = [r.numerator != null, r.denominator != null];
      if (has[0] !== has[1]) bad.push(`${r.indicator_id} ${r.geography_id} ${r.year} one count only`);
      if (has[0] && r.value != null && Math.abs(100 * r.numerator / r.denominator - r.value) > 0.0601) bad.push(`${r.indicator_id} ${r.geography_id} ${r.year} ${r.value} vs ${(100 * r.numerator / r.denominator).toFixed(3)}`);
      if (r.value == null && (r.numerator != null || r.denominator != null)) bad.push(`${r.indicator_id} ${r.geography_id} ${r.year} withheld rate carries counts`);
    }
    expect(bad.slice(0, 10)).toEqual([]);
  });

  test('state rates carry counts for every year; most county rates do (the rest are noise-protected cells flagged by missing counts)', () => {
    expect(rates.filter((r) => r.geography_level === 'state' && r.value != null).every((r) => r.numerator != null && r.denominator != null)).toBe(true);
    const cty = rates.filter((r) => r.geography_level === 'county' && r.value != null);
    expect(cty.filter((r) => r.numerator != null).length / cty.length).toBeGreaterThan(0.9);
  });
});

describe('HMDA overlay (numerator of the denial rate) matches the served file cell by cell', () => {
  const ov = JSON.parse(fs.readFileSync(path.join(OVR, 'hmda_precision_overlay.json'), 'utf8'));
  test('recomputation from the cached CFPB aggregations agreed with every served denial rate and mean loan amount', () => {
    expect(ov.stats.value_mismatch).toBe(0);
    expect(ov.stats.den_mismatch).toBe(0);
    expect(ov.stats.avg_mismatch).toBe(0);
    expect(ov.stats.geo_cache_miss).toBe(0);
    expect(ov.stats.cells).toBeGreaterThan(3000);
  });
  test('numerator <= denominator and the served rate is numerator / denominator for every unsuppressed cell', () => {
    const bad = ov.rows.filter((r: any) => r.indicator_id === 'hmda_denial_rate' && (r.numerator > r.denominator || (!r.suppressed && Math.abs(100 * r.numerator / r.denominator - r.value) > 0.0051)));
    expect(bad.length).toBe(0);
  });
});

describe('FCC Form 477 county series duplicated by topic-rural-data are not staged twice', () => {
  const place: any[] = read('geo_indicators_econdev_place_fcc477_county_place_2016_2021.json');
  test('the three exact duplicates have no county rows in the place file; state and place rows stay', () => {
    for (const id of ['fcc477_terrestrial_any_25_3', 'fcc477_terrestrial_any_100_10', 'fcc477_terrestrial_2plus_25_3']) {
      expect(place.filter((r) => r.indicator_id === id && r.geography_level === 'county').length).toBe(0);
      expect(place.filter((r) => r.indicator_id === id && r.geography_level === 'state').length).toBeGreaterThan(0);
      expect(place.filter((r) => r.indicator_id === id && r.geography_level === 'place').length).toBeGreaterThan(0);
    }
  });
  test('the three series with no rural equivalent keep their county rows', () => {
    for (const id of ['fcc477_fixed_any_25_3', 'fcc477_terrestrial_any_1000_100', 'fcc477_fiber_any_25_3']) expect(place.filter((r) => r.indicator_id === id && r.geography_level === 'county').length).toBe(558);
  });
});

describe('precision_basis is recorded in every topic-econ-dev series definition', () => {
  const files = fs.readdirSync(MAN).filter((f) => /^econ_dev_.*_indicator_metadata\.json$/.test(f));
  test('every series with staged rows has a basis from the allowed set and a coverage block', () => {
    const OK = new Set(['moe', 'counts', 'exact_count', 'source_publishes_none']);
    const bad: string[] = []; let withBasis = 0;
    for (const f of files) {
      const m = JSON.parse(fs.readFileSync(path.join(MAN, f), 'utf8'));
      for (const [id, d] of Object.entries<any>(m)) {
        if (d.precision_basis === undefined) continue;
        withBasis++;
        if (!OK.has(d.precision_basis)) bad.push(`${id} basis ${d.precision_basis}`);
        if (!d.precision_note || !d.precision_coverage) bad.push(`${id} missing note/coverage`);
        if (d.precision_basis === 'moe' && !(d.precision_coverage.with_moe > 0)) bad.push(`${id} moe without moe rows`);
        if (d.precision_basis === 'counts' && !(d.precision_coverage.with_counts > 0)) bad.push(`${id} counts without counts`);
      }
    }
    expect(bad).toEqual([]);
    expect(withBasis).toBeGreaterThan(1000);
  });
  test('ABS employer series are moe, ABS nonemployer and CBP counts are complete counts, BDS rates carry counts', () => {
    const abs = JSON.parse(fs.readFileSync(path.join(MAN, 'econ_dev_abs_indicator_metadata.json'), 'utf8'));
    for (const id of ['abs_employer_firms', 'abs_employer_firm_employment', 'abs_employer_firm_payroll', 'abs_employer_firm_receipts']) expect(abs[id].precision_basis).toBe('moe');
    for (const id of ['abs_nonemployer_firms', 'abs_nonemployer_receipts']) expect(abs[id].precision_basis).toBe('exact_count');
    const bds = JSON.parse(fs.readFileSync(path.join(MAN, 'econ_dev_bds_indicator_metadata.json'), 'utf8'));
    expect(bds['econdev_bds_job_creation_rate'].precision_basis).toBe('counts');
    expect(bds['econdev_bds_firms'].precision_basis).toBe('exact_count');
  });
});
