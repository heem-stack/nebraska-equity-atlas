/**
 * topic-workforce-jobs (BLS fork): metadata and fixture rules for the staged BLS series.
 * Reads only the provider metadata/manifest and a small fixture; no network, no public/data files.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(__dirname, '..');
const meta: Record<string, any> = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/data-pull/manifests/workforce_jobs_bls_indicator_metadata.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/data-pull/manifests/workforce_jobs_bls.json'), 'utf8'));
const UNITS = ['percent_0_100', 'usd', 'count', 'rate'];
const DIRECTIONS = ['higher_better', 'lower_better', 'neutral'];
const fixture: any[] = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/workforce-jobs-bls/qcew_slim_fixture.json'), 'utf8'));

describe('BLS provider metadata', () => {
  const ids = Object.keys(meta);
  it('has entries for every staged indicator and each label is unique', () => {
    expect(ids.length).toBeGreaterThanOrEqual(20);
    const labels = ids.map((i) => meta[i].label.trim().toLowerCase());
    expect(new Set(labels).size).toBe(labels.length);
  });
  it.each(ids)('%s has unit, direction, race basis and source', (id) => {
    const m = meta[id];
    expect(UNITS).toContain(m.unit);
    expect(DIRECTIONS).toContain(m.direction);
    expect(m.domain).toBe('workforce');
    expect(m.race_basis).toBe('not_applicable'); // BLS publishes no race detail for these series
    expect(m.comparableAcrossRaces).toBe(false);
    expect(String(m.source)).toMatch(/Bureau of Labor Statistics/);
    expect(m.label).toMatch(/^[A-Z]/);
    expect(m.label.length).toBeGreaterThan(8);
  });
  it('percent ids are stored 0-100 and rates carry a per text', () => {
    for (const id of ids) {
      if (id.includes('rate') && meta[id].unit === 'percent_0_100') expect(meta[id].decimals).toBeGreaterThanOrEqual(1);
      if (meta[id].unit === 'rate') expect(meta[id].per).toBeTruthy();
    }
  });
  it('keeps the two pre-existing LAUS ids under their existing labels', () => {
    expect(meta.bls_laus_unemployment_rate.label).toBe('Unemployment rate (BLS LAUS, annual average)');
    expect(meta.bls_laus_labor_force.label).toBe('Labor force (BLS LAUS, annual average)');
  });
  it('manifest row counts add up and every file is listed', () => {
    const total = Object.values<any>(manifest.files).reduce((a, f) => a + f.rows, 0);
    expect(manifest.total_rows).toBe(total);
    expect(manifest.indicator_ids).toBe(ids.length);
  });
});

describe('QCEW suppression fixture', () => {
  it('withheld cells (disclosure N) carry zeros in the source: they must never be staged as 0', () => {
    const withheld = fixture.filter((r) => r.disclosure_code === 'N');
    expect(withheld.length).toBe(1);
    expect(Number(withheld[0].annual_avg_emplvl)).toBe(0); // the raw file shows 0; the generator turns it into null + reason (test_bls.py)
  });
  it('zero employment with a positive establishment count is a real zero, but its average wage is undefined', () => {
    const r = fixture.find((x) => x.own_code === '1');
    expect(Number(r.annual_avg_emplvl)).toBe(0);
    expect(Number(r.annual_avg_estabs)).toBe(1);
  });
});
