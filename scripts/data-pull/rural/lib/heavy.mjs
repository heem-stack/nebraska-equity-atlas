// Machine-wide heavy-job lock (fix-reports/machine-efficiency-protocol.md rule 1), atomic file writes, and stage timing / RSS logging.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const LOCK = 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports/heavy.lock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function withHeavyLock(label, fn) {
  let waited = 0;
  for (;;) {
    try { fs.mkdirSync(LOCK); break; }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      // stale lock: older than 3 hours AND owner pid gone
      try {
        const o = fs.readFileSync(path.join(LOCK, 'owner.txt'), 'utf8'); const pid = +(o.match(/pid (\d+)/) || [])[1];
        const age = Date.now() - fs.statSync(LOCK).mtimeMs;
        let alive = true; try { process.kill(pid, 0); } catch { alive = false; }
        if (age > 3 * 3600e3 && !alive) { fs.rmSync(LOCK, { recursive: true, force: true }); console.log('removed stale heavy.lock:', o.trim()); continue; }
      } catch { /* owner file not yet written: wait */ }
      if (waited % 300 === 0) console.log(`[heavy.lock] waiting (${label})...`);
      await sleep(30000); waited += 30;
    }
  }
  fs.writeFileSync(path.join(LOCK, 'owner.txt'), `topic-rural-data | ${label} | pid ${process.pid} | ${new Date().toISOString()}\n`);
  const release = () => { try { fs.rmSync(LOCK, { recursive: true, force: true }); } catch { /* ignore */ } };
  process.on('exit', release); process.on('SIGINT', () => { release(); process.exit(130); });
  try { return await fn(); } finally { release(); }
}
export function writeAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  for (let i = 0; i < 5; i++) { try { fs.renameSync(tmp, file); return; } catch (e) { if (!['EBUSY', 'EPERM'].includes(e.code) || i === 4) { try { fs.unlinkSync(tmp); } catch { /* ignore */ } throw e; } Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000); } }
}
/** write only when the bytes changed (hash-skip); returns 'written' | 'unchanged' */
export function writeIfChanged(file, data) {
  if (fs.existsSync(file)) { const cur = fs.readFileSync(file); if (crypto.createHash('sha1').update(cur).digest('hex') === crypto.createHash('sha1').update(data).digest('hex')) return 'unchanged'; }
  writeAtomic(file, data); return 'written';
}
const marks = []; let t0 = Date.now();
export function stage(name) { const now = Date.now(); const m = process.memoryUsage(); marks.push({ stage: name, sec: +((now - t0) / 1000).toFixed(1), rss_mb: Math.round(m.rss / 1048576), heap_mb: Math.round(m.heapUsed / 1048576) }); t0 = now; }
export const stageLog = () => marks;
export const sha1 = (b) => crypto.createHash('sha1').update(b).digest('hex');
