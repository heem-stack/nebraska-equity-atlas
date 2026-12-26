#!/usr/bin/env node
/**
 * integrate-batch.mjs -- stat-datawriter's registration step for ONE staged batch (the front half of run-wave.mjs without its slow legacy shard build:
 * shards are built afterwards by build-geo-shards-incremental.mjs --publish).
 *
 *   node scripts/data-pull/wiring/integrate-batch.mjs --name <wave> --add '<regex on file names>' --manifest <provenance manifest> [--dry-run] [--split]
 *
 * For every file that matches and is not yet in lib/data-registry.ts:
 *   0. (--split) split-suppressed.mjs: suppressed-only rows go to <file>_suppressed.json + suppression_summary.json (shard budget option 3)
 *   1. preregister-check.mjs (every id has complete registry metadata in the provider manifests)
 *   2. lint-new-file.mjs
 *   3. validate.mjs --file (strict intake: sentinels, ranges, units, duplicates, derived value = num/den ...)
 *   4. register: appends the literal `shard: true` entries to lib/data-registry.ts under a dated wave comment
 * Files that fail a step are reported and NOT registered. Companion *_suppressed.json files are never registered.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DATA = path.join(ROOT, 'public', 'data');
const REG = path.join(ROOT, 'lib', 'data-registry.ts');
const argv = process.argv.slice(2);
const val = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : null; };
const wave = val('name') ?? 'batch';
const rx = val('add'); const manifest = val('manifest');
const dry = argv.includes('--dry-run');
if (!rx || !manifest) { console.error('usage: integrate-batch.mjs --name <wave> --add <regex> --manifest <path> [--dry-run] [--split]'); process.exit(2); }
const node = process.execPath;
const run = (args) => spawnSync(node, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 });
const tail = (s, n = 4) => String(s ?? '').trim().split('\n').slice(-n).join(' | ').slice(0, 500);

if (argv.includes('--split') && !dry) { const z = run([path.join('scripts', 'data-pull', 'wiring', 'suppress-zero-pct-high-moe.mjs'), rx]); console.log(tail(z.stdout, 1)); }
if (argv.includes('--split')) { const r = run([path.join('scripts', 'data-pull', 'wiring', 'split-suppressed.mjs'), rx, ...(dry ? ['--dry-run'] : [])]); console.log(tail(r.stdout, 3)); if (r.status !== 0) { console.error(tail(r.stderr)); process.exit(1); } }

const regText = fs.readFileSync(REG, 'utf8');
const registered = new Set([...regText.matchAll(/url:\s*'\/data\/([^']+)'/g)].map((m) => m[1]));
const candidates = fs.readdirSync(DATA).filter((f) => new RegExp(rx).test(f) && f.endsWith('.json') && !f.endsWith('_suppressed.json') && !registered.has(f)).sort();
console.log(`${candidates.length} candidate file(s)`);
const passed = [], rejected = [];
for (const f of candidates) {
  const pr = run([path.join('scripts', 'data-quality', 'preregister-check.mjs'), path.join('public', 'data', f)]);
  if (pr.status !== 0) { rejected.push({ f, step: 'preregister', why: tail(pr.stderr || pr.stdout) }); continue; }
  const l = run([path.join('scripts', 'data-pull', 'wiring', 'lint-new-file.mjs'), f]);
  if (l.status !== 0) { rejected.push({ f, step: 'lint', why: tail(l.stdout) }); continue; }
  passed.push(f);
}
console.log(`preregister + lint: ${passed.length} passed, ${rejected.length} rejected`);
const ok = [];
if (passed.length) {
  const v = run(['--max-old-space-size=10000', path.join('scripts', 'data-quality', 'validate.mjs'), ...passed.flatMap((f) => ['--file', `public/data/${f}`])]);
  if (v.status === 0) { ok.push(...passed); console.log('strict intake validate: PASS'); }
  else {
    console.log('strict intake validate: FAIL for the set; judging each file alone');
    for (const f of passed) { const r = run(['--max-old-space-size=10000', path.join('scripts', 'data-quality', 'validate.mjs'), '--file', `public/data/${f}`]); if (r.status === 0) ok.push(f); else rejected.push({ f, step: 'validate', why: tail(r.stdout, 8) }); }
  }
}
if (ok.length && !dry) {
  const rxOk = '^(' + ok.map((f) => f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')$';
  const g = run([path.join('scripts', 'data-pull', 'wiring', 'gen-registry-entries.mjs'), rxOk, manifest]);
  if (g.status !== 0) { console.error('register FAILED: ' + tail(g.stderr)); process.exit(1); }
  let s = fs.readFileSync(REG, 'utf8');
  const j = s.lastIndexOf('];');
  s = s.slice(0, j).replace(/\s+$/, '') + `\n  // ${new Date().toISOString().slice(0, 10)} wave "${wave}"\n` + g.stdout.trimEnd() + '\n' + s.slice(j);
  fs.writeFileSync(REG, s);
  console.log(`registered ${ok.length} file(s) in lib/data-registry.ts`);
}
if (rejected.length) console.log('REJECTED (not registered):\n' + rejected.map((r) => `  ${r.f} [${r.step}] ${r.why}`).join('\n'));
console.log(`RESULT ${JSON.stringify({ wave, candidates: candidates.length, accepted: ok.length, rejected: rejected.length, dry })}`);
process.exit(rejected.length ? 3 : 0);
