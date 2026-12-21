/**
 * Registry integrity: every file wired into /results exists, is parseable, and every
 * indicator_id it carries is displayable (has a human-readable label field, or an id readable
 * enough that results-client.tsx's cleanLabel() fallback is acceptable).
 *
 * Covers BOTH registries: the legacy ALL_DATA_FILES array in components/results-client.tsx
 * (read as source text, same technique as scripts/audits/extract-wiring.mjs) and
 * ADDITIONAL_DATA_FILES in lib/data-registry.ts.
 */
import fs from 'fs';
import path from 'path';
import { ADDITIONAL_DATA_FILES } from '@/lib/data-registry';

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'public', 'data');

function legacyUrls(): string[] {
  const src = fs.readFileSync(path.join(ROOT, 'components', 'results-client.tsx'), 'utf8');
  const start = src.indexOf('const ALL_DATA_FILES: FileEntry[] = [');
  expect(start).toBeGreaterThan(-1);
  const body: string[] = [];
  for (const line of src.slice(start).split('\n').slice(1)) {
    if (/^\];\s*$/.test(line.trim())) break;
    if (line.trim().startsWith('//')) continue;
    body.push(line);
  }
  return [...body.join('\n').matchAll(/url:\s*'([^']+)'/g)].map((m) => m[1]);
}

function readRows(url: string): any[] {
  const text = fs.readFileSync(path.join(DATA_DIR, url.replace(/^\/data\//, '')), 'utf8').replace(/^\uFEFF/, '');
  const j = JSON.parse(text);
  return Array.isArray(j) ? j : (j.rows ?? j.data ?? []);
}

// Wired indicator ids that have no label field on any row and an opaque id, found by
// scripts/data-pull/verify-coverage.mjs on 2026-12-19. They render as raw codes. Fixing them needs
// the source file regenerated (additive replacement), so they are allow-listed here, not hidden:
// shrinking this list is progress, growing it is a regression.
const KNOWN_UNLABELED_LEGACY = new Set([
  'stroke', 'homicide', 'suicide', // geo_indicators_health_r1_allrace.json
  'arrests',                        // geo_indicators_social_justice_r1_allrace.json
  '',                               // geo_indicators_health_allrace_county.json blank filler rows
  'DEM001', 'DEM002', 'DEM003', 'DEM004', 'DEM005', // canonical_extended_allrace.json (labelled in demographics_allrace_v2)
]);

describe('data registry', () => {
  const legacy = legacyUrls();
  // Shard-flagged sources are 360+ files / several GB. Parsing each took ~22 minutes in jest. They are
  // already gated at intake (lint-new-file + strict validate), byte-checked on every wave (run-wave
  // preflight, verify-shards content hashes), and their labels are re-checked below on the shard
  // dictionaries, which are what /results actually reads. So only non-shard files are fully parsed here.
  const additional = ADDITIONAL_DATA_FILES.filter((e) => !e.shard).map((e) => e.url);
  const additionalAll = ADDITIONAL_DATA_FILES.map((e) => e.url);

  test('legacy registry was parsed (guards against results-client.tsx restructure)', () => {
    expect(legacy.length).toBeGreaterThan(50);
  });

  test('no url is registered twice across both registries', () => {
    const all = [...legacy, ...additional];
    const dupes = all.filter((u, i) => all.indexOf(u) !== i);
    expect(dupes).toEqual([]);
  });

  test.each([...new Set([...legacy, ...additionalAll])])('%s exists under public/data', (url) => {
    expect(url.startsWith('/data/')).toBe(true);
    expect(fs.existsSync(path.join(DATA_DIR, url.replace(/^\/data\//, '')))).toBe(true);
  });

  test('every additional entry has a domain and well-formed provenance', () => {
    for (const e of ADDITIONAL_DATA_FILES) {
      expect(e.domain).toBeTruthy();
      if (e.provenance) {
        expect(fs.existsSync(path.join(ROOT, e.provenance.manifest))).toBe(true);
      }
    }
  });

  // jest's .each throws on an empty table; ADDITIONAL_DATA_FILES starts empty.
  const eachAdditional = additional.length ? test.each(additional) : test.skip.each(['(no additional files registered yet)']);
  eachAdditional('additional file %s: every indicator_id has a label and rows are well-formed', (url) => {
    const rows = readRows(url);
    expect(rows.length).toBeGreaterThan(0);
    const labelOf = new Map<string, string | undefined>();
    for (const r of rows) {
      const id = r.indicator_id ?? r.indicator;
      expect(id).toBeTruthy();
      const label = r.indicator || r.indicator_label || r.indicator_name || r.label || undefined;
      if (!labelOf.get(id) && label) labelOf.set(id, label);
      else if (!labelOf.has(id)) labelOf.set(id, undefined);
    }
    const unlabeled = [...labelOf].filter(([, l]) => !l).map(([id]) => id);
    expect(unlabeled).toEqual([]);
  });

  test('shard-flagged sources end like complete JSON (no truncated writes)', () => {
    const bad: string[] = [];
    for (const e of ADDITIONAL_DATA_FILES.filter((x) => x.shard)) {
      const file = path.join(DATA_DIR, e.url.replace(/^\/data\//, ''));
      const fd = fs.openSync(file, 'r');
      const size = fs.fstatSync(fd).size;
      const n = Math.min(64, size);
      const buf = Buffer.alloc(n);
      fs.readSync(fd, buf, 0, n, size - n);
      fs.closeSync(fd);
      const last = buf.toString('utf8').trimEnd().slice(-1);
      if (size === 0 || (last !== '}' && last !== ']')) bad.push(e.url);
    }
    expect(bad).toEqual([]);
  });

  test('every indicator in every shard dictionary has a label', () => {
    const root = path.join(DATA_DIR, 'geo_shards');
    const missing: string[] = [];
    for (const level of ['state', 'county', 'place', 'zcta', 'tract']) {
      const dir = path.join(root, level);
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir)) {
        const sh = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
        for (const t of sh.ind) if (!t[1]) missing.push(`${level}/${f}:${t[0]}`);
      }
    }
    expect(missing.slice(0, 20)).toEqual([]);
  });

  test('legacy files: no NEW indicator_id lacks a label (allow-list may only shrink)', () => {
    const missing: string[] = [];
    for (const url of new Set(legacy)) {
      const file = path.join(DATA_DIR, url.replace(/^\/data\//, ''));
      if (!fs.existsSync(file)) continue;
      // The 3 ~18 MB demographics files and the per-year ZCTA files are scanned by
      // verify-coverage.mjs; skip the heaviest here to keep jest fast.
      if (fs.statSync(file).size > 6_000_000) continue;
      const labelOf = new Map<string, boolean>();
      for (const r of readRows(url)) {
        const id = String(r.indicator_id ?? r.indicator ?? '');
        const has = !!(r.indicator || r.indicator_label || r.indicator_name || r.label);
        labelOf.set(id, (labelOf.get(id) ?? false) || has);
      }
      for (const [id, has] of labelOf) {
        const opaque = !/[_.]/.test(id);
        if (!has && opaque && !KNOWN_UNLABELED_LEGACY.has(id)) missing.push(`${url}:${id}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
