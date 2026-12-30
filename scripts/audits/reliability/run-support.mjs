/**
 * run-support.mjs -- machine-efficiency support for the reliability audits (protocol: fix-reports/machine-efficiency-protocol.md).
 *   acquireHeavyLock(label)   machine-wide heavy.lock (atomic mkdir), released on exit / signal; stale lock (owner older than 3 h and pid gone) is removed and reported
 *   md5(buf)                  content hash for the per-shard / per-file cache
 *   cacheGet / cacheSet       per-shard result cache under C:/Users/meeha/gate-scratch/reliability-cache (atomic write: temp file + rename)
 *   perfLine(...)             time, rows/s and peak RSS of a stage
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const LOCK = process.env.HEAVY_LOCK_DIR ?? 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports/heavy.lock';
const CACHE = process.env.RELIABILITY_CACHE ?? 'C:/Users/meeha/gate-scratch/reliability-cache';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

export const md5 = (buf) => crypto.createHash('md5').update(buf).digest('hex');

export async function acquireHeavyLock(label) {
  const owner = `topic-reliability | ${label} | pid ${process.pid} | ${new Date().toISOString()}`;
  for (let waited = 0; ; waited++) {
    try { fs.mkdirSync(LOCK); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try { // stale lock: owner older than 3 hours AND its pid is gone
        const o = fs.readFileSync(path.join(LOCK, 'owner.txt'), 'utf8'); const pid = Number((o.match(/pid (\d+)/) ?? [])[1]); const t = Date.parse((o.match(/(\d{4}-\d\d-\d\dT[\d:.]+Z)/) ?? [])[1]);
        let alive = true; try { process.kill(pid, 0); } catch { alive = false; }
        if (!alive && Date.now() - t > 3 * 3600 * 1000) { console.error(`removing stale heavy.lock (${o.trim()})`); fs.rmSync(LOCK, { recursive: true, force: true }); continue; }
        if (waited % 4 === 0) console.error(`waiting for heavy.lock held by: ${o.trim()}`);
      } catch { /* owner.txt not written yet */ }
      await sleep(30000);
    }
  }
  fs.writeFileSync(path.join(LOCK, 'owner.txt'), owner + '\n');
  const release = () => { try { fs.rmSync(LOCK, { recursive: true, force: true }); } catch { /* ignore */ } };
  process.on('exit', release); process.on('SIGINT', () => { release(); process.exit(130); }); process.on('SIGTERM', () => { release(); process.exit(143); });
  return release;
}

export function cacheGet(sub, name, key) {
  try { const j = JSON.parse(fs.readFileSync(path.join(CACHE, sub, name), 'utf8')); return j.key === key ? j.result : null; } catch { return null; }
}
export function cacheSet(sub, name, key, result) {
  const dir = path.join(CACHE, sub); fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `${name}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify({ key, result }));
  for (let i = 0; i < 5; i++) { try { fs.renameSync(tmp, path.join(dir, name)); return; } catch (e) { if (!/EBUSY|EPERM/.test(e.code)) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000); } }
}
/** salt that invalidates the cache when the classifier, the registry or the audit logic changes */
export function cacheSalt(root, extraFiles) {
  const h = crypto.createHash('md5');
  for (const f of [path.join(root, 'lib', 'reliability.ts'), path.join(root, 'lib', 'data-standard-constants.json'), ...extraFiles]) h.update(fs.readFileSync(f));
  return h.digest('hex').slice(0, 12);
}
export const perfLine = (label, seconds, rows, rssMB) => `${label}: ${seconds.toFixed(1)} s, ${rows ? Math.round(rows / Math.max(seconds, 0.001)).toLocaleString('en-US') + ' rows/s, ' : ''}peak RSS ${rssMB} MB`;
export const peakRssMB = () => Math.round(process.resourceUsage().maxRSS / 1024);
export const cpuCount = () => os.cpus().length;

/**
 * precision_basis per indicator id, as the registry will carry it. Priority (same as the registry builder: a registry-overrides.json precisionBasis decision wins, then a manifest value):
 *   scripts/data-quality/registry-overrides.json precisionBasis.ids  >  topic sessions' scripts/data-pull/manifests/*_indicator_metadata.json  >  public/data/indicator_registry.json  >  scripts/audits/reliability/precision-basis.generated.json
 * The generated file is the topic-reliability evidence-backed override (precision-basis-evidence.json says why each value is there).
 */
export function loadBasisMap(root) {
  const map = new Map();
  const put = (id, b) => { if (id && b && !map.has(id)) map.set(id, b); };
  // Wave 1D: a hand decision in registry-overrides.json precisionBasis.ids wins over everything below, exactly as build-registry.mjs applies it
  // (e.g. the ACS controlled totals: the Census publishes M = -555555555, so no margin exists and the basis is source_publishes_none, not a stale manifest 'moe').
  try { for (const [id, b] of Object.entries(JSON.parse(fs.readFileSync(path.join(root, 'scripts', 'data-quality', 'registry-overrides.json'), 'utf8').replace(/^\uFEFF/, '')).precisionBasis?.ids ?? {})) put(id, b); } catch { /* no overrides file */ }
  const manDir = path.join(root, 'scripts', 'data-pull', 'manifests');
  try { for (const f of fs.readdirSync(manDir).filter(x => x.endsWith('_indicator_metadata.json'))) { try { for (const [id, m] of Object.entries(JSON.parse(fs.readFileSync(path.join(manDir, f), 'utf8')))) if (m && typeof m === 'object') put(id, m.precision_basis); } catch { /* unreadable manifest */ } } } catch { /* no manifests */ }
  try { for (const [id, e] of Object.entries(JSON.parse(fs.readFileSync(path.join(root, 'public', 'data', 'indicator_registry.json'), 'utf8')).indicators)) put(id, e.precision_basis); } catch { /* no registry */ }
  try { for (const [id, b] of Object.entries(JSON.parse(fs.readFileSync(path.join(root, 'scripts', 'audits', 'reliability', 'precision-basis.generated.json'), 'utf8')))) put(id, b); } catch { /* no override yet */ }
  return map;
}
