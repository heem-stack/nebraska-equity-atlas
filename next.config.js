// @ts-check
const { setupDevPlatform } = process.env.NODE_ENV === 'development'
  ? require('@cloudflare/next-on-pages/next-dev')
  : { setupDevPlatform: async () => {} };

const fs = require('fs');
const path = require('path');

// Copy MapLibre worker to public/ so it can be served at /maplibre-gl-csp-worker.js
// MapLibre v2/v3 ships maplibre-gl-csp-worker.js; v4+ ships maplibre-gl-worker.mjs.
// Try both so this config works across MapLibre versions.
const workerSrc = [
  path.join(__dirname, 'node_modules/maplibre-gl/dist/maplibre-gl-csp-worker.js'),
  path.join(__dirname, 'node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs'),
].find(p => fs.existsSync(p));
const workerDst = path.join(__dirname, 'public/maplibre-gl-csp-worker.js');
if (workerSrc) {
  fs.copyFileSync(workerSrc, workerDst);
}

const SECURITY_HEADERS = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  // No includeSubDomains/preload: those are zone-wide, sticky commitments for the owner to make.
  { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  {
    key: 'Content-Security-Policy',
    value: [
      // 2026-12-18: static.cloudflareinsights.com is Cloudflare's own Web Analytics beacon --
      // it's injected into the HTML at Cloudflare's edge (Automatic Setup, zone-level), not by
      // anything in this app's own source (confirmed: no reference to it anywhere in the repo).
      // It was blocked by this CSP on every page load because this policy didn't allow it, even
      // though Cloudflare, not this app, puts the script tag there. Allowed in both script-src
      // (to load beacon.min.js) and connect-src (the beacon itself reports analytics back to the
      // same host via fetch/sendBeacon, which would otherwise trip connect-src next).
      "default-src 'self'",
      "script-src 'self' 'unsafe-eval' 'unsafe-inline' blob: https://static.cloudflareinsights.com",
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self' data:",
      // 2026-12-18 (satellite-view feature, found live via Chrome console): MapLibre GL fetches
      // raster tiles with fetch(), governed by connect-src, not img-src's <img>/background-image
      // rules -- the satellite toggle flipped its UI state but every tile request was silently
      // CSP-blocked, so no imagery ever rendered. Allowing both directives since the exact fetch
      // mechanism MapLibre uses can vary by code path/version.
      "img-src 'self' data: blob: https://server.arcgisonline.com",
      "connect-src 'self' https://pub-0127d4ad48f24685b22ebb63aa869484.r2.dev https://static.cloudflareinsights.com https://server.arcgisonline.com blob:",
      "worker-src 'self' blob:",
      "frame-ancestors 'none'",
    ].join('; '),
  },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Per-session build folder: unset = Next's default '.next' (byte-identical to before, so Cloudflare Pages / next-on-pages
  // are unaffected). Dev servers that run side by side must not share one folder: NEXT_DIST_DIR=.next-<port> next dev -p <port>.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // `next dev` writes `<distDir>/types/**/*.ts` into the tsconfig it uses; an isolated dev server (scripts/dev-iso.mjs) points at its own
  // generated tsconfig.iso-<port>.json so the shared tsconfig.json is never rewritten. Unset = tsconfig.json, as before.
  ...(process.env.NEXT_TSCONFIG ? { typescript: { tsconfigPath: process.env.NEXT_TSCONFIG } } : {}),
  reactStrictMode: true,
  compress: true,
  transpilePackages: ['maplibre-gl'],
  async headers() {
    return [{ source: '/(.*)', headers: SECURITY_HEADERS }];
  },
  // Real 301s (an in-page redirect() returns HTTP 200 plus a meta refresh, which search engines
  // treat as a duplicate page). Next's own trailing-slash 308s already ship through the same
  // routes mechanism on next-on-pages, so these are served the same way.
  async redirects() {
    return [
      { source: '/index', destination: '/', statusCode: 301 },
      { source: '/analyze/urban', destination: '/analyze/housing', statusCode: 301 },
      { source: '/analyze/justice-public-safety', destination: '/analyze/justice', statusCode: 301 },
    ];
  },
  webpack: (config) => {
    config.resolve.fallback = { ...config.resolve.fallback, fs: false };
    config.module.rules.push({ test: /\.geojson$/, type: 'json' });
    return config;
  },
};

(async () => { await setupDevPlatform(); })();
module.exports = nextConfig;
