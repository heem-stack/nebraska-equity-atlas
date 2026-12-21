// Post-build SEO + Cloudflare output gate. Run after `next build` (CF_PAGES=1 npm run build):
//
//   node scripts/seo/check-sitemap-static.mjs                  # check the built output in .next
//   node scripts/seo/check-sitemap-static.mjs --base https://neequityatlas.com   # also fetch every URL
//
// Checks, and exits 1 on any error:
//  1. the built sitemap parses, has unique absolute https URLs on the canonical host, no query strings;
//  2. every sitemap URL resolves to something the build produced: a prerendered static HTML file,
//     or a dynamic route whose page.tsx declares `export const runtime = 'edge'` (Cloudflare Pages);
//  3. every /nebraska/* geography page is statically prerendered (fallback:false, no ISR);
//  4. every static page is indexable and self-canonical: one <title>, one <h1>, canonical equals the
//     sitemap URL, no noindex;
//  5. edge function bundles contain no Node-only modules that Workers cannot run (fs, child_process,
//     net, tls, http servers). This is the local stand-in for `@cloudflare/next-on-pages`, which does
//     not run on Windows;
//  6. redirecting URLs (next.config.js redirects), /index, /llms.txt, /indexnow-key.txt and parameter
//     URLs are never listed, and /nebraska is;
//  7. with --base, every URL answers HTTP 200.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const NEXT = path.join(ROOT, '.next');
const HOST = 'https://neequityatlas.com';
const args = process.argv.slice(2);
const baseIdx = args.indexOf('--base');
const BASE = baseIdx >= 0 ? args[baseIdx + 1] : null;

const errors = [];
const warnings = [];
const err = (m) => errors.push(m);
const warn = (m) => warnings.push(m);

function read(p) {
  return fs.readFileSync(p, 'utf8');
}

const sitemapPath = path.join(NEXT, 'server', 'app', 'sitemap.xml.body');
if (!fs.existsSync(sitemapPath)) {
  console.error(`FAIL: ${sitemapPath} not found. Run the production build first.`);
  process.exit(1);
}

