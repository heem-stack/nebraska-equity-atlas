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
 * Use this everywhere a component fetches a static file under /data/ instead of a bare
 * `fetch(...)`, so this fix lives in one place instead of being re-applied (or missed) at
 * each of the dozen or so call sites across the app.
 */
export function fetchData(url: string, init?: RequestInit): Promise<Response> {
  return fetch(url, { cache: 'no-store', ...init });
}
