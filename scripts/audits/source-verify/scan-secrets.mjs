#!/usr/bin/env node
/**
 * source-verify / scan-secrets.mjs - prove that no credential reached a file this stage wrote.
 *   node scripts/audits/source-verify/scan-secrets.mjs <dir-or-file> [...]
 * Checks every file for (1) the VALUE of every key held in .env.local / the environment (names only are ever printed) and (2) credential-shaped
 * query parameters (key=, api_key=, registrationkey=, UserID=, token=) followed by a value. Prints counts and file paths, never a matched value.
 * Exit code 1 when anything is found.
 */
import fs from 'node:fs';
import path from 'node:path';
import { KEY_ENV_NAMES, loadSecret } from './lib/redact.mjs';

const roots = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!roots.length) { console.error('usage: scan-secrets.mjs <dir-or-file> ...'); process.exit(2); }
const secrets = KEY_ENV_NAMES.map((n) => [n, loadSecret(n)]).filter(([, v]) => v && v.length >= 6);
const shape = /[?&](?:api_?key|key|registrationkey|userid|user_id|token|apikey)=(?!<KEY>|%3CKEY|\s|&|"|'|$)[A-Za-z0-9_\-%.]{6,}/gi;
let files = 0, bytes = 0; const hits = [];
const MAX = 200 * 2 ** 20;
function scanFile(f) {
  let st; try { st = fs.statSync(f); } catch { return; }
  if (st.size > MAX) { hits.push({ file: f, what: 'skipped: larger than 200 MB' }); return; }
  files++; bytes += st.size;
  const text = fs.readFileSync(f, 'latin1');
  for (const [name, v] of secrets) if (text.includes(v)) hits.push({ file: f, what: `value of ${name}` });
  const m = text.match(shape);
  if (m) hits.push({ file: f, what: `${m.length} credential-shaped query parameter(s)` });
}
function walk(p) {
  let st; try { st = fs.statSync(p); } catch { return; }
  if (st.isDirectory()) { for (const e of fs.readdirSync(p)) { if (e === 'node_modules' || e === '.git') continue; walk(path.join(p, e)); } } else scanFile(p);
}
for (const r of roots) walk(r);
console.log(`scanned ${files} files, ${(bytes / 2 ** 20).toFixed(0)} MB; variable names checked: ${secrets.map(([n]) => n).join(', ') || '(none held)'}`);
if (hits.length) { for (const h of hits.slice(0, 50)) console.log('HIT', h.file, '-', h.what); console.log(`${hits.length} hit(s)`); process.exit(1); }
console.log('secrets scan: CLEAN');
