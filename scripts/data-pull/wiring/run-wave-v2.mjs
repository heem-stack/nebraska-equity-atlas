#!/usr/bin/env node
/**
 * run-wave-v2.mjs -- transactional wave runner (R2 / ADR-002 + ADR-004). A NEW file: run-wave.mjs is unchanged and keeps working.
 *
 *   node scripts/data-pull/wiring/run-wave-v2.mjs --name <wave> --add '<regex on file name>' --manifest <provenance manifest>
 *   node scripts/data-pull/wiring/run-wave-v2.mjs --name <wave> --intake <incoming.json>      { "files": [ { "file": "...", "manifest": "..." } ] }
 *   node scripts/data-pull/wiring/run-wave-v2.mjs --name rebuild                              no new sources; rebuild/verify the current set
 *
 * DEFAULT MODE IS --dry-run: everything is written under --out-dir (default <os tmp>/nea-wave-v2/<runId>); the real
 * manifest, lib/data-registry.ts, public/data/** and wave-log.jsonl are not touched. The builder runs in plan mode
 * (`--dry-run`: reads and hashes sources, writes nothing) unless --build is given, which builds into the scratch dir.
 * `--cutover` is the real thing: exclusive lock (open 'wx'), the live shard folder is swapped by the R1 builder, the
 * manifest and the generated registry are written, one lineage record goes to scripts/data-pull/reports/wave-log.jsonl.
 *
 * Stages (each one JSONL record, same shape as run-wave.mjs: {ts, wave, step, status, ms, detail} + run_id, exit):
 *   lock -> load (manifest or seed, drift check) -> select -> lint (+preregister) -> validate -> stage (candidate manifest + registry, scratch)
 *   -> preflight (truncation) -> build (R1 builder, NO publish) -> verify (index vs candidate, re-stat of sources)
 *   -> publish (cutover only: builder --publish --wave-pid) -> REGISTER (manifest + generated registry; LAST mutation of the sources of truth)
 *   -> index -> dups -> lineage.   A failure after the first live mutation rolls back (manifest, registry, results index, shards).
 *
 * Exit codes: 0 ok | 10 data rejected (intake/contract/verify; also "wave finished but some candidates were rejected")
 *             20 stale or changed inputs, retry | 30 tool crash or resource limit (not a data verdict) | 40 lock held by another pid.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  ManifestError, addRegistrySources, atomicWriteFile, generateLegacyBlock, generateRegistryText, manifestHash, parseLegacyBlock,
  parseRegistryEntryLine, parseRegistryText, readManifest, seedManifest, serializeManifest, validateManifest,
} from './lib/manifest.mjs';
import { sourceHashOfBuffer } from './lib/pieces.mjs';

export const EXIT = { OK: 0, DATA_REJECTED: 10, STALE: 20, CRASH: 30, LOCK_HELD: 40 };
const HERE = path.dirname(fileURLToPath(import.meta.url));

class WaveError extends Error {
  constructor(exit, message, detail = {}) { super(message); this.name = 'WaveError'; this.exit = exit; this.detail = detail; }
}

// ------------------------------------------------------------------------------------------------ options
const VALUE = new Set(['name', 'add', 'manifest', 'intake', 'root', 'out-dir', 'tool', 'on-reject', 'stale-ms', 'cache', 'restore', 'max-heap', 'heartbeat-ms']);
const REPEAT = new Set(['tool']);
export function parseArgs(argv) {
  const o = { tool: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new WaveError(EXIT.CRASH, `unexpected argument: ${a}`);
    const n = a.slice(2);
    if (VALUE.has(n)) {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) throw new WaveError(EXIT.CRASH, `--${n} needs a value`);
      if (REPEAT.has(n)) o[n].push(v); else o[n] = v;
    } else o[n] = true;
  }
  if (o.cutover && o['dry-run']) throw new WaveError(EXIT.CRASH, '--cutover and --dry-run are mutually exclusive');
  if (o['on-reject'] && !['continue', 'abort'].includes(o['on-reject'])) throw new WaveError(EXIT.CRASH, '--on-reject must be continue|abort');
  return o;
}

// ------------------------------------------------------------------------------------------------ helpers
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const tail = (s, n = 4) => String(s ?? '').trim().split('\n').slice(-n).join(' | ').slice(0, 500);
const exists = (p) => { try { fs.accessSync(p); return true; } catch { return false; } };
const alive = (pid) => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readText = (p) => fs.readFileSync(p, 'utf8');

/** Run a child process asynchronously (the heartbeat timer keeps firing while a long tool runs). */
function run(cmd, args, { cwd, env } = {}) {
  return new Promise((resolve) => {
    let out = ''; let err = ''; const CAP = 2 << 20;
    let child;
    try { child = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }); } catch (e) { resolve({ status: null, signal: null, stdout: '', stderr: String(e.message), spawnError: true }); return; }
    child.stdout.on('data', (d) => { out += d; if (out.length > CAP) out = out.slice(-CAP); });
    child.stderr.on('data', (d) => { err += d; if (err.length > CAP) err = err.slice(-CAP); });
    child.on('error', (e) => resolve({ status: null, signal: null, stdout: out, stderr: err + String(e.message), spawnError: true }));
    child.on('close', (status, signal) => resolve({ status, signal, stdout: out, stderr: err }));
  });
}

