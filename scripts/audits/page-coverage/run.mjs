// Bundles cli.ts (REAL lib functions + app/sitemap) with esbuild and runs it. Read-only; writes only to --out.
//   node scripts/audits/page-coverage/run.mjs [--per-level N] [--out DIR] [--check] [--update-baseline] [--no-cache|--verify-cache] [--no-lock] [--reset-metrics --reset-reason TEXT]
//   npm usage (script entry to be added by stat-datawriter, who owns package.json): "data:page-coverage": "node scripts/audits/page-coverage/run.mjs"
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..', '..');
const tmp = mkdtempSync(path.join(tmpdir(), 'page-cov-'));
const out = path.join(tmp, 'cli.cjs');
try {
  await build({
    entryPoints: [path.join(here, 'cli.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: out,
    tsconfig: path.join(root, 'tsconfig.json'), loader: { '.json': 'json' }, logLevel: 'error',
    define: { 'import.meta.url': '"file:///x"' },
  });
  const r = spawnSync(process.execPath, ['--max-old-space-size=6144', out, ...process.argv.slice(2)], { cwd: root, stdio: 'inherit' });
  process.exitCode = r.status ?? 1;
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
