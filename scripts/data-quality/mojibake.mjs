#!/usr/bin/env node
/**
 * mojibake.mjs -- finds garbled text (UTF-8 bytes decoded as cp1252/latin1, replacement characters, stray control characters) in every
 * USER-FACING string: registry labels/definitions/notes, indicator_labels.json, downloads_meta.json, the shard index and page copy in
 * app/ components/ lib/ (ts/tsx/md). Gate class MOJIBAKE (error) in validate.mjs; jest runs `--check`.
 *
 *   node scripts/data-quality/mojibake.mjs --check
 *
 * Typical sequences: en dash U+2013 as "â€“", right quote as "â€™", "Ã©" for é, "Â " (nbsp), U+FFFD. A correct string never contains them.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA_DIR } from './lib.mjs';

// built from escapes so THIS file is clean: U+00E2 U+20AC (a-circumflex + euro), U+00C3 + continuation, U+00C2 + nbsp/symbol, U+FFFD, C0 controls (not \t\n\r)
export const MOJIBAKE_RE = new RegExp('\\u00e2\\u20ac|\\u00e2\\u0080|\\u00c3[\\u0080-\\u00bf]|\\u00c2[\\u00a0-\\u00bf]|\\ufffd|[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f]');

export function findInString(s) {
  const m = MOJIBAKE_RE.exec(s);
  return m ? { at: m.index, ctx: s.slice(Math.max(0, m.index - 12), m.index + 14) } : null;
}
/** walk any JSON value; returns [{path, ctx}] */
export function scanStrings(v, p = '$', out = [], limit = 50) {
  if (out.length >= limit) return out;
  if (typeof v === 'string') { const f = findInString(v); if (f) out.push({ path: p, ctx: JSON.stringify(f.ctx) }); }
  else if (Array.isArray(v)) v.forEach((x, i) => scanStrings(x, `${p}[${i}]`, out, limit));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) scanStrings(x, `${p}.${k}`, out, limit);
  return out;
}
function readJsonSafe(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } }

/** all findings across user-facing sources: [{source, path, ctx}] */
export function scanUserFacing() {
  const res = [];
  for (const f of ['indicator_registry.json', 'indicator_labels.json', 'downloads_meta.json', 'data_manifest.json']) {
    const p = path.join(DATA_DIR, f); if (!fs.existsSync(p)) continue;
    const j = readJsonSafe(p); if (!j) { res.push({ source: f, path: '$', ctx: 'unparseable' }); continue; }
    for (const x of scanStrings(j)) res.push({ source: f, ...x });
  }
  const shardIdx = path.join(DATA_DIR, 'geo_shards', 'index.json');
  if (fs.existsSync(shardIdx)) { const j = readJsonSafe(shardIdx); if (j) for (const x of scanStrings(j)) res.push({ source: 'geo_shards/index.json', ...x }); }
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === '.next' || e.name.startsWith('.')) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(tsx?|md)$/.test(e.name) && !/data-standard\.md$|mojibake/.test(e.name)) {
        const t = fs.readFileSync(p, 'utf8'); const f = findInString(t);
        if (f) res.push({ source: path.relative(ROOT, p), path: `offset ${f.at}`, ctx: JSON.stringify(f.ctx) });
      }
    }
  };
  for (const d of ['app', 'components', 'lib']) if (fs.existsSync(path.join(ROOT, d))) walk(path.join(ROOT, d));
  return res;
}

if (process.argv[1] && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1').replace(/\//g, path.sep) || process.argv.includes('--check')) {
  if (process.argv.includes('--check')) {
    const r = scanUserFacing();
    if (r.length) { console.error(r.slice(0, 40).map((x) => `${x.source} ${x.path} ${x.ctx}`).join('\n')); console.error(`${r.length} garbled string(s)`); process.exit(1); }
    console.log('mojibake: none in registry, labels, downloads_meta, shard index, app/components/lib');
  }
}
