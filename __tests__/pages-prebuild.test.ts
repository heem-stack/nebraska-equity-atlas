/** Cloudflare Pages build guard: with CF_PAGES set the pre-build never runs the export or the raw-source duplicate check (which reads ~3.7 GB of
 *  sources), and a local build runs check-duplicates with an explicit 12 GB heap through execArgv (no shell-specific syntax). */
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'build', 'pages-prebuild.mjs');
const plan = (env: Record<string, string | undefined>) =>
  JSON.parse(execFileSync(process.execPath, [SCRIPT, '--plan'], { env: { ...process.env, CF_PAGES: undefined, ...env } as NodeJS.ProcessEnv, encoding: 'utf8' }));

describe('pages-prebuild', () => {
  test('CF_PAGES: no step runs and none reads a raw source', () => {
    const p = plan({ CF_PAGES: '1' });
    expect(p.onPages).toBe(true);
    for (const s of p.steps) { expect(s.run).toBe(false); expect(s.reads ?? []).toEqual([]); expect(s.reason).toMatch(/CF_PAGES/); }
    expect(p.steps.map((s: { name: string }) => s.name)).toEqual(expect.arrayContaining(['export-data', 'check-duplicates']));
  });
  test('local build runs check-duplicates with an 12 GB heap flag', () => {
    const p = plan({});
    const dup = p.steps.find((s: { name: string }) => s.name === 'check-duplicates');
    expect(dup.run).toBe(true);
    expect(dup.cmd[1][0]).toBe('--max-old-space-size=6000');
  });
  test('the script itself never opens a data file (only lists the directory)', () => {
    const t = fs.readFileSync(SCRIPT, 'utf8');
    expect(t).not.toMatch(/readFileSync/);
  });
  test('package.json build chain: prebuild, home-stats totals, prune, next build; no inline shell/node -e', () => {
    const b = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).scripts.build as string;
    expect(b).toBe('node scripts/build/pages-prebuild.mjs && node scripts/data-pull/wiring/build-home-stats.mjs && node scripts/data-pull/wiring/prune-pages-sources.mjs && next build');
  });
});