// ------------------------------------------------------------------------------------------------ lock (exclusive create)
/**
 * Acquire `lockFile` with open(..., 'wx'): creation is atomic, so two runners starting in the same millisecond cannot both
 * win. An existing lock is stale when its pid is dead, or (recycled-pid guard) when it carries a heartbeat older than
 * `staleMs`. A stale lock is first RENAMED away (atomic; only one racer succeeds) and then re-created with 'wx'.
 * Returns { release(), info, tookOver } or throws WaveError(40).
 */
export async function acquireLock(lockFile, info, { staleMs = 10 * 60 * 1000, ownerPid = process.pid } = {}) {
  fs.mkdirSync(path.dirname(lockFile), { recursive: true });
  const body = () => JSON.stringify({ pid: ownerPid, since: info.since ?? new Date().toISOString(), heartbeat: new Date().toISOString(), ...info });
  let tookOver = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    let fd;
    try { fd = fs.openSync(lockFile, 'wx'); } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      // somebody holds (or left) a lock
      let prev = null; let text = '';
      for (let i = 0; i < 4 && !prev; i++) { // the writer may be between open() and write()
        try { text = readText(lockFile); } catch (er) { if (er.code === 'ENOENT') break; throw er; }
        try { prev = JSON.parse(text); } catch { await sleep(75); }
      }
      if (!exists(lockFile)) continue; // released meanwhile: try to create again
      let st; try { st = fs.statSync(lockFile); } catch { continue; }
      const age = Date.now() - (prev?.heartbeat ? Date.parse(prev.heartbeat) : st.mtimeMs);
      const pid = Number(prev?.pid);
      let stale; let why;
      if (!prev) { stale = Date.now() - st.mtimeMs > staleMs; why = 'unreadable lock file'; }
      else if (!alive(pid)) { stale = true; why = `pid ${pid} is dead`; }
      else if (pid === ownerPid) { throw new WaveError(EXIT.LOCK_HELD, `lock ${lockFile} is already held by this process`, { heldBy: prev }); }
      else if (prev.heartbeat && age > staleMs) { stale = true; why = `heartbeat ${Math.round(age / 1000)}s old (pid ${pid} may be recycled)`; }
      else { stale = false; }
      if (!stale) throw new WaveError(EXIT.LOCK_HELD, `another wave holds ${lockFile}`, { heldBy: prev ?? { unreadable: true } });
      const gone = `${lockFile}.stale-${process.pid}-${Date.now()}`;
      try { fs.renameSync(lockFile, gone); } catch (er) { if (er.code === 'ENOENT') continue; throw er; }
      tookOver = { previous: prev, why, movedTo: path.basename(gone) };
      try { fs.unlinkSync(gone); } catch { /* keep it if it cannot be removed */ }
      continue;
    }
    try { fs.writeSync(fd, body()); } finally { fs.closeSync(fd); }
    let lastWritten = JSON.parse(body());
    const heartbeat = setInterval(() => {
      try { const cur = JSON.parse(readText(lockFile)); if (cur.run_id !== info.run_id) return; lastWritten = { ...cur, heartbeat: new Date().toISOString() }; fs.writeFileSync(lockFile, JSON.stringify(lastWritten)); } catch { /* lock removed or being replaced */ }
    }, Math.max(50, info.heartbeatMs ?? 30_000));
    heartbeat.unref?.();
    return {
      info: lastWritten, tookOver,
      release() {
        clearInterval(heartbeat);
        try { const cur = JSON.parse(readText(lockFile)); if (cur.run_id === info.run_id && Number(cur.pid) === ownerPid) fs.unlinkSync(lockFile); } catch { /* already gone */ }
      },
    };
  }
  throw new WaveError(EXIT.LOCK_HELD, `could not acquire ${lockFile} after repeated attempts`);
}

