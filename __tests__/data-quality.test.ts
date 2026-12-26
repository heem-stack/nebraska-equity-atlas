/**
 * Data-standard tests (docs/data-standard.md). Fast by design: they read the registry, the manifest, the
 * generated race map and the fix list; the full row-level gate is `npm run data:validate`
 * (set RUN_DATA_GATE=1 to run it here too).
 */
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { createRegistry, formatIndicatorValue, formatIndicatorDiff, isDisparityComputable } from '../lib/indicator-registry';
import type { IndicatorRegistry } from '../lib/indicator-registry';
import { inferUnit } from '../lib/results-format';
import { mapRacethlabel } from '../lib/data';

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'public', 'data');
const DQ = path.join(ROOT, 'scripts', 'data-quality');
const readJson = (p: string) => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));

const UNITS = ['percent_0_100', 'proportion', 'usd', 'rate_per_100k', 'rate', 'count', 'percent_change', 'index', 'zscore', 'quintile', 'percentile', 'ratio', 'years'];
const DIRS = ['higher_better', 'lower_better', 'neutral'];

const registryDoc = readJson(path.join(DATA, 'indicator_registry.json')) as IndicatorRegistry;
const manifest = readJson(path.join(DATA, 'data_manifest.json')) as { files: { url: string; indicators: string[]; bytes: number }[] };

describe('indicator registry', () => {
  const entries = Object.entries(registryDoc.indicators);

  test('every wired indicator_id has metadata (label, unit, direction, domain)', () => {
    const reg = createRegistry(registryDoc);
    const wired = new Set(manifest.files.flatMap((f) => f.indicators));
    const missing = [...wired].filter((id) => !reg.has(id));
    expect(missing).toEqual([]);
    const incomplete = entries.filter(([, m]) => !m.label || !UNITS.includes(m.unit) || !DIRS.includes(m.direction) || !m.domain || typeof m.decimals !== 'number');
    expect(incomplete.map(([id]) => id)).toEqual([]);
  });

  test('every id has a measureType; totals/counts/indices/ratios/composition are never comparable; dollar ids only if median/mean/per-capita', () => {
    const NOT_RANKED = ['total', 'count', 'index', 'ratio', 'composition', 'gap', 'descriptive'];
    const bad: string[] = [];
    for (const [id, m] of entries) {
      const mt = (m as { measureType?: string }).measureType;
      if (!mt) bad.push(`${id}: no measureType`);
      else if (NOT_RANKED.includes(mt) && m.comparableAcrossRaces) bad.push(`${id}: ${mt} comparable`);
      if (m.unit === 'count' && m.comparableAcrossRaces) bad.push(`${id}: count comparable`);
      if (m.unit === 'usd' && m.comparableAcrossRaces && !['median', 'mean', 'per_capita'].includes(mt ?? '')) bad.push(`${id}: dollar total comparable`);
    }
    expect(bad).toEqual([]);
    expect((registryDoc.indicators['abs_employer_firm_receipts'] as { comparableAcrossRaces: boolean }).comparableAcrossRaces).toBe(false);
  });

  test('labels are plain language (no raw dotted/underscored codes)', () => {
    const bad = entries.filter(([, m]) => /^[a-z][a-z0-9]*\.[a-z_]/.test(m.label) || /^nea_/.test(m.label) || /^[A-Z]{1,4}\d{2,4}$/.test(m.label));
    expect(bad.map(([id, m]) => `${id}: ${m.label}`)).toEqual([]);
  });

  test('count / index / z-score indicators are never comparable across races', () => {
    const bad = entries.filter(([, m]) => ['count', 'index', 'zscore', 'quintile', 'percentile', 'ratio', 'percent_change'].includes(m.unit) && m.comparableAcrossRaces);
    expect(bad.map(([id]) => id)).toEqual([]);
    for (const [, m] of entries) for (const [mn, o] of Object.entries(m.measures ?? {})) {
      if (o.unit && ['count', 'index', 'zscore'].includes(o.unit)) expect([mn, o.comparableAcrossRaces]).toEqual([mn, false]);
    }
  });

  test('one unit per (indicator, measure): measure overrides are well-formed', () => {
    for (const [id, m] of entries) for (const [mn, o] of Object.entries(m.measures ?? {})) {
      if (o.unit) expect(UNITS).toContain(o.unit);
      if (o.unit === 'rate') expect(o.per ?? m.per).toBeTruthy();
      expect(typeof mn).toBe('string');
      expect(id.length).toBeGreaterThan(0);
    }
  });

  test('formatting uses the registered unit and decimals', () => {
    expect(formatIndicatorValue({ unit: 'percent_0_100', decimals: 1 } as never, 9.64)).toBe('9.6%');
    expect(formatIndicatorValue({ unit: 'proportion', decimals: 1 } as never, 0.0964)).toBe('9.6%');
    expect(formatIndicatorValue({ unit: 'usd', decimals: 0 } as never, 76083.4)).toBe('$76,083');
    expect(formatIndicatorValue({ unit: 'rate', decimals: 1, per: 'per 1,000' } as never, 12.34)).toBe('12.3 per 1,000');
    expect(formatIndicatorValue(undefined, null)).toBe('N/A');
    expect(formatIndicatorDiff({ unit: 'percent_0_100', decimals: 1 } as never, -4.26)).toBe('-4.3 pts');
    expect(isDisparityComputable({ comparableAcrossRaces: true } as never)).toBe(true);
    expect(isDisparityComputable({ comparableAcrossRaces: false } as never)).toBe(false);
    expect(isDisparityComputable(undefined)).toBe(false);
  });
});

