/**
 * Shared client-side fetch for this app's static /data/*.json and *.geojson files.
 *
 * Root cause this fixes: every page independently wrote its own `fetch('/data/...')` call
 * with no cache option, so the browser's HTTP cache (and any CDN edge cache in front of
 * Cloudflare Pages' static asset serving) could keep returning a response cached from before
 * a data fix shipped -- the exact bug home-stats.tsx/race-bar-chart.tsx hit with a stale
 * "Race/Ethnicity Groups: 7" count, fixed there with `cache: 'no-store'`. That fix was never
 * generalized, so the same staleness risk remained live on every other page's own fetch call
 * (confirmed live: Downloads showed 361,350 total rows / 14 domains well after the catalog
 * was fixed to 361,449 rows / 17 domains -- a stale cached downloads_meta.json response,
 * not a real data or code difference between pages). This is why coverage could look
 * non-uniform page to page: each page's cache happened to go stale (or not) independently,
 * not because the underlying data genuinely differs.
 *
 * Round 12 (live re-test 7, F1): public/_headers used to serve /data/* with "max-age=31536000, immutable". A browser that stored
 * geo_crosswalk.json under that header (1,232 entries, no places) never asks the server again, and changing the header cannot reach an
 * entry that is already stored: the /analyze place search answered "No place matches" to every query in such a browser. So the client asks
 * for revalidation itself. `cache: 'no-cache'` sends a conditional request (If-None-Match) even when the stored copy is still "fresh" or
 * "immutable"; Cloudflare Pages answers an unchanged file with a 304 and no body, a changed file with the new bytes. (The earlier
 * `no-store` also bypassed the stale entry, but downloaded every file in full on every use.)
 *
 * The content-hashed v2 shards (/data/geo_shards_v2/s/<level>/<id>.<hash8>.json: the name is the SHA-256 of the bytes) never change at
 * their URL, so they keep the browser's default cache.
 *
 * Use this everywhere a component fetches a static file under /data/ instead of a bare
 * `fetch(...)`, so this fix lives in one place instead of being re-applied (or missed) at
 * each call site across the app. __tests__/fetch-data-fresh.test.ts fails when a bare fetch of a /data file appears again.
 */
const HASHED_V2_SHARD = /\/data\/geo_shards_v2\/s\//;

export function fetchData(url: string, init?: RequestInit): Promise<Response> {
  if (HASHED_V2_SHARD.test(url)) return fetch(url, init);
  return fetch(url, { cache: 'no-cache', ...init });
}
