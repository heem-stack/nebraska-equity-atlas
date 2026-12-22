#!/usr/bin/env node
/**
 * Extracts the live ALL_DATA_FILES wiring (url, domain, excludeIndicatorIds)
 * from components/results-client.tsx by brace-depth scanning the array
 * literal's source text -- it's a literal array of object literals with no
 * entry containing its own nested `{}` (domainFn bodies are all single-
 * expression arrows), so this is a safe, dependency-free way to read the
 * wiring without compiling the whole TSX file.
 *
 * Used by duplicate-scan-live.mjs. Not meant to be run standalone, but does
 * print its result as JSON if invoked directly.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const SRC = path.join(REPO_ROOT, 'components', 'results-client.tsx');

export function extractWiring() {
  const text = fs.readFileSync(SRC, 'utf8');
  const startMarker = 'const ALL_DATA_FILES: FileEntry[] = [';
  const start = text.indexOf(startMarker);
  if (start === -1) throw new Error('ALL_DATA_FILES array not found -- results-client.tsx structure changed');
  let i = start + startMarker.length;
  let depth = 1; // we're already past the opening '['
  const entries = [];
  let entryStart = i;
  // Strip comment-only lines first so brace counting never sees commented braces.
  const lines = text.slice(i).split('\n');
  let bracketDepthOutsideArray = 1; // tracking the outer [ ... ]
  let buf = '';
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('//')) continue;
    buf += line + '\n';
    if (/^\];\s*$/.test(trimmed)) break;
  }
  // Now buf holds the array body plus trailing "];" with comments removed.
  // Split into top-level object entries by brace depth.
  let depth2 = 0;
  let cur = '';
  const objs = [];
  for (let idx = 0; idx < buf.length; idx++) {
    const ch = buf[idx];
    if (ch === '{') {
      depth2++;
      cur += ch;
    } else if (ch === '}') {
      depth2--;
      cur += ch;
      if (depth2 === 0 && cur.trim()) {
        objs.push(cur.trim());
        cur = '';
      }
    } else if (depth2 > 0) {
      cur += ch;
    }
    // chars outside any {} (commas, whitespace, the final "];") are ignored
  }

  const results = [];
  for (const obj of objs) {
    const urlMatch = obj.match(/url:\s*'([^']+)'/);
    if (!urlMatch) continue;
    const url = urlMatch[1];
    const domainMatch = obj.match(/domain:\s*'([^']+)'/);
    const excludeMatch = obj.match(/excludeIndicatorIds:\s*new Set\(\[([^\]]*)\]\)/);
    let excludeIndicatorIds = [];
    if (excludeMatch) {
      excludeIndicatorIds = excludeMatch[1]
        .split(',')
        .map((s) => s.trim().replace(/^'(.*)'$/, '$1'))
        .filter(Boolean);
    }
    const hasDomainFn = /domainFn:/.test(obj);
    const hasExcludeRow = /excludeRow:/.test(obj);
    results.push({
      url,
      domain: domainMatch ? domainMatch[1] : null,
      excludeIndicatorIds,
      hasDomainFn,
      hasExcludeRow,
    });
  }
  // lib/data-registry.ts's ADDITIONAL_DATA_FILES (same object-literal shape; spread into
  // ALL_DATA_FILES by results-client.tsx) -- read here so duplicate/contamination audits cover it.
  const regPath = path.join(REPO_ROOT, 'lib', 'data-registry.ts');
  if (fs.existsSync(regPath)) {
    const rtext = fs.readFileSync(regPath, 'utf8');
    const rs = rtext.indexOf('export const ADDITIONAL_DATA_FILES');
    if (rs !== -1) {
      const bodyStart = rtext.indexOf('= [', rs) + 3;
      let rbuf = '';
      for (const line of rtext.slice(bodyStart).split('\n')) {
        const t = line.trim();
        if (/^\];\s*$/.test(t)) break;
        if (t.startsWith('//')) continue;
        rbuf += line + '\n';
      }
      let d = 0, c = '';
      for (const ch of rbuf) {
        if (ch === '{') { d++; c += ch; }
        else if (ch === '}') {
          d--; c += ch;
          if (d === 0 && c.trim()) {
            const u = c.match(/url:\s*'([^']+)'/);
            if (u) {
              const dm = c.match(/domain:\s*'([^']+)'/);
              const em = c.match(/excludeIndicatorIds:\s*new Set\(\[([^\]]*)\]\)/);
              results.push({
                url: u[1],
                domain: dm ? dm[1] : null,
                excludeIndicatorIds: em ? em[1].split(',').map((s) => s.trim().replace(/^'(.*)'$/, '$1')).filter(Boolean) : [],
                hasDomainFn: /domainFn:/.test(c),
                hasExcludeRow: /excludeRow:/.test(c),
              });
            }
            c = '';
          }
        } else if (d > 0) c += ch;
      }
    }
  }
  // Release 2 (fold): legacy files that keep COPIES of rows now served from the shards (other readers still use them) are excluded by id for /results,
  // exactly as results-client.tsx does at load time from lib/fold-copies.generated.ts. Same list, so every audit judges what the page serves.
  try {
    const gen = fs.readFileSync(path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), 'lib', 'fold-copies.generated.ts'), 'utf8');
    const m = /FOLDED_COPY_IDS[^=]*=\s*(\{[\s\S]*?\n\})/.exec(gen);
    const copies = m ? JSON.parse(m[1]) : {};
    for (const r of results) if (copies[r.url]) r.excludeIndicatorIds = [...new Set([...r.excludeIndicatorIds, ...copies[r.url]])];
  } catch { /* no fold yet */ }
  return results;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(extractWiring(), null, 2));
}
