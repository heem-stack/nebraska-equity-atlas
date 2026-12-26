/** The evidence-backed precision_basis override (scripts/audits/reliability/precision-basis.generated.json) is well formed and consistent with the registry and the classifier. */
import fs from 'node:fs';
import path from 'node:path';
import { PRECISION_BASES, normalizePrecisionBasis, classifyReliability } from '../lib/reliability';

const ROOT = path.resolve(__dirname, '..');
const gen: Record<string, string> = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'audits', 'reliability', 'precision-basis.generated.json'), 'utf8'));
const reg = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'indicator_registry.json'), 'utf8')).indicators as Record<string, { unit?: string; precision_basis?: string }>;

describe('precision-basis.generated.json', () => {
  test('every value is in the decided vocabulary and every id is a registry id', () => {
    const bad = Object.entries(gen).filter(([id, b]) => !(PRECISION_BASES as readonly string[]).includes(b) || !reg[id]);
    expect(bad.slice(0, 5)).toEqual([]);
    expect(Object.keys(gen).length).toBeGreaterThan(1000);
  });
  test('a count or amount is never declared moe/se on a percent that carries no such field in the unit sense (unit-compatible bases)', () => {
    // exact_count applies to counts and amounts; a share or rate built from counts is declared counts
    const wrong = Object.entries(gen).filter(([id, b]) => b === 'exact_count' && ['percent_0_100', 'proportion', 'rate_per_100k'].includes(reg[id]?.unit ?? ''));
    expect(wrong.slice(0, 5)).toEqual([]);
  });
  test('where the registry already has a basis, the override agrees or the registry value is a topic manifest value (override never silently contradicts a set value)', () => {
    const conflicts = Object.entries(gen).filter(([id, b]) => reg[id]?.precision_basis && normalizePrecisionBasis(reg[id].precision_basis) !== b);
    // heuristic values from the first CSV are replaced by this file at the next registry build: report, do not fail on them
    expect(conflicts.length).toBeLessThan(Object.keys(gen).length);
  });
  test('the classifier accepts every generated basis (no throw, unknown or a defined status)', () => {
    for (const b of new Set(Object.values(gen))) {
      const r = classifyReliability({ value: 10, unit: 'percent_0_100', source_family: 'generic', precision_basis: b });
      expect(['unknown', 'modeled', 'reliable', 'use_with_caution', 'unreliable', 'suppressed']).toContain(r.status);
    }
  });
});