const urls = [...read(sitemapPath).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
if (urls.length === 0) err('sitemap has no <loc> entries');
if (new Set(urls).size !== urls.length) err('sitemap contains duplicate URLs');

const prerender = JSON.parse(read(path.join(NEXT, 'prerender-manifest.json')));
const prerenderedRoutes = new Set(Object.keys(prerender.routes));
const dynamicRoutes = prerender.dynamicRoutes || {};
for (const [route, cfg] of Object.entries(dynamicRoutes)) {
  if (route.startsWith('/nebraska/') && cfg.fallback !== false) {
    err(`${route}: prerender fallback is ${JSON.stringify(cfg.fallback)}, expected false (fully static)`);
  }
}
for (const [route, cfg] of Object.entries(prerender.routes)) {
  if (route.startsWith('/nebraska') && cfg.initialRevalidateSeconds !== false) {
    err(`${route}: has ISR revalidation (${cfg.initialRevalidateSeconds}); next-on-pages does not support it`);
  }
}

// URLs that must never be listed: redirecting URLs, bare files, parameter URLs, duplicates of the home page.
const FORBIDDEN_PATHS = new Set(['/index', '/indexnow-key.txt', '/llms.txt', '/robots.txt', '/sitemap.xml']);
const routesManifest = JSON.parse(read(path.join(NEXT, 'routes-manifest.json')));
const redirectRules = (routesManifest.redirects || [])
  .filter((r) => !r.has && !r.missing)
  .map((r) => ({ source: r.source, destination: r.destination, regex: new RegExp(r.regex) }));

for (const url of urls) {
  const p = url.startsWith(HOST) ? url.slice(HOST.length).replace(/\/$/, '') : url;
  if (FORBIDDEN_PATHS.has(p)) err(`${url}: must not be in the sitemap`);
  const hit = redirectRules.find((r) => r.regex.test(p === '' ? '/' : p));
  if (hit) err(`${url}: is a redirect (${hit.source} -> ${hit.destination}); list the destination instead`);
}
for (const required of ['/nebraska']) {
  if (!urls.includes(`${HOST}${required}`)) err(`sitemap is missing ${required}`);
}

const stats = { static: 0, dynamicEdge: 0, geoStatic: 0 };

for (const url of urls) {
  if (!url.startsWith(HOST)) {
    err(`${url}: not on ${HOST}`);
    continue;
  }
  if (/[?#]/.test(url) || (url.endsWith('/') && url !== `${HOST}/`)) {
    err(`${url}: sitemap URLs must be clean (no query, fragment or trailing slash)`);
  }
  const route = url.slice(HOST.length).replace(/\/$/, '');
  const htmlFile = path.join(NEXT, 'server', 'app', route === '' ? 'index.html' : `${route.slice(1)}.html`);
  const isStatic = fs.existsSync(htmlFile) && (route === '' ? prerenderedRoutes.has('/') : prerenderedRoutes.has(route));

  if (route.startsWith('/nebraska') && !isStatic) {
    err(`${url}: geography page is not statically prerendered`);
    continue;
  }

  if (isStatic) {
    stats.static++;
    if (route.startsWith('/nebraska/')) stats.geoStatic++;
    const html = read(htmlFile);
    const canonical = /<link rel="canonical" href="([^"]*)"/.exec(html)?.[1];
    const expected = route === '' ? HOST : url;
    if (!canonical) err(`${url}: missing canonical`);
    else if (canonical.replace(/\/$/, '') !== expected) err(`${url}: canonical is ${canonical}, expected ${expected}`);
    if (/<meta name="robots" content="[^"]*noindex/i.test(html)) err(`${url}: has noindex but is in the sitemap`);
    const titles = html.match(/<title>[^<]+<\/title>/g) || [];
    if (titles.length !== 1) err(`${url}: expected exactly one <title>, found ${titles.length}`);
    const h1s = html.match(/<h1[\s>]/g) || [];
    if (h1s.length !== 1) err(`${url}: expected exactly one <h1>, found ${h1s.length}`);
  } else {
    const pageFile = path.join(ROOT, 'app', route === '' ? '' : route.slice(1), 'page.tsx');
    if (!fs.existsSync(pageFile)) {
      err(`${url}: no prerendered HTML and no app${route}/page.tsx; the URL would 404`);
      continue;
    }
    const src = read(pageFile);
    if (/export const runtime\s*=\s*['"]edge['"]/.test(src)) stats.dynamicEdge++;
    else err(`${url}: dynamic route without \`export const runtime = 'edge'\` (Cloudflare Pages requires it)`);
  }
}

// Edge bundles must not pull Node-only modules that the Workers runtime cannot provide.
const mwPath = path.join(NEXT, 'server', 'middleware-manifest.json');
let edgeFiles = 0;
if (fs.existsSync(mwPath)) {
  const mw = JSON.parse(read(mwPath));
  const entries = { ...(mw.functions || {}), ...(mw.middleware || {}) };
  const NODE_ONLY = /require\((["'])(?:node:)?(?:fs|child_process|net|tls|dgram|cluster|worker_threads|http2)\1\)|from\s*(["'])node:(?:fs|child_process|net|tls)\2/;
  const seen = new Set();
  for (const [name, entry] of Object.entries(entries)) {
    for (const f of entry.files || []) {
      if (seen.has(f)) continue;
      seen.add(f);
      const full = path.join(NEXT, f);
      if (!fs.existsSync(full)) continue;
      edgeFiles++;
      if (NODE_ONLY.test(read(full))) err(`edge bundle ${f} (entry ${name}) references a Node-only module (fs/child_process/net/tls)`);
    }
  }
} else {
  warn('middleware-manifest.json not found; skipped the edge-bundle scan');
}

if (BASE) {
  const target = BASE.replace(/\/$/, '');
  const queue = urls.slice();
  let bad = 0;
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      while (queue.length) {
        const u = queue.shift();
        const r = await fetch(u.replace(HOST, target), { redirect: 'manual' }).catch((e) => ({ status: `ERR ${e.message}` }));
        if (r.status !== 200) {
          bad++;
          err(`${u}: HTTP ${r.status} from ${target}`);
        }
      }
    }),
  );
  console.log(`fetched ${urls.length} URLs from ${target}: ${urls.length - bad} OK`);
}

console.log(
  `sitemap: ${urls.length} URLs | static pages: ${stats.static} (geography: ${stats.geoStatic}) | dynamic edge routes: ${stats.dynamicEdge} | edge bundles scanned: ${edgeFiles}`,
);
for (const w of warnings) console.log(`WARN: ${w}`);
if (errors.length) {
  console.error(`\n${errors.length} error(s):`);
  for (const e of errors.slice(0, 50)) console.error(` - ${e}`);
  if (errors.length > 50) console.error(` ... and ${errors.length - 50} more`);
  process.exit(1);
}
console.log('OK: every sitemap URL is built, indexable and Cloudflare-compatible.');
