#!/usr/bin/env node
/**
 * run-wave.mjs -- ONE queued wiring wave, traceable. The only way new data files get registered and
 * sharded (single shard builder / registry owner: the data-gap-wiring session).
 *
 *   node scripts/data-pull/wiring/run-wave.mjs --name "<label>" [--add '<regex on file name>' --manifest <path>]
 *   node scripts/data-pull/wiring/run-wave.mjs --name rebuild            # re-shard/verify only (sources changed)
 *
 * Steps (each appended as one JSON line to scripts/data-pull/reports/wave-log.jsonl:
 *   {ts, wave, step, status, ms, detail}  -- run/step/duration/outcome, the same shape a tracer records):
 *   lock      one wave at a time (scripts/data-pull/.wave.lock; a stale lock whose pid is dead is taken over)
 *   lint      lint-new-file.mjs on every NEW file matching --add (not yet in lib/data-registry.ts)
 *   validate  scripts/data-quality/validate.mjs --file <new files> (strict intake)
 *   register  appends registry entries (shard: true) for the files that passed BOTH; others are reported, not registered
 *   shards    build-geo-shards.mjs  (rows in = out is asserted inside)
 *   verify    verify-shards.mjs full (content sha256 per source + per-shard recount)
 *   index     scripts/build-results-file-index.mjs
 *   dups      scripts/audits/check-duplicate-data.mjs
 * Exit 1 if any step after `register` fails. Never touches data files; only lib/data-registry.ts and geo_shards/.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DATA = path.join(ROOT, 'public', 'data');
const REG = path.join(ROOT, 'lib', 'data-registry.ts');
const LOG = path.join(ROOT, 'scripts', 'data-pull', 'reports', 'wave-log.jsonl');
const LOCK = path.join(ROOT, 'scripts', 'data-pull', '.wave.lock');
const argv = process.argv.slice(2);
const val = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : null; };
const wave = val('name') ?? `wave-${new Date().toISOString().slice(0, 16)}`;
const addRx = val('add');
const manifest = val('manifest') ?? 'scripts/data-pull/manifests/<domain>.json';

fs.mkdirSync(path.dirname(LOG), { recursive: true });
const log = (step, status, ms, detail = {}) => {
  fs.appendFileSync(LOG, JSON.stringify({ ts: new Date().toISOString(), wave, step, status, ms, detail }) + '\n');
  console.log(`[${wave}] ${step.padEnd(8)} ${status.padEnd(5)} ${String(ms).padStart(7)} ms  ${Object.keys(detail).length ? JSON.stringify(detail) : ''}`);
};
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28, ...opts });
const node = process.execPath;
const timed = (fn) => { const t = Date.now(); const r = fn(); return [r, Date.now() - t]; };
const tail = (s, n = 3) => String(s ?? '').trim().split('\n').slice(-n).join(' | ').slice(0, 400);

// ---- lock
let t0 = Date.now();
if (fs.existsSync(LOCK)) {
  const prev = JSON.parse(fs.readFileSync(LOCK, 'utf8') || '{}');
  let alive = false; try { process.kill(prev.pid, 0); alive = true; } catch { /* dead */ }
  if (alive) { log('lock', 'FAIL', 0, { heldBy: prev }); console.error('another wave is running; queue behind it'); process.exit(2); }
}
fs.writeFileSync(LOCK, JSON.stringify({ pid: process.pid, wave, since: new Date().toISOString() }));
const unlock = () => { try { fs.unlinkSync(LOCK); } catch { /* ok */ } };
for (const ev of ['uncaughtException', 'unhandledRejection']) process.on(ev, (e) => { try { log('crash', 'FAIL', 0, { event: ev, error: String(e && e.stack || e).slice(0, 600) }); } catch { /* ignore */ } unlock(); process.exit(1); });
process.on('exit', unlock);
log('lock', 'OK', Date.now() - t0, { pid: process.pid });