describe('race mapping', () => {
  test('race-map.json is in sync with the live TS tables', () => {
    expect(() => execFileSync(process.execPath, [path.join(DQ, 'build-race-map.mjs'), '--check'], { stdio: 'pipe' })).not.toThrow();
  });
  test('previously unresolved spellings now map', () => {
    expect(mapRacethlabel('Total less than 18')).toBe('all');
    expect(mapRacethlabel('Minority')).toBe('people_of_color');
    expect(mapRacethlabel('Black alone, not Hispanic')).toBe('black');
  });
});

describe('registry units vs the app\'s name-based unit guesser (lib/results-format.ts inferUnit)', () => {
  test('writes reports/unit-disagreements.json: where the guesser contradicts the registry, the registry wins', () => {
    const rows: { indicator_id: string; measure: string; registry: string; guesser: string }[] = [];
    const norm = (u: string) => (u === 'fraction' ? 'proportion' : u);
    for (const [id, m] of Object.entries(registryDoc.indicators)) {
      const pairs: [string, string, string][] = [['', m.unit, '']];
      for (const [mn, o] of Object.entries(m.measures ?? {})) pairs.push([mn, o.unit ?? m.unit, mn]);
      for (const [measure, unit] of pairs) {
        const g = norm(inferUnit(measure.split('__')[0], id));
        if (g !== unit && !(g === 'count' && unit === 'rate')) rows.push({ indicator_id: id, measure, registry: unit, guesser: g });
      }
    }
    fs.mkdirSync(path.join(DQ, 'reports'), { recursive: true });
    fs.writeFileSync(path.join(DQ, 'reports', 'unit-disagreements.json'), JSON.stringify({ count: rows.length, rows }, null, 1));
    for (const r of rows) expect(UNITS).toContain(r.registry);
    // Diagnostic bound, scaled to the registry (it was a flat 2000 when the registry held 1,457 id/measure pairs; it now holds thousands of
    // provider-declared units the name guesser never sees). The registry unit always wins, so a disagreement is not a data fault.
    const totalPairs = Object.values(registryDoc.indicators).reduce((n, m) => n + 1 + Object.keys(m.measures ?? {}).length, 0);
    expect(rows.length).toBeLessThan(0.7 * totalPairs);
  });
});

describe('wired files', () => {
  test('every wired file exists, parses, and is a row array', () => {
    for (const f of manifest.files) {
      const p = path.join(ROOT, 'public', f.url);
      expect(fs.existsSync(p)).toBe(true);
      const j = readJson(p);
      expect(Array.isArray(j)).toBe(true);
    }
  }, 180000);

  test('manifest sizes are consistent with disk', () => {
    for (const f of manifest.files.slice(0, 20)) {
      const size = fs.statSync(path.join(ROOT, 'public', f.url)).size;
      expect(Math.abs(size - f.bytes) / Math.max(size, 1)).toBeLessThan(0.5); // regenerate with npm run data:manifest after fixes
    }
  });
});

describe('results file index', () => {
  test('covers every registered data file (ALL_DATA_FILES + ADDITIONAL_DATA_FILES)', () => {
    const urls = new Set<string>();
    const src = fs.readFileSync(path.join(ROOT, 'components/results-client.tsx'), 'utf8');
    for (const m of src.matchAll(/url:\s*'(\/data\/[^']+\.json)'/g)) urls.add(m[1]);
    // registry entries flagged `shard: true` are served from public/data/geo_shards (covered by its own index + __tests__/geo-shard.test.ts)
    const { ADDITIONAL_DATA_FILES } = require('../lib/data-registry') as { ADDITIONAL_DATA_FILES: { url: string; shard?: boolean }[] };
    for (const e of ADDITIONAL_DATA_FILES) if (!e.shard) urls.add(e.url);
    const idx = readJson(path.join(DATA, 'results_file_geo_index.json')) as { files: Record<string, unknown> };
    const missing = [...urls].filter((u) => !(u in idx.files));
    expect(missing).toEqual([]);
    expect(urls.size).toBeGreaterThan(60); // a parse-failure floor, not a count to maintain: retiring empty legacy files (2026-12-25: 78 left) lowers it
  });
});

