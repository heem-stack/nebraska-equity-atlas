/**
 * Guards public/_headers against the stale-data bug (D-06): after a deploy Chrome kept showing old
 * /data/*.json because the rule said `max-age=0, ... stale-while-revalidate=86400`, and browsers
 * honour stale-while-revalidate (they serve the cached copy and refresh it in the background).
 * Non-content-hashed data files must be revalidated (ETag -> cheap 304), never served stale.
 */
import fs from 'fs';
import path from 'path';

type Rule = { pattern: string; headers: string[] };

function parseHeaders(): Rule[] {
  const text = fs.readFileSync(path.join(process.cwd(), 'public', '_headers'), 'utf8');
  const rules: Rule[] = [];
  let cur: Rule | null = null;
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    if (!/^\s/.test(raw)) {
      cur = { pattern: raw.trim(), headers: [] };
      rules.push(cur);
    } else if (cur) {
      cur.headers.push(raw.trim());
    }
  }
  return rules;
}

const cacheControl = (r: Rule | undefined) =>
  (r?.headers.filter((h) => /^cache-control:/i.test(h)).map((h) => h.replace(/^cache-control:\s*/i, '')) ?? []).join(' | ');

describe('public/_headers cache policy', () => {
  const rules = parseHeaders();
  const byPattern = (p: string) => rules.find((r) => r.pattern === p);

  it('serves non-hashed /data/* with revalidation and no stale-while-revalidate or immutable', () => {
    const cc = cacheControl(byPattern('/data/*'));
    expect(cc).toMatch(/max-age=0/);
    expect(cc).toMatch(/must-revalidate/);
    expect(cc).not.toMatch(/stale-while-revalidate/);
    expect(cc).not.toMatch(/immutable/);
    expect(cc).not.toMatch(/max-age=[1-9]/);
  });

  it('only content-hashed shards under /data/geo_shards_v2/s/* may be immutable, and they come after /data/*', () => {
    const idx = (p: string) => rules.findIndex((r) => r.pattern === p);
    const v2 = byPattern('/data/geo_shards_v2/s/*');
    if (v2) {
      expect(idx('/data/geo_shards_v2/s/*')).toBeGreaterThan(idx('/data/*'));
      expect(v2.headers).toContain('! Cache-Control');
      expect(cacheControl(v2)).toMatch(/immutable/);
    }
    for (const r of rules) {
      if (/^\/data\//.test(r.pattern) && r.pattern !== '/data/geo_shards_v2/s/*') {
        expect(cacheControl(r)).not.toMatch(/immutable/);
      }
    }
  });

  it('keeps immutable only on hashed bundles and static asset types', () => {
    const allowed = new Set(['/_next/static/*', '/*.js', '/*.mjs', '/*.css', '/*.woff2', '/*.woff', '/data/geo_shards_v2/s/*']);
    for (const r of rules) {
      if (/immutable/.test(cacheControl(r))) expect(allowed.has(r.pattern)).toBe(true);
    }
  });

  it('does not let crawler-facing files go stale in browsers', () => {
    for (const p of ['/llms.txt']) {
      expect(cacheControl(byPattern(p))).not.toMatch(/stale-while-revalidate/);
    }
  });
});
