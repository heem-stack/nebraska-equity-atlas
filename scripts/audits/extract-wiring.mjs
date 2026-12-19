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
  return results;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(extractWiring(), null, 2));
}
