/**
 * Regression tests for the 2026-12-20 incident: a scratch `CF_PAGES=1 npm run build` in a copy whose
 * public/data was a JUNCTION to the real folder moved all 229 registered source files out of the REAL
 * data. scripts/data-pull/wiring/prune-guard.cjs now decides, and must refuse in that situation.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';

const { assessPrune } = require('../scripts/data-pull/wiring/prune-guard.cjs');

function mk(prefix: string) { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }

describe('prune guard', () => {
  let root: string; let real: string; const made: string[] = [];
  beforeEach(() => {
    root = mk('prune-root-'); real = mk('prune-real-'); made.push(root, real);
    fs.mkdirSync(path.join(root, 'public', 'data'), { recursive: true });
    fs.writeFileSync(path.join(root, 'public', 'data', 'x.json'), '[]');
    fs.mkdirSync(path.join(real, 'public', 'data'), { recursive: true });
    fs.writeFileSync(path.join(real, 'public', 'data', 'REAL.json'), '[]');
  });
  afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

  const CF = { CF_PAGES: '1', CF_PAGES_COMMIT_SHA: 'abc123' };

  test('no Pages env and no confirm: nothing to do', () => {
    expect(assessPrune({ root, env: {} }).mode).toBe('none');
  });

  test('bare CF_PAGES=1 (a scratch build) is NOT enough to prune', () => {
    const v = assessPrune({ root, env: { CF_PAGES: '1' } });
    expect(v.mode).toBe('none');
    expect(v.reasons.join(' ')).toMatch(/not a real Cloudflare build/);
  });

  test('real Cloudflare build (CF_PAGES + CF_PAGES_COMMIT_SHA) on a real directory moves', () => {
    expect(assessPrune({ root, env: CF }).mode).toBe('move');
  });

  test('outside Cloudflare, PAGES_PRUNE_CONFIRM=1 only COPIES', () => {
    expect(assessPrune({ root, env: { PAGES_PRUNE_CONFIRM: '1' } }).mode).toBe('copy');
  });

  test('REFUSES when public/data is a junction/symlink to another folder (the incident)', () => {
    fs.rmSync(path.join(root, 'public', 'data'), { recursive: true, force: true });
    fs.symlinkSync(path.join(real, 'public', 'data'), path.join(root, 'public', 'data'), 'junction');
    for (const env of [CF, { ...CF, PAGES_PRUNE_CONFIRM: '1' }, { PAGES_PRUNE_CONFIRM: '1' }]) {
      const v = assessPrune({ root, env });
      expect(v.mode).toBe('refuse');
      expect(v.reasons.join(' ')).toMatch(/symlink\/junction/);
    }
    // and the real data is untouched by merely assessing
    expect(fs.existsSync(path.join(real, 'public', 'data', 'REAL.json'))).toBe(true);
  });

  test('REFUSES when public/ itself is a junction', () => {
    fs.rmSync(path.join(root, 'public'), { recursive: true, force: true });
    fs.symlinkSync(path.join(real, 'public'), path.join(root, 'public'), 'junction');
    const v = assessPrune({ root, env: CF });
    expect(v.mode).toBe('refuse');
    expect(v.reasons.join(' ')).toMatch(/public\/ is a symlink\/junction/);
  });

  test('REFUSES when the working copy root is itself a junction', () => {
    const alias = path.join(mk('prune-alias-'), 'link');
    made.push(path.dirname(alias));
    fs.symlinkSync(root, alias, 'junction');
    const v = assessPrune({ root: alias, env: CF });
    expect(v.mode).toBe('refuse');
  });

  test('REFUSES when public/data does not exist', () => {
    fs.rmSync(path.join(root, 'public', 'data'), { recursive: true, force: true });
    expect(assessPrune({ root, env: CF }).mode).toBe('refuse');
  });
});