describe('fix log', () => {
  const fixes = readJson(path.join(DQ, 'fixes.json')).rules as { id: string; file: string; action: string; reason: string; evidence: string; class: string }[];
  test('every rule has id, class, reason and evidence; ids unique', () => {
    const ids = new Set<string>();
    for (const r of fixes) {
      expect(r.id).toMatch(/^F(\d+|-[A-Z]+\d*-\d+)$/); // F123, or a session-scoped id such as F-S11-1 / F-RC-1
      expect(ids.has(r.id)).toBe(false);
      ids.add(r.id);
      expect(r.reason.length).toBeGreaterThan(10);
      expect(r.evidence.length).toBeGreaterThan(5);
      expect(r.class).toBeTruthy();
    }
  });
  test('rules only target files that exist (or are wildcard)', () => {
    for (const r of fixes) if (r.file !== '*' && !(r as { fileDeletedAfter?: string }).fileDeletedAfter) expect(fs.existsSync(path.join(DATA, r.file))).toBe(true);
  });
});

const gate = process.env.RUN_DATA_GATE ? test : test.skip;
gate('npm run data:validate passes (no violation above baseline)', () => {
  execFileSync(process.execPath, ['--max-old-space-size=6000', path.join(DQ, 'validate.mjs')], { stdio: 'pipe', cwd: ROOT });
}, 600000);

describe('reader-facing labels and formats (single source: labels.mjs -> indicator_registry.json)', () => {
  test('every registry label is sentence case, free of table codes/underscores, unit-consistent, with a unitLabel', () => {
    expect(() => execFileSync(process.execPath, [path.join(DQ, 'labels.mjs'), '--check'], { stdio: 'pipe' })).not.toThrow();
  });
  test('indicator_labels.json mirrors the registry and the formatter applies unit + separators', () => {
    const reg = JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8')).indicators;
    const lab = JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_labels.json'), 'utf8')).labels;
    expect(Object.keys(lab).length).toBe(Object.keys(reg).length);
    for (const id of Object.keys(reg).slice(0, 400)) expect(lab[id].l).toBe(reg[id].label);
    const r = createRegistry({ schemaVersion: 1, indicators: reg });
    expect(r.format('stroke', undefined, 49.5)).toBe('49.5 per 100k');
    expect(r.format('WF004', undefined, 30000)).toBe('$30,000');
    expect(r.label('definitely_not_registered_id_2024')).not.toMatch(/_/);
  });
});

describe('mojibake guard', () => {
  test('no garbled text in registry, labels, downloads catalog, shard index or page copy', () => {
    expect(() => execFileSync(process.execPath, [path.join(DQ, 'mojibake.mjs'), '--check'], { stdio: 'pipe' })).not.toThrow();
  });
});

describe('race basis', () => {
  const reg = JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8')).indicators as Record<string, { race_basis?: string }>;
  const CODES = ['acs_iteration', 'nonhispanic_all', 'alone_any_origin', 'mixed', 'not_applicable', 'unverified'];
  test('every indicator has a valid race_basis code', () => {
    const bad = Object.entries(reg).filter(([, e]) => !CODES.includes(e.race_basis as string)).map(([i]) => i);
    expect(bad).toEqual([]);
  });
  test('ACS iteration basis: only White is non-Hispanic; captions never say all groups are non-Hispanic', () => {
    const r = createRegistry({ schemaVersion: 1, indicators: reg as never });
    const acs = Object.keys(reg).find((i) => reg[i].race_basis === 'acs_iteration')!;
    expect(r.raceBasis(acs).caption).toMatch(/White is non-Hispanic/);
    expect(r.raceBasis(acs).caption).toMatch(/can include Hispanic/);
    expect(r.raceBasis('not_a_registered_id').code).toBe('unverified');
    for (const c of CODES) expect(r.raceBasis(Object.keys(reg).find((i) => reg[i].race_basis === c) ?? acs).caption).not.toMatch(/all (race )?groups are non-Hispanic/i);
  });
  test('docs/data-standard.md no longer claims every single-race group is non-Hispanic', () => {
    const d = fs.readFileSync(path.join(ROOT, 'docs', 'data-standard.md'), 'utf8');
    expect(d).not.toMatch(/Asian\/AIAN\/NHPI\/Multiracial mean \*\*non-Hispanic\*\*/);
  });
});
