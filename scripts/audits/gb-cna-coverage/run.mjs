// Bundles cli.ts (which imports the REAL lib functions) with esbuild and runs it as ONE process. Read-only; writes only to --out and the hash-keyed cache.
//   node scripts/audits/gb-cna-coverage/run.mjs --per-level 5
// Efficiency protocol (fix-reports/machine-efficiency-protocol.md):
//  - an exhaustive run (no --per-level, or more than 20 per level) takes the machine-wide heavy.lock (atomic mkdir) and releases it on exit;
//  - the process runs at below-normal priority and with the default heap (raise it with --heap-mb N only after measuring: the report records the peak RSS);
//  - results are cached per geography by the hash of its shard + the code + the registry, so a re-run only re-checks what changed (--no-cache to force).
import { build } from 'esbuild';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..', '..');
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const perLevel = opt('per-level') ? Number(opt('per-level')) : undefined;
const heavy = !args.includes('--from-raw') && (perLevel === undefined || perLevel > 20);
const LOCK = process.env.HEAVY_LOCK ?? path.join(process.env.APPDATA ?? '.', 'Claude', 'side-session-notes', 'local_777af78e-3253-4c02-b056-6f412ff4e574', 'fix-reports', 'heavy.lock');

let haveLock = false;
const release = () => { if (haveLock) { try { rmSync(LOCK, { recursive: true, force: true }); } catch { /* gone */ } haveLock = false; } };
async function acquire() {
  for (;;) {
    try { mkdirSync(LOCK); haveLock = true; writeFileSync(path.join(LOCK, 'owner.txt'), `coverage-harness | run.mjs ${args.join(' ')} | pid ${process.pid} | ${new Date().toISOString()}\n`); return; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      // stale lock: owner.txt older than 3 hours AND its pid gone
      try {
        const f = path.join(LOCK, 'owner.txt');
        const age = Date.now() - statSync(f).mtimeMs;
        const pid = Number(/pid (\d+)/.exec(readFileSync(f, 'utf8'))?.[1]);
        let alive = true; try { process.kill(pid, 0); } catch { alive = false; }
        if (age > 3 * 3600e3 && !alive) { rmSync(LOCK, { recursive: true, force: true }); process.stderr.write(`removed a stale heavy.lock (owner pid ${pid}, ${Math.round(age / 60000)} min old)\n`); continue; }
      } catch { /* lock without owner: wait */ }
      process.stderr.write('waiting for heavy.lock ...\n');
      await sleep(30000);
    }
  }
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { release(); process.exit(130); });
process.on('exit', release);

const tmp = mkdtempSync(path.join(os.tmpdir(), 'gb-cna-cov-'));
const out = path.join(tmp, 'cli.cjs');
try {
  await build({
    entryPoints: [path.join(here, 'cli.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    tsconfig: path.join(root, 'tsconfig.json'),
    loader: { '.json': 'json' },
    logLevel: 'error',
  });
  if (heavy) await acquire();
  const nodeArgs = opt('heap-mb') ? [`--max-old-space-size=${opt('heap-mb')}`] : [];
  const passArgs = args.filter((a, i) => !(a === '--heap-mb' || args[i - 1] === '--heap-mb'));
  const child = spawn(process.execPath, [...nodeArgs, out, ...passArgs], { cwd: root, stdio: 'inherit' });
  try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not permitted: run at normal priority */ }
  const code = await new Promise((resolve) => child.on('exit', (c) => resolve(c ?? 1)));
  process.exitCode = code;
} finally {
  release();
  rmSync(tmp, { recursive: true, force: true });
}
void existsSync;
