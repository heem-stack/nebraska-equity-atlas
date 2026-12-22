/**
 * Round 12 (F1): returning visitors must never be served an old copy of a plain /data/*.json file.
 *
 * public/_headers used to give /data/* "max-age=31536000, immutable"; a browser that stored geo_crosswalk.json under that header does not
 * ask the server again for up to a year, and header changes cannot reach entries that are already stored. The client therefore asks for
 * revalidation itself: fetchData() sends `cache: 'no-cache'` (a conditional request, so an unchanged file is a cheap 304) for every plain
 * /data URL, and leaves the content-hashed v2 shards (their name is the SHA-256 of their bytes) on the browser's default cache.
 */
import fs from 'fs';
import path from 'path';
import { fetchData } from '@/lib/fetch-data';

describe('fetchData', () => {
  const original = global.fetch;
  let spy: jest.Mock;
  beforeEach(() => {
    spy = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }));
    (global as unknown as { fetch: unknown }).fetch = spy;
  });
  afterEach(() => { (global as unknown as { fetch: unknown }).fetch = original; });

  it('revalidates a plain /data file: cache "no-cache" (a conditional request, not a full download every time)', async () => {
    await fetchData('/data/geo_crosswalk.json');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0]).toBe('/data/geo_crosswalk.json');
    expect(spy.mock.calls[0][1]).toMatchObject({ cache: 'no-cache' });
  });

  it('revalidates the place and county shards, which are plain (not content-hashed) files', async () => {
    await fetchData('/data/geo_shards/place/city_archer_cdp.json');
    await fetchData('/data/geo_shards/index.json');
    expect(spy.mock.calls.map((c) => c[1]?.cache)).toEqual(['no-cache', 'no-cache']);
  });

  it('leaves the content-hashed v2 shards on the default cache (their URL changes when their bytes change)', async () => {
    await fetchData('/data/geo_shards_v2/s/place/city_omaha.0123abcd.json');
    expect(spy.mock.calls[0][1]?.cache).toBeUndefined();
  });

  it('still revalidates the per-level v2 map, which is mutable', async () => {
    await fetchData('/data/geo_shards_v2/map.place.json');
    expect(spy.mock.calls[0][1]).toMatchObject({ cache: 'no-cache' });
  });

  it('an explicit cache choice (the self-healing reload) and other init fields are kept', async () => {
    const ac = new AbortController();
    await fetchData('/data/geo_crosswalk.json', { cache: 'reload', signal: ac.signal });
    expect(spy.mock.calls[0][1].cache).toBe('reload');
    expect(spy.mock.calls[0][1].signal).toBe(ac.signal);
  });
});

/** every client module that reads a /data file goes through fetchData: no bare fetch() of a plain data URL is left */
describe('no module fetches a plain /data file without the shared helper', () => {
  const ROOT = process.cwd();
  const ALLOWED = new Map<string, RegExp | null>([
    ['lib/fetch-data.ts', null], // the helper itself
    ['lib/data-server-edge.ts', null], // server side: reads the assets of the deployment it runs in, there is no browser cache
    ['lib/api.ts', null], // the external API, not /data
    ['components/home-stats.tsx', /cache:\s*'no-store'/], // names its own cache mode
  ]);
  function walk(dir: string, out: string[] = []): string[] {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === '.next' || e.name.startsWith('.next')) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, out);
      else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name)) out.push(p);
    }
    return out;
  }
  const files = ['lib', 'components', 'app', 'hooks'].filter((d) => fs.existsSync(path.join(ROOT, d))).flatMap((d) => walk(path.join(ROOT, d)));

  it('finds the source files', () => { expect(files.length).toBeGreaterThan(50); });

  it('has no bare fetch( call (or "=> fetch(u)" default fetcher) outside the allowed files', () => {
    const offenders: string[] = [];
    for (const f of files) {
      const rel = path.relative(ROOT, f).replace(/\\/g, '/');
      const src = fs.readFileSync(f, 'utf8');
      const hits = src.split(/\r?\n/).filter((l) => /(^|[^\w.$])fetch\(/.test(l) && !/^\s*(\/\/|\*|\/\*)/.test(l));
      if (!hits.length) continue;
      if (ALLOWED.has(rel)) {
        const need = ALLOWED.get(rel);
        if (need && !need.test(src)) offenders.push(`${rel}: bare fetch without ${need}`);
        continue;
      }
      offenders.push(`${rel}: ${hits.map((h) => h.trim().slice(0, 90)).join(' | ')}`);
    }
    expect(offenders).toEqual([]);
  });
});
