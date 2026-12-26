/**
 * topic-environment: Superfund site placement regression tests (staged files only; no network).
 *
 * NPL sites carry an ECHO point accuracy of 17-100 km (or unknown), so no NPL site is placed on a tract, and a place counts a site only when the
 * CIMC city name and the Census place polygon holding the published point agree (scripts/data-pull/environment/epa_sites_place.py).
 * Where the two disagree the place value is withheld (null, suppressed, reason site_location_uncertain), never shown as 0.
 * County counts come from the site's own county and must add up to the 18 final and 1 deleted NPL sites.
 */
import fs from 'fs';
import path from 'path';

const DATA = path.join(path.resolve(__dirname, '..'), 'public', 'data');
type Row = { indicator_id: string; geography_id: string; geography_name: string; value: number | null; suppressed: boolean; suppression_reason?: string; quality_flag?: string; year: number };
const load = (f: string): Row[] => {
  const p = path.join(DATA, f);
  const base: Row[] = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : [];
  const sp = path.join(DATA, f.replace(/\.json$/, '_suppressed.json'));
  return base.concat(fs.existsSync(sp) ? JSON.parse(fs.readFileSync(sp, 'utf8')) : []); // stat-datawriter moves value-less rows to the companion
};
const place = load('geo_indicators_environment_epa_sites_place.json');
const county = load('geo_indicators_environment_epa_sites_county.json');
const tract = load('geo_indicators_environment_epa_sites_tract.json');
const of = (rows: Row[], id: string) => rows.filter((r) => r.indicator_id === id);
const sum = (rows: Row[]) => rows.reduce((s, r) => s + (r.value ?? 0), 0);

describe('Superfund NPL placement', () => {
  test('county NPL counts add up to the 18 final and 1 deleted sites', () => {
    expect(sum(of(county, 'nea_env_superfund_npl_final'))).toBe(18);
    expect(sum(of(county, 'nea_env_superfund_npl_deleted'))).toBe(1);
  });

  test('no NPL or all-site Superfund series is staged at tract level', () => {
    const bad = [...new Set(tract.map((r) => r.indicator_id))].filter((i) => /superfund_(npl_|sites$|npl$)/.test(i));
    expect(bad).toEqual([]);
  });

  test('place NPL counts never exceed the county total and are not all zero', () => {
    const placed = sum(of(place, 'nea_env_superfund_npl_final'));
    expect(placed).toBeGreaterThan(0);
    expect(placed).toBeLessThanOrEqual(18);
    expect(sum(of(place, 'nea_env_superfund_npl_deleted'))).toBe(1);
  });

  test('places whose site location is uncertain are withheld with a reason, never 0', () => {
    const unc = of(place, 'nea_env_superfund_npl_final').filter((r) => r.value === null);
    expect(unc.length).toBeGreaterThan(0);
    for (const r of unc) {
      expect(r.suppressed).toBe(true);
      expect(r.suppression_reason).toBe('site_location_uncertain');
    }
    expect(unc.map((r) => r.geography_name).sort()).toEqual(expect.arrayContaining(['Grand Island', 'Hastings', 'Norfolk']));
  });

  test('every place Superfund count row is checked by city name and point', () => {
    for (const id of ['nea_env_superfund_npl_final', 'nea_env_superfund_non_npl', 'nea_env_superfund_sites']) {
      const rows = of(place, id);
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((r) => r.quality_flag === 'city_name_and_point_checked')).toBe(true);
    }
  });

  test('any null place value is suppressed with a reason', () => {
    const bad = place.filter((r) => r.indicator_id.startsWith('nea_env_superfund') && r.value === null && !(r.suppressed && r.suppression_reason));
    expect(bad.slice(0, 5)).toEqual([]);
  });
});