// ---- add files
let added = [], rejected = [];
if (addRx) {
  const regText = fs.readFileSync(REG, 'utf8');
  const registered = new Set([...regText.matchAll(/url:\s*'\/data\/([^']+)'/g)].map((m) => m[1]));
  const candidates = fs.readdirSync(DATA).filter((f) => new RegExp(addRx).test(f) && f.endsWith('.json') && !registered.has(f)).sort();
  log('select', 'OK', 0, { candidates: candidates.length });
  const passed = [];
  for (const f of candidates) {
    // pre-registration gate (data-integrity E-007): every id must already have complete registry metadata
    const [pr, msP] = timed(() => run(node, [path.join('scripts', 'data-quality', 'preregister-check.mjs'), path.join('public', 'data', f)]));
    if (pr.status !== 0) { rejected.push({ file: f, step: 'preregister', why: tail(pr.stderr) }); log('preregister', 'FAIL', msP, { file: f, error: tail(pr.stderr) }); continue; }
    const [l, ms1] = timed(() => run(node, [path.join('scripts', 'data-pull', 'wiring', 'lint-new-file.mjs'), f]));
    if (l.status !== 0) { rejected.push({ file: f, step: 'lint', why: tail(l.stdout) }); log('lint', 'FAIL', ms1, { file: f, error: tail(l.stdout) + ' ' + tail(l.stderr) }); continue; }
    log('lint', 'OK', ms1, { file: f });
    passed.push(f);
  }
  if (passed.length) {
    // strict intake validation, one call for all (validator prints violations per file)
    const args = ['--max-old-space-size=8000', path.join('scripts', 'data-quality', 'validate.mjs'), ...passed.flatMap((f) => ['--file', `public/data/${f}`])];
    const [v, ms2] = timed(() => run(node, args));
    if (v.status === 0) { log('validate', 'OK', ms2, { files: passed.length }); added = passed; }
    else {
      log('validate', 'FAIL', ms2, { tail: tail(v.stdout, 6) });
      // find which files fail by validating individually (keeps the good ones moving)
      for (const f of passed) {
        const r = run(node, ['--max-old-space-size=8000', path.join('scripts', 'data-quality', 'validate.mjs'), '--file', `public/data/${f}`]);
        if (r.status === 0) added.push(f); else rejected.push({ file: f, step: 'validate', why: tail(r.stdout, 4) });
      }
    }
  }
  if (added.length) {
    // one registry-entry generation per provenance manifest (a wave may mix domains)
    const manifestFor = (f) => val('manifest') ?? (
      /health_places/.test(f) ? 'scripts/data-pull/manifests/health_places.json'
      : /health_cdc_brfss/.test(f) ? 'scripts/data-pull/manifests/health_cdc_brfss.json'
      : /health_pums/.test(f) ? 'scripts/data-pull/manifests/health_pums.json'
      : /health_nchs_cvd/.test(f) ? 'scripts/data-pull/manifests/health_nchs_cvd.json'
      : /^geo_indicators_health_|social_services|infrastructure/.test(f) ? 'scripts/data-pull/manifests/health_social_infra.json'
      : /^geo_indicators_(housing|demographics|education_acs)/.test(f) ? 'scripts/data-pull/manifests/housing_demographics_education.json'
      : /^geo_indicators_(economics|workforce)/.test(f) ? 'scripts/data-pull/manifests/economics.json'
      : 'scripts/data-pull/manifests/justice.json');
    const groups = new Map();
    for (const f of added) { const m = manifestFor(f); (groups.get(m) ?? groups.set(m, []).get(m)).push(f); }
    let block = ''; let ms3 = 0;
    for (const [m, fs_] of groups) {
      const rx = '^(' + fs_.map((f) => f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')$';
      const [g, ms] = timed(() => run(node, [path.join('scripts', 'data-pull', 'wiring', 'gen-registry-entries.mjs'), rx, m]));
      ms3 += ms;
      if (g.status !== 0) { log('register', 'FAIL', ms3, { tail: tail(g.stderr) }); process.exit(1); }
      block += g.stdout.trimEnd() + '\n';
    }
    let s = fs.readFileSync(REG, 'utf8');
    const j = s.lastIndexOf('];');
    s = s.slice(0, j).replace(/\s+$/, '') + `\n  // ${new Date().toISOString().slice(0, 10)} wave "${wave}"\n` + block + s.slice(j);
    fs.writeFileSync(REG, s);
    log('register', 'OK', ms3, { added: added.length, rejected: rejected.length, manifests: groups.size });
  } else log('register', 'SKIP', 0, { added: 0, rejected: rejected.length });
  if (rejected.length) console.log('REJECTED (not registered):\n' + rejected.map((r) => `  ${r.file} [${r.step}] ${r.why}`).join('\n'));
}

// ---- preflight: refuse truncated sources (cheap tail check on every registered file; 2026-12-20 interrupted-write incident)
{
  const regNow = fs.readFileSync(REG, 'utf8');
  const urls = [...regNow.matchAll(/url:\s*'\/data\/([^']+)'[^\n]*shard:\s*true/g)].map((m) => m[1]);
  const bad = [];
  for (const f of urls) {
    const fp = path.join(DATA, f);
    if (!fs.existsSync(fp)) continue; // missing sources are reported by build/verify with their own message
    const fd = fs.openSync(fp, 'r'); const size = fs.fstatSync(fd).size;
    const n = Math.min(64, size); const buf = Buffer.alloc(n); fs.readSync(fd, buf, 0, n, size - n); fs.closeSync(fd);
    const last = buf.toString('utf8').trimEnd().slice(-1);
    if (size === 0 || (last !== '}' && last !== ']')) bad.push({ file: f, bytes: size, lastChar: last });
  }
  if (bad.length) { log('preflight', 'FAIL', 0, { truncated: bad.length, files: bad.slice(0, 10), error: 'source does not end with } or ] (interrupted write?)' }); console.error('TRUNCATED sources; wave aborted before sharding:\n' + bad.map((b) => `  ${b.file} (${b.bytes} bytes)`).join('\n')); process.exit(1); }
  log('preflight', 'OK', 0, { checked: urls.length });
}

// ---- shards, verify, index, dups
let failed = false;
const step = (name, cmd, args, parse) => {
  const [r, ms] = timed(() => run(cmd, args));
  const out = (r.stdout ?? '') + (r.stderr ?? '');
  const ok = r.status === 0;
  if (!ok) failed = true;
  log(name, ok ? 'OK' : 'FAIL', ms, ok ? parse(out) : { tail: tail(out, 5) });
  return out;
};
const sOut = step('shards', node, [path.join('scripts', 'data-pull', 'wiring', 'build-geo-shards.mjs')], (o) => {
  const m = o.match(/rows in (\d+), sharded (\d+)/); const sh = o.match(/shards: (.*?);/);
  return { sources: (o.match(/(\d+) source files/) || [])[1], rowsIn: m && +m[1], rowsOut: m && +m[2], shards: sh && sh[1] };
});
if (!failed) step('verify', node, [path.join('scripts', 'data-pull', 'wiring', 'verify-shards.mjs')], (o) => ({ line: (o.match(/index: .*/) || [])[0], ok: /shards OK \(full/.test(o) }));
if (!failed) step('index', node, [path.join('scripts', 'build-results-file-index.mjs')], (o) => ({ line: tail(o, 1) }));
if (!failed) step('dups', node, ['--max-old-space-size=6000', path.join('scripts', 'audits', 'check-duplicate-data.mjs')], (o) => ({ line: tail(o, 1) }));
// the catalog and home_stats totals are derived from the shards + registry: regenerate them as the LAST data step, then verify they are
// current, so a wave can never go clean with a stale Downloads catalog or home_stats.json (indicator count, rows, geographies)
if (!failed) step('catalog', node, [path.join('scripts', 'data-pull', 'wiring', 'build-downloads-catalog.mjs')], (o) => ({ line: (o.match(/^catalog: .*/m) || [])[0] }));
if (!failed) step('home', node, [path.join('scripts', 'data-pull', 'wiring', 'build-home-stats.mjs'), '--check'], (o) => ({ line: tail(o, 1) }));
log('done', failed ? 'FAIL' : 'OK', Date.now() - t0, { added: added.length, rejected: rejected.length });
process.exit(failed ? 1 : 0);
