// source-verify / lib / paths.mjs: locations shared by every module (no secrets here).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SV_DIR = path.resolve(HERE, '..');
export const ROOT = path.resolve(SV_DIR, '..', '..', '..');
export const SCRATCH_DIR = process.env.SOURCE_VERIFY_SCRATCH || 'C:/Users/meeha/gate-scratch/source-verify';
export const VERIFY_CACHE_DIR = process.env.SOURCE_VERIFY_CACHE || 'C:/Users/meeha/gate-scratch/source-cache/verify';
export const REPORT_DIR = path.join(SV_DIR, 'reports');
export const MANIFEST_DIR = process.env.SOURCE_VERIFY_MANIFEST_DIR || path.join(SV_DIR, 'manifest');   // env override: a scoped run reads / builds a manifest copy in scratch (the committed manifest folder is then untouched)
export const BASELINE_FILE = path.join(SV_DIR, 'baseline.json');
export const PUBLIC_DATA = path.join(ROOT, 'public', 'data');

/** temp file + rename in the same folder, with a short retry for Windows EBUSY/EPERM (protocol rule 5) */
export function atomicWrite(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  for (let i = 0; ; i++) {
    try { fs.writeFileSync(tmp, text); fs.renameSync(tmp, file); return; }
    catch (e) { if (i >= 5 || !['EPERM', 'EBUSY', 'EACCES', 'UNKNOWN'].includes(e.code)) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000); }
  }
}