// ------------------------------------------------------------------------------------------------ main
export async function runWave(argv) {
  const opts = parseArgs(argv);
  const runId = `${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}-${crypto.randomBytes(3).toString('hex')}`;
  const root = path.resolve(opts.root ?? path.resolve(HERE, '..', '..', '..'));
  const cutover = !!opts.cutover;
  const mode = cutover ? 'cutover' : 'dry-run';
  const wave = opts.name ?? `wave-${new Date().toISOString().slice(0, 16)}`;
  const P = {
    data: path.join(root, 'public', 'data'),
    registry: path.join(root, 'lib', 'data-registry.ts'),
    results: path.join(root, 'components', 'results-client.tsx'),
    manifest: path.join(root, 'public', 'data', 'manifest', 'sources.json'),
    resultsIndex: path.join(root, 'public', 'data', 'results_file_geo_index.json'),
    log: path.join(root, 'scripts', 'data-pull', 'reports', 'wave-log.jsonl'),
    lock: path.join(root, 'scripts', 'data-pull', '.wave.lock'),
  };
  const outDir = path.resolve(opts['out-dir'] ?? (cutover ? path.join(root, 'scripts', 'data-pull', '.cache', 'wave-runs', runId) : path.join(os.tmpdir(), 'nea-wave-v2', runId)));
  fs.mkdirSync(outDir, { recursive: true });
  const logFile = cutover ? P.log : path.join(outDir, 'wave-log.jsonl');
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const heap = `--max-old-space-size=${opts['max-heap'] ?? 8000}`;
  const T = (name, dflt) => { const o = opts.tool.find((x) => x.startsWith(name + '=')); return o ? o.slice(name.length + 1) : dflt ? path.join(root, dflt) : null; };
  const tools = {
    lint: T('lint', 'scripts/data-pull/wiring/lint-new-file.mjs'),
    preregister: T('preregister', 'scripts/data-quality/preregister-check.mjs'),
    validate: T('validate', 'scripts/data-quality/validate.mjs'),
    genEntries: T('genEntries', 'scripts/data-pull/wiring/gen-registry-entries.mjs'),
    builder: T('builder', 'scripts/data-pull/wiring/build-geo-shards-incremental.mjs'),
    index: T('index', 'scripts/build-results-file-index.mjs'),
    dups: T('dups', 'scripts/audits/check-duplicate-data.mjs'),
  };
  const node = process.execPath;

  const stages = []; const t0 = Date.now();
  const gitSha = (() => { try { const r = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true }); return r.status === 0 ? r.stdout.trim() : null; } catch { return null; } })();
  const log = (step, status, ms, detail = {}, exit) => {
    const rec = { ts: new Date().toISOString(), wave, step, status, ms, detail, run_id: runId, runner: 'v2', mode, ...(exit != null ? { exit } : {}) };
    fs.appendFileSync(logFile, JSON.stringify(rec) + '\n');
    console.log(`[${wave}] ${step.padEnd(9)} ${String(status).padEnd(5)} ${String(ms).padStart(7)} ms  ${Object.keys(detail).length ? JSON.stringify(detail).slice(0, 300) : ''}`);
    return rec;
  };
  const stage = async (name, fn) => {
    const t = Date.now();
    try {
      const d = (await fn()) ?? {};
      const status = d.skipped ? 'SKIP' : 'OK';
      stages.push({ step: name, status, ms: Date.now() - t, exit: 0 });
      log(name, status, Date.now() - t, d);
      return d;
    } catch (e) {
      const we = e instanceof WaveError ? e : (e instanceof ManifestError ? new WaveError(EXIT.DATA_REJECTED, e.message) : new WaveError(EXIT.CRASH, String(e?.stack ?? e).slice(0, 700)));
      stages.push({ step: name, status: 'FAIL', ms: Date.now() - t, exit: we.exit });
      log(name, 'FAIL', Date.now() - t, { error: we.message.slice(0, 700), ...we.detail }, we.exit);
      throw we;
    }
  };

  const skip = (name, detail = {}) => { stages.push({ step: name, status: 'SKIP', ms: 0, exit: 0 }); log(name, 'SKIP', 0, detail); };

  // ---------------------------------------------------------------- manual restore from a crashed run
  if (opts.restore) return restoreRun(path.resolve(opts.restore), { P, tools, node, heap, root, opts, runId, wave, log, stage, cutover: true });

  // ---------------------------------------------------------------- lock
  const lockFile = cutover ? P.lock : path.join(outDir, '.wave.lock');
  let lock = null;
  const state = { published: false, registered: false, indexed: false, builtOut: null };
  let finalExit = EXIT.OK; let finalNote = null; let candidate = null; let inputHash = null; let outputHash = null;
  let buildResult = null; let builtIndex = null;
  const summary = { added: [], rejected: [], rolledBack: false };

  const journalPath = path.join(outDir, 'pre', 'journal.json');
  const writeJournal = () => atomicWriteFile(journalPath, JSON.stringify({ runId, wave, mode, state, files: pre.files }, null, 2));
  const pre = { files: [] };
  const backup = (target) => {
    const rel = path.relative(root, target);
    const dest = path.join(outDir, 'pre', 'files', rel);
    if (exists(target)) { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.copyFileSync(target, dest); pre.files.push({ target, backup: dest, sha256: sha(fs.readFileSync(target)) }); } else pre.files.push({ target, backup: null, sha256: null });
  };

  try {
    await stage('lock', async () => {
      lock = await acquireLock(lockFile, { run_id: runId, wave, mode, heartbeatMs: Number(opts['heartbeat-ms'] ?? 30_000) }, { staleMs: Number(opts['stale-ms'] ?? 10 * 60 * 1000) });
      const d = { pid: process.pid, lock: path.relative(root, lockFile) };
      if (lock.tookOver) d.tookOverStale = lock.tookOver;
      if (!cutover) { try { const real = JSON.parse(readText(P.lock)); if (alive(Number(real.pid))) d.realLockHeldBy = { pid: real.pid, wave: real.wave }; } catch { /* no real lock */ } }
      return d;
    });
    for (const ev of ['SIGINT', 'SIGTERM']) process.once(ev, async () => { try { await emergency(`signal ${ev}`); } finally { process.exit(EXIT.CRASH); } });

    // ------------------------------------------------------------ load: manifest (or seed) + drift check
    let manifest; let seeded = false;
    await stage('load', async () => {
      const regText = readText(P.registry);
      const resText = exists(P.results) ? readText(P.results) : null;
      if (exists(P.manifest)) manifest = readManifest(P.manifest);
      else {
        if (resText == null) throw new WaveError(EXIT.DATA_REJECTED, `no manifest at ${path.relative(root, P.manifest)} and no ${path.relative(root, P.results)} to seed from`);
        manifest = seedManifest({ registryText: regText, resultsText: resText, registryPath: path.relative(root, P.registry), resultsPath: path.relative(root, P.results) });
        seeded = true;
      }
      if (resText != null) { // the legacy block is owned by results-ux: the manifest only MIRRORS it, refreshed on every run
        const leg = parseLegacyBlock(resText);
        manifest.sources = [...manifest.sources.filter((s) => s.wiring !== 'legacy'), ...leg.sources];
        manifest.layout.legacy = leg.layout;
      }
      const gen = generateRegistryText(manifest);
      if (gen !== regText) {
        if (opts.reseed) {
          const fresh = parseRegistryText(regText); const old = new Map(manifest.sources.map((s) => [s.file, s]));
          manifest.sources = [...fresh.sources.map((s) => ({ ...s, ...(old.has(s.file) ? { sha256: old.get(s.file).sha256, bytes: old.get(s.file).bytes, rows: old.get(s.file).rows, addedInWave: old.get(s.file).addedInWave ?? s.addedInWave } : {}) })), ...manifest.sources.filter((s) => s.wiring === 'legacy')];
          manifest.layout.registry = fresh.layout;
        } else {
          let n = 0; const a = gen.split('\n'); const b = regText.split('\n'); for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) n++;
          throw new WaveError(EXIT.DATA_REJECTED, `lib/data-registry.ts differs from the registry generated from the manifest (${n} line(s)): it was edited by hand or by run-wave.mjs. Reconcile, or pass --reseed to rebuild the manifest from the current registry.`, { differingLines: n });
        }
      }
      const errs = validateManifest(manifest);
      if (errs.length) throw new WaveError(EXIT.DATA_REJECTED, `manifest invalid: ${errs.slice(0, 5).join('; ')}`);
      inputHash = manifestHash(manifest);
      return { seeded, sources: manifest.sources.length, registry: manifest.sources.filter((s) => s.wiring === 'registry').length, legacy: manifest.sources.filter((s) => s.wiring === 'legacy').length, input_manifest_sha256: inputHash };
    });

    // pre-wave state (restorable): the files this run may rewrite
    if (cutover) { for (const f of [P.manifest, P.registry, P.resultsIndex]) backup(f); writeJournal(); }

    // ------------------------------------------------------------ select candidates
    let candidates = [];
    await stage('select', async () => {
      const have = new Set(manifest.sources.map((s) => s.file));
      let list = [];
      if (opts.intake) {
        const it = JSON.parse(readText(path.resolve(opts.intake)));
        list = (it.files ?? []).map((f) => ({ file: f.file, manifest: f.manifest ?? opts.manifest ?? null }));
      } else if (opts.add) {
        const re = new RegExp(opts.add);
        list = fs.readdirSync(P.data).filter((f) => re.test(f) && f.endsWith('.json')).sort().map((f) => ({ file: f, manifest: opts.manifest ?? null }));
      }
      const missing = list.filter((c) => !exists(path.join(P.data, c.file)));
      if (missing.length) throw new WaveError(EXIT.STALE, `intake lists ${missing.length} file(s) that are not in public/data (renamed or not written yet): ${missing.slice(0, 5).map((m) => m.file).join(', ')}`);
      candidates = list.filter((c) => !have.has(c.file));
      const already = list.length - candidates.length;
      return { listed: list.length, candidates: candidates.length, alreadyWired: already };
    });

    // ------------------------------------------------------------ lint + preregister
    const passedLint = [];
    if (candidates.length) {
      await stage('lint', async () => {
        for (const c of candidates) {
          if (tools.preregister && tools.preregister !== 'skip') {
            const r = await run(node, [tools.preregister, path.join('public', 'data', c.file)], { cwd: root });
            if (r.status !== 0) { summary.rejected.push({ file: c.file, step: 'preregister', why: tail(r.stderr || r.stdout) }); continue; }
          }
          if (!c.manifest) { summary.rejected.push({ file: c.file, step: 'intake', why: 'no provenance manifest given (--manifest or intake file entry); the old filename-regex fallback is gone' }); continue; }
          if (tools.lint && tools.lint !== 'skip') {
            const r = await run(node, [tools.lint, c.file], { cwd: root });
            if (r.status !== 0) { summary.rejected.push({ file: c.file, step: 'lint', why: tail(r.stdout + ' ' + r.stderr) }); continue; }
          }
          passedLint.push(c);
        }
        return { checked: candidates.length, passed: passedLint.length, rejected: summary.rejected.length };
      });
    } else skip('lint', { reason: 'no new candidates' });

    // ------------------------------------------------------------ validate (strict intake)
    let accepted = [];
    if (passedLint.length) {
      await stage('validate', async () => {
        const runValidate = (files) => run(node, [heap, tools.validate, ...files.flatMap((f) => ['--file', `public/data/${f}`])], { cwd: root });
        if (tools.validate === 'skip') { accepted = passedLint; return { skipped: true }; }
        const r = await runValidate(passedLint.map((c) => c.file));
        if (r.status === 0) accepted = passedLint;
        else for (const c of passedLint) { // find the offenders, keep the good ones
          const one = await runValidate([c.file]);
          if (one.status === 0) accepted.push(c);
          else if (one.status === null || /out of memory|heap|ENOMEM/i.test(one.stderr)) throw new WaveError(EXIT.CRASH, `validator crashed on ${c.file}: ${tail(one.stderr)}`);
          else summary.rejected.push({ file: c.file, step: 'validate', why: tail(one.stdout, 4) });
        }
        return { files: passedLint.length, accepted: accepted.length };
      });
    } else skip('validate', { reason: 'nothing passed lint' });

    if (summary.rejected.length) {
      console.log('REJECTED (not registered):\n' + summary.rejected.map((r) => `  ${r.file} [${r.step}] ${r.why}`).join('\n'));
      if ((opts['on-reject'] ?? 'continue') === 'abort') throw new WaveError(EXIT.DATA_REJECTED, `${summary.rejected.length} candidate(s) rejected and --on-reject=abort`, { rejected: summary.rejected });
    }

    // ------------------------------------------------------------ stage the candidate manifest + registry (scratch only)
    const cand = path.join(outDir, 'candidate');
    candidate = JSON.parse(JSON.stringify(manifest));
    await stage('stage', async () => {
      if (accepted.length) {
        const groups = new Map();
        for (const c of accepted) (groups.get(c.manifest) ?? groups.set(c.manifest, []).get(c.manifest)).push(c.file);
        const fresh = [];
        for (const [m, files] of groups) {
          const rx = '^(' + files.map((f) => f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')$';
          const r = await run(node, [tools.genEntries, rx, m], { cwd: root });
          if (r.status !== 0) throw new WaveError(EXIT.CRASH, `registry-entry generator failed: ${tail(r.stderr)}`);
          const got = new Map();
          r.stdout.split('\n').forEach((l, i) => { if (/^\s*\{ url:/.test(l)) { const s = parseRegistryEntryLine(l.replace(/\r$/, ''), i + 1); got.set(s.file, s); } });
          for (const f of files) {
            if (got.has(f)) fresh.push(got.get(f));
            else summary.rejected.push({ file: f, step: 'register-entry', why: 'generator produced no entry' });
          }
        }
        summary.added = fresh.map((s) => s.file);
        candidate = addRegistrySources(candidate, fresh, { wave });
      }
      const errs = validateManifest(candidate);
      if (errs.length) throw new WaveError(EXIT.DATA_REJECTED, `candidate manifest invalid: ${errs.slice(0, 5).join('; ')}`);
      atomicWriteFile(path.join(cand, 'sources.json'), serializeManifest(candidate));
      atomicWriteFile(path.join(cand, 'data-registry.ts'), generateRegistryText(candidate));
      atomicWriteFile(path.join(cand, 'ALL_DATA_FILES.block.tsx'), generateLegacyBlock(candidate) + '\n');
      return { added: summary.added.length, rejected: summary.rejected.length, shardSources: candidate.sources.filter((s) => s.shard).length };
    });

    const shardFiles = candidate.sources.filter((s) => s.shard).map((s) => s.file).sort();

    // ------------------------------------------------------------ preflight: refuse truncated sources, take a stat snapshot
    const snapshot = new Map();
    await stage('preflight', async () => {
      const bad = [];
      for (const f of shardFiles) {
        const fp = path.join(P.data, f);
        if (!exists(fp)) throw new WaveError(EXIT.STALE, `registered source is missing: ${f} (renamed or deleted by another session)`, { file: f });
        const fd = fs.openSync(fp, 'r'); const st = fs.fstatSync(fd);
        const n = Math.min(64, st.size); const buf = Buffer.alloc(n); fs.readSync(fd, buf, 0, n, st.size - n); fs.closeSync(fd);
        const last = buf.toString('utf8').trimEnd().slice(-1);
        snapshot.set(f, { size: st.size, mtimeMs: st.mtimeMs });
        if (st.size === 0 || (last !== '}' && last !== ']')) bad.push({ file: f, bytes: st.size, lastChar: last, ageS: Math.round((Date.now() - st.mtimeMs) / 1000) });
      }
      if (bad.length) {
        const fresh = bad.some((b) => b.ageS < 120); // still being written: retry later, not a verdict on the data
        throw new WaveError(fresh ? EXIT.STALE : EXIT.DATA_REJECTED, `${bad.length} source(s) do not end with } or ] (${fresh ? 'a write is probably still in progress' : 'interrupted write?'})`, { truncated: bad.slice(0, 10) });
      }
      return { checked: shardFiles.length };
    });
    const changedSince = () => { const ch = []; for (const [f, s0] of snapshot) { try { const s = fs.statSync(path.join(P.data, f)); if (s.size !== s0.size || s.mtimeMs !== s0.mtimeMs) ch.push(f); } catch { ch.push(f); } } return ch; };

    // ------------------------------------------------------------ build (R1 builder, never --publish here)
    const full = cutover || !!opts.build;
    const buildOut = cutover ? path.join(P.data, 'geo_shards.next') : path.join(outDir, 'geo_shards.next');
    const classify = (r, who) => {
      if (r.spawnError || r.status === null) return new WaveError(EXIT.CRASH, `${who} did not run to completion (${r.signal ?? 'spawn error'}): ${tail(r.stderr)}`);
      if (r.status === 10) return new WaveError(EXIT.DATA_REJECTED, `${who} rejected the data: ${tail(r.stderr + r.stdout)}`);
      if (r.status === 20) return new WaveError(EXIT.STALE, `${who} reports stale or changed inputs: ${tail(r.stderr + r.stdout)}`);
      return new WaveError(EXIT.CRASH, `${who} exited ${r.status}: ${tail(r.stderr + r.stdout)}`);
    };
    const parseResult = (out) => { const l = out.split('\n').reverse().find((x) => x.startsWith('RESULT ')); try { return l ? JSON.parse(l.slice(7)) : null; } catch { return null; } };
    await stage('build', async () => {
      const args = [heap, tools.builder, '--registry', path.join(cand, 'data-registry.ts'), '--data-dir', P.data, '--out', buildOut, '--wave-pid', String(process.pid), '--lock', P.lock];
      if (opts.cache) args.push('--cache', path.resolve(opts.cache));
      if (!full) args.push('--dry-run'); // plan mode: hashes sources, writes nothing
      if (full && cutover) state.builtOut = buildOut;
      const r = await run(node, args, { cwd: root });
      buildResult = parseResult(r.stdout);
      if (r.status !== 0) throw classify(r, 'builder');
      return { mode: full ? 'build' : 'plan', ...(buildResult ? { runId: buildResult.runId, piecesBuilt: buildResult.piecesBuilt, piecesToBuild: buildResult.piecesToBuild, piecesReused: buildResult.piecesReused, shardsWritten: buildResult.shardsWritten, shardsReused: buildResult.shardsReused, rowsIn: buildResult.rowsIn, rowsSharded: buildResult.rowsSharded, rowsSkipped: buildResult.rowsSkipped, peakRssMB: buildResult.peakRssMB } : { note: 'builder printed no RESULT line' }) };
    });

    // ------------------------------------------------------------ verify
    await stage('verify', async () => {
      const ch = changedSince();
      if (ch.length) throw new WaveError(EXIT.STALE, `${ch.length} source(s) changed after the snapshot (another session wrote them): ${ch.slice(0, 5).join(', ')}`, { changed: ch.slice(0, 20) });
      if (!full) return { mode: 'plan', sources: shardFiles.length, note: 'plan only: no shards were built (use --build for a scratch build, --cutover for the real run)' };
      const ip = path.join(buildOut, 'index.json');
      if (!exists(ip)) throw new WaveError(EXIT.DATA_REJECTED, `build produced no index.json in ${buildOut}`);
      builtIndex = JSON.parse(readText(ip));
      const problems = [];
      if (buildResult?.runId && builtIndex.runId !== buildResult.runId) problems.push(`index runId ${builtIndex.runId} != builder runId ${buildResult.runId}`);
      const a = [...(builtIndex.sources ?? [])].sort();
      if (a.length !== shardFiles.length || a.some((f, i) => f !== shardFiles[i])) {
        const sa = new Set(a); const sb = new Set(shardFiles);
        problems.push(`shard index sources != manifest shard set (missing from index: ${shardFiles.filter((f) => !sa.has(f)).slice(0, 5).join(', ') || '-'}; not in manifest: ${a.filter((f) => !sb.has(f)).slice(0, 5).join(', ') || '-'})`);
      }
      let shards = 0; let rows = 0; let missingShard = 0;
      for (const [level, ids] of Object.entries(builtIndex.levels ?? {})) for (const [id, st] of Object.entries(ids)) {
        shards++; rows += st.rows;
        if (!exists(path.join(buildOut, level, `${id}.json`))) { if (missingShard++ < 3) problems.push(`shard file missing: ${level}/${id}`); }
      }
      if (buildResult) {
        if (buildResult.rowsSharded != null && buildResult.rowsSharded !== rows) problems.push(`rows in index (${rows}) != builder rowsSharded (${buildResult.rowsSharded})`);
        if (buildResult.rowsIn != null && buildResult.rowsIn !== (buildResult.rowsSharded ?? 0) + (buildResult.rowsSkipped ?? 0)) problems.push(`rowsIn ${buildResult.rowsIn} != sharded ${buildResult.rowsSharded} + skipped ${buildResult.rowsSkipped}`);
      }
      if (opts['verify-hash']) {
        for (const f of shardFiles) { const h = sourceHashOfBuffer(fs.readFileSync(path.join(P.data, f))); if (builtIndex.sourceHashes?.[f] !== h) { problems.push(`source changed since build: ${f}`); break; } }
      }
      if (problems.length) throw new WaveError(problems.some((p) => /changed since build/.test(p)) ? EXIT.STALE : EXIT.DATA_REJECTED, `verification failed: ${problems.join('; ')}`, { problems });
      return { mode: 'build', shards, rows, sources: a.length };
    });

    // ------------------------------------------------------------ publish (cutover only)
    if (cutover && full) {
      await stage('publish', async () => {
        const ch = changedSince();
        if (ch.length) throw new WaveError(EXIT.STALE, `${ch.length} source(s) changed before publish: ${ch.slice(0, 5).join(', ')}`);
        state.published = 'started'; writeJournal();
        const r = await run(node, [heap, tools.builder, '--registry', path.join(cand, 'data-registry.ts'), '--data-dir', P.data, '--out', buildOut, '--publish', '--wave-pid', String(process.pid), '--lock', P.lock, ...(opts.cache ? ['--cache', path.resolve(opts.cache)] : [])], { cwd: root });
        if (r.status !== 0) throw classify(r, 'builder --publish');
        state.published = true; state.builtOut = null; writeJournal();
        const res = parseResult(r.stdout);
        return { published: res?.published ?? true, shardsWritten: res?.shardsWritten };
      });
    } else skip('publish', { reason: cutover ? 'no build' : 'dry-run never swaps the live shard folder' });

    // ------------------------------------------------------------ REGISTER: the last mutation of the sources of truth
    await stage('register', async () => {
      const final = JSON.parse(JSON.stringify(candidate));
      for (const s of final.sources) {
        if (!s.shard) continue;
        const h = builtIndex?.sourceHashes?.[s.file]; if (h) s.sha256 = h;
        try { s.bytes = fs.statSync(path.join(P.data, s.file)).size; } catch { /* keep */ }
      }
      final.lastWave = { run_id: runId, wave, at: new Date().toISOString(), added: summary.added.length, codecHash: builtIndex?.codecHash ?? null, shardRunId: builtIndex?.runId ?? buildResult?.runId ?? null };
      const errs = validateManifest(final);
      if (errs.length) throw new WaveError(EXIT.DATA_REJECTED, `final manifest invalid: ${errs.slice(0, 5).join('; ')}`);
      const regText = generateRegistryText(final);
      outputHash = manifestHash(final);
      if (cutover) {
        state.registered = 'started'; writeJournal();
        atomicWriteFile(P.manifest, serializeManifest(final));
        atomicWriteFile(P.registry, regText);
        state.registered = true; writeJournal();
      } else {
        atomicWriteFile(path.join(outDir, 'sources.json'), serializeManifest(final));
        atomicWriteFile(path.join(outDir, 'data-registry.ts'), regText);
      }
      atomicWriteFile(path.join(outDir, 'ALL_DATA_FILES.block.tsx'), generateLegacyBlock(final) + '\n');
      candidate = final;
      return { target: cutover ? 'live' : 'scratch', added: summary.added.length, registryBytes: regText.length, output_manifest_sha256: outputHash };
    });

    // ------------------------------------------------------------ index (derived artifact; reads the registry written above)
    if (cutover || opts['with-index']) {
      await stage('index', async () => {
        if (!cutover) return { skipped: true, note: 'dry-run never writes results_file_geo_index.json' };
        const r = await run(node, [tools.index], { cwd: root });
        state.indexed = true; if (cutover) writeJournal();
        if (r.status !== 0) throw classify(r, 'results-file index');
        return { line: tail(r.stdout, 1) };
      });
    } else skip('index', { reason: 'dry-run (pass --with-index only with --cutover)' });

    // ------------------------------------------------------------ dups (the heavy final gate; a crash is not a data verdict)
    if (cutover || opts['with-dups']) {
      try {
        await stage('dups', async () => {
          const r = await run(node, [heap, tools.dups], { cwd: root });
          if (r.status !== 0) {
            const oom = r.status === null || /out of memory|heap|ENOMEM|allocation failed/i.test(r.stderr + r.stdout);
            throw new WaveError(oom ? EXIT.CRASH : EXIT.DATA_REJECTED, `duplicate-data check ${oom ? 'crashed (resource limit, NOT a data verdict)' : 'found a new duplicate cluster'}: ${tail(r.stdout + r.stderr)}`);
          }
          return { line: tail(r.stdout, 1) };
        });
      } catch (e) {
        if (opts['rollback-on-dups'] && e.exit === EXIT.DATA_REJECTED) throw e;
        finalExit = e.exit; finalNote = `dups gate failed (${e.exit}); the wave stays registered (verify passed); use --rollback-on-dups to undo on a data verdict`;
      }
    } else skip('dups', { reason: 'dry-run (pass --with-dups to run the 355 s / 8 GB scan)' });

    if (finalExit === EXIT.OK && summary.rejected.length) { finalExit = EXIT.DATA_REJECTED; finalNote = `${summary.rejected.length} candidate(s) were rejected and not registered; the rest of the wave completed`; }
  } catch (e) {
    const we = e instanceof WaveError ? e : new WaveError(EXIT.CRASH, String(e?.stack ?? e).slice(0, 700));
    finalExit = we.exit; finalNote = we.message;
    if (we.exit !== EXIT.LOCK_HELD) await emergency(we.message).catch((er) => { finalExit = EXIT.CRASH; finalNote += ` | rollback failed: ${er.message}`; });
  }

  async function emergency(why) {
    if (!cutover) { // nothing live was touched in dry-run
      skip('rollback', { reason: 'dry-run: nothing live was changed' });
      return;
    }
    const mutated = state.published || state.registered || state.indexed;
    if (!mutated) { // nothing live changed yet: drop only our scratch shard build (it sits under public/ and would be deployed)
      const next = path.join(P.data, 'geo_shards.next');
      if (state.builtOut && exists(next)) await stage('rollback', async () => { fs.rmSync(next, { recursive: true, force: true }); return { removed: 'public/data/geo_shards.next', note: 'nothing live had changed', why }; }).catch(() => {});
      return;
    }
    summary.rolledBack = true;
    await stage('rollback', async () => rollbackFromJournal({ P, tools, node, heap, root, opts, state, pre, why, outDir }));
  }

  // ---------------------------------------------------------------- lineage + unlock
  const ms = Date.now() - t0;
  const outcome = finalExit === EXIT.OK ? 'OK' : (finalExit === EXIT.DATA_REJECTED && summary.added.length && summary.rejected.length && !summary.rolledBack ? 'PARTIAL' : 'FAIL');
  let codecHash = null; try { codecHash = candidate && JSON.parse(readText(path.join(cutover ? P.data : outDir, 'geo_shards', 'index.json'))).codecHash; } catch { /* no index */ }
  const record = log('lineage', outcome, ms, {
    exit: finalExit, exitClass: Object.entries(EXIT).find(([, v]) => v === finalExit)?.[0], note: finalNote,
    stages: stages.map((s) => ({ step: s.step, status: s.status, ms: s.ms, exit: s.exit })),
    input_manifest_sha256: inputHash, output_manifest_sha256: outputHash, git_sha: gitSha, node: process.version, codec_hash: codecHash,
    added: summary.added, rejected: summary.rejected.map((r) => ({ file: r.file, step: r.step })), rolledBack: summary.rolledBack,
  }, finalExit);
  lock?.release();
  if (finalExit !== EXIT.OK) console.error(`wave ${wave} ${outcome}: exit ${finalExit}${finalNote ? ' -- ' + finalNote : ''}`);
  return { exit: finalExit, outcome, record, outDir, runId };
}

