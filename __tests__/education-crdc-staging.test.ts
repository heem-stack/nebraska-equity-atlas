/** @jest-environment node */
// Fixture-only checks for the CRDC extended family (topic-education / crdc): no network, no live pulls.
// 1) python fixture tests of the loader/catalog (scripts/data-pull/education/crdc/test_crdc_core.py)
// 2) manifest + indicator metadata contract (ids, labels, units, sub_topic, no em dash, unique labels)
// 3) the staged files named in the manifest exist, stay under 25 MB and use canonical race slugs / geography levels
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(__dirname, '..');
const MAN = path.join(ROOT, 'scripts', 'data-pull', 'manifests');
const UNITS = ['count', 'index', 'usd', 'percent_0_100'];
const RACES = new Set(['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial']);

describe('education crdc loader and catalog (python fixtures)', () => {
  it('passes the python fixture tests', () => {
    const r = spawnSync('python', ['-I', path.join('scripts', 'data-pull', 'education', 'crdc', 'test_crdc_core.py')], { cwd: ROOT, encoding: 'utf8' });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('ok t_reserve_codes');
    expect(r.stdout).toContain('ok t_hs_universe_and_zero_fill');
  });
});

describe('education crdc manifest and metadata', () => {
  const metaPath = path.join(MAN, 'education_crdc_indicator_metadata.json');
  const manPath = path.join(MAN, 'education_crdc.json');
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Record<string, any>;
  const man = JSON.parse(fs.readFileSync(manPath, 'utf8')) as { file: Record<string, { rows: number; bytes: number }> };

  it('ids follow the nea_edu_crdc_<measure>_<count|pct|usd> pattern and do not redefine the 22 staged discipline ids', () => {
    const existing = ['iss', 'oos_single', 'oos_multiple', 'expulsion_with_services', 'expulsion_without_services', 'law_enforcement_referral', 'school_arrest', 'corporal_punishment', 'retention', 'harassment_race_reported', 'gifted_talented'];
    for (const id of Object.keys(meta)) {
      expect(id).toMatch(/^nea_edu_crdc_[a-z0-9_]+_(count|pct|usd)$/);
      for (const m of existing) expect([`nea_edu_crdc_${m}_count`, `nea_edu_crdc_${m}_pct`]).not.toContain(id);
    }
    expect(Object.keys(meta).length).toBeGreaterThan(100);
  });

  it('labels are unique, sentence case, free of em dashes and emoji', () => {
    const labels = Object.values(meta).map((m: any) => m.label as string);
    expect(new Set(labels).size).toBe(labels.length);
    for (const l of labels) {
      expect(l[0]).toBe(l[0].toUpperCase());
      expect(l).not.toMatch(/\u2014|\u2013/);
      expect(l).not.toMatch(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u);
    }
  });

  it('every id carries the required metadata fields', () => {
    for (const [id, m] of Object.entries<any>(meta)) {
      expect(m.domain).toBe('education');
      expect(UNITS).toContain(m.unit);
      expect(m.sub_topic).toBe('education_crdc');
      expect(['higher_better', 'lower_better', 'neutral']).toContain(m.direction);
      expect(m.race_basis).toContain('NON-Hispanic');
      expect(m.reliability_note).toContain('rounded');
      expect(typeof m.definition).toBe('string');
      expect(m.pooled).toBe(false);
      expect(id.endsWith('_pct') ? m.unit === 'percent_0_100' : true).toBe(true);
    }
  });

  it('manifest files exist, are <= 25 MB and rows use canonical race slugs and levels', () => {
    for (const [rel, info] of Object.entries(man.file)) {
      const f = path.join(ROOT, rel);
      expect(fs.existsSync(f)).toBe(true);
      expect(fs.statSync(f).size).toBeLessThanOrEqual(25 * 1024 * 1024);
      expect(info.rows).toBeGreaterThan(0);
    }
    const smallest = Object.keys(man.file).filter((r) => !r.includes('education_entities')).sort((a, b) => fs.statSync(path.join(ROOT, a)).size - fs.statSync(path.join(ROOT, b)).size)[0];
    const rows = JSON.parse(fs.readFileSync(path.join(ROOT, smallest), 'utf8')) as any[];
    for (const r of rows.slice(0, 2000)) {
      expect(RACES.has(r.race_group)).toBe(true);
      expect(['state', 'county', 'place', 'zcta']).toContain(r.geography_level);
      expect(r.domain).toBe('education');
      expect(r.value === null ? r.suppressed === true : true).toBe(true);
      if (r.indicator_id.endsWith('_pct') && r.value !== null) {
        expect(r.denominator).toBeGreaterThanOrEqual(100);
        expect(r.numerator).toBeDefined();
        expect(r.value).toBeLessThanOrEqual(100.0001);
      }
      expect(r.period).toMatch(/^20\d\d-\d\d$/);
    }
  });
});
