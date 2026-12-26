/**
 * Shared helpers for the REI generators (machine-efficiency protocol, rule 4 and 6): a content hash of everything a generator reads, so an unchanged run
 * is skipped, and a one-line cost report (wall time, peak RSS) printed by every generator.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';

/** SHA-256 over the names and bytes of the files that exist, in sorted order (a missing file contributes only its name, so adding or removing a file changes the hash). */
export function hashFiles(files) {
  const h = crypto.createHash('sha256');
  for (const f of [...new Set(files)].sort()) {
    h.update(f.replace(/\\/g, '/').split('/').slice(-3).join('/') + '\n');
    if (fs.existsSync(f)) h.update(fs.readFileSync(f));
  }
  return h.digest('hex');
}

/** the stored hash of an existing output document (null when the file is missing or unreadable) */
export function storedHash(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8'))?.inputHash ?? null; } catch { return null; }
}

/** cost line: wall seconds and peak resident set size in MB (process.resourceUsage().maxRSS is in KB) */
export function cost(label, t0) {
  const ru = process.resourceUsage();
  return { stage: label, seconds: +((Date.now() - t0) / 1000).toFixed(1), peakRssMB: Math.round(ru.maxRSS / 1024), cpuSeconds: +((ru.userCPUTime + ru.systemCPUTime) / 1e6).toFixed(1) };
}

export const wantsForce = () => process.argv.includes('--force') || process.env.REI_FORCE === '1';
