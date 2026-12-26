// Merge `partial_<survey>_<geo>_<year>.json` row caches (written by pull_acs.mjs --only <regex>) into the complete `<survey>_<geo>_<year>.json` caches.
// Rows of the partial run's indicator ids replace the old rows of the same ids; every other row is untouched. Atomic writes; partial files are removed after a successful merge.
// Usage: node scripts/data-pull/demographics/merge_partial.mjs
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib/client.mjs';

const ROWS = path.join(ROOT, 'scripts', 'data-pull', '.cache', 'demographics', 'rows');
const atomic = (f, body) => { const t = f + '.tmp'; fs.writeFileSync(t, body); fs.renameSync(t, f); };
let merged = 0;
for (const f of fs.readdirSync(ROWS).filter((x) => /^partial_.*\.json$/.test(x) && !/\.cov\.json$/.test(x))) {
  const main = path.join(ROWS, f.replace(/^partial_/, ''));
  const part = JSON.parse(fs.readFileSync(path.join(ROWS, f), 'utf8'));
  const covPartFile = path.join(ROWS, f.replace(/\.json$/, '.cov.json'));
  const covPart = fs.existsSync(covPartFile) ? JSON.parse(fs.readFileSync(covPartFile, 'utf8')) : {};
  const base = fs.existsSync(main) ? JSON.parse(fs.readFileSync(main, 'utf8')) : [];
  const covMainFile = main.replace(/\.json$/, '.cov.json');
  const covMain = fs.existsSync(covMainFile) ? JSON.parse(fs.readFileSync(covMainFile, 'utf8')) : {};
  const ids = new Set(part.map((r) => r.indicator_id));
  for (const k of Object.keys(covPart)) ids.add(k.split('|')[0].replace(/^acs5_/, 'acs1_'));
  const keep = base.filter((r) => !ids.has(r.indicator_id));
  atomic(main, JSON.stringify([...keep, ...part]));
  atomic(covMainFile, JSON.stringify({ ...covMain, ...covPart }));
  fs.unlinkSync(path.join(ROWS, f)); if (fs.existsSync(covPartFile)) fs.unlinkSync(covPartFile);
  merged++;
}
console.log(`merged ${merged} partial row caches`);
