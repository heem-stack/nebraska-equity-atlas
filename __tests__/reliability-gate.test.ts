/**
 * reliability-gate.test.ts -- wiring ratchet for the reliability standard (topic-reliability, 2026-12-23).
 *
 * Every component or page that shows an indicator value with a margin of error (it reads `.moe`, `moe:`, publishedValue or isSuppressedRow)
 * must take its status from lib/reliability.ts (classifyReliability / usagePolicy / reliability-display), so that an 'unreliable' value is never
 * shown as a bare number, ranked, or fed into a ratio, gap, REI score or generated text.
 *
 * scripts/audits/reliability/wiring-allow.json lists the files that are NOT wired yet (the baseline measured on 2026-12-23). The list can only
 * SHRINK: a new unwired file fails the test, and a file that is now wired must be removed from the list. Owners wire a file, delete its line,
 * and the ratchet tightens. When the list is empty the gate is complete.
 */
import fs from 'fs';
import path from 'path';

const ROOT = path.resolve(__dirname, '..');
const ALLOW = path.join(ROOT, 'scripts', 'audits', 'reliability', 'wiring-allow.json');
const DISPLAY = /\.moe\b|\bmoe\s*:|publishedValue\(|isSuppressedRow\(/;
const WIRED = /from\s+['"](?:@\/lib\/|(?:\.\.?\/)+(?:lib\/)?)reliability(?:-display)?['"]/;

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (/\.tsx$/.test(e.name)) out.push(p);
  }
  return out;
}
const rel = (p: string) => path.relative(ROOT, p).replace(/\\/g, '/');

const files = [...walk(path.join(ROOT, 'components')), ...walk(path.join(ROOT, 'app'))];
const display = files.filter(f => DISPLAY.test(fs.readFileSync(f, 'utf8')));
const unwired = display.filter(f => !WIRED.test(fs.readFileSync(f, 'utf8'))).map(rel).sort();
const allow: { unwired: string[] } = JSON.parse(fs.readFileSync(ALLOW, 'utf8'));

describe('reliability wiring ratchet', () => {
  test('the detector finds the known value-showing components', () => {
    const names = display.map(rel);
    expect(names).toEqual(expect.arrayContaining(['components/results-client.tsx', 'components/analyze-client.tsx']));
  });
  test('no NEW component shows margin-of-error values without the reliability module', () => {
    const fresh = unwired.filter(f => !allow.unwired.includes(f));
    expect(fresh).toEqual([]);
  });
  test('files that are now wired are removed from the allow list (the list only shrinks)', () => {
    const stale = allow.unwired.filter(f => !unwired.includes(f));
    expect(stale).toEqual([]);
  });
  test('allow list is sorted and unique', () => {
    expect(allow.unwired).toEqual([...new Set(allow.unwired)].sort());
  });
});