// ------------------------------------------------------------------------------------------------ rollback
/** Put the pre-wave files back (atomic writes), then, if the live shards were swapped, republish the PRE-wave source set. */
async function rollbackFromJournal({ P, tools, node, heap, root, opts, state, pre, why, outDir }) {
  const restored = []; const notes = [];
  for (const f of pre.files) {
    if (f.backup) { if (!exists(f.target) || sha(fs.readFileSync(f.target)) !== f.sha256) { atomicWriteFile(f.target, fs.readFileSync(f.backup)); restored.push(path.relative(root, f.target)); } }
    else if (exists(f.target)) { fs.unlinkSync(f.target); restored.push(`${path.relative(root, f.target)} (removed: did not exist before)`); }
  }
  const nextDir = path.join(P.data, 'geo_shards.next');
  if (state.published) {
    const regBackup = pre.files.find((f) => f.target === P.registry)?.backup;
    if (!regBackup) throw new Error('shards were published but the registry backup is missing: cannot republish the pre-wave set');
    const r = await run(node, [heap, tools.builder, '--registry', regBackup, '--data-dir', P.data, '--out', nextDir, '--publish', '--wave-pid', String(process.pid), '--lock', P.lock, ...(opts.cache ? ['--cache', path.resolve(opts.cache)] : [])], { cwd: root });
    if (r.status !== 0) throw new Error(`republish of the pre-wave shards failed (exit ${r.status}); pre-wave files are restored, rebuild the shards manually: ${tail(r.stderr + r.stdout)}`);
    notes.push('pre-wave shard set republished (incremental, from the piece cache)');
  }
  fs.rmSync(nextDir, { recursive: true, force: true });
  return { why, restored, notes };
}

async function restoreRun(dir, ctx) {
  const jp = path.join(dir, 'pre', 'journal.json');
  if (!exists(jp)) { console.error(`no journal at ${jp}`); return { exit: EXIT.CRASH }; }
  const j = JSON.parse(readText(jp));
  let lock;
  try { lock = await acquireLock(ctx.P.lock, { run_id: ctx.runId, wave: `restore ${j.runId}`, mode: 'restore' }); } catch (e) { console.error(e.message); return { exit: e.exit ?? EXIT.CRASH }; }
  try {
    const d = await ctx.stage('rollback', async () => rollbackFromJournal({ ...ctx, state: j.state, pre: { files: j.files }, why: `manual --restore of run ${j.runId}`, outDir: dir }));
    return { exit: EXIT.OK, detail: d };
  } catch (e) { return { exit: e.exit ?? EXIT.CRASH }; } finally { lock.release(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runWave(process.argv.slice(2)).then((r) => process.exit(r.exit), (e) => {
    console.error(e instanceof WaveError ? `ERROR: ${e.message}` : e?.stack ?? e);
    process.exit(e instanceof WaveError ? e.exit : EXIT.CRASH);
  });
}
