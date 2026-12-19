// @ts-check
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { initOpenNextCloudflareForDev } from '@opennextjs/cloudflare';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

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
      "img-src 'self' data: blob:",
      "connect-src 'self' https://pub-0127d4ad48f24685b22ebb63aa869484.r2.dev https://static.cloudflareinsights.com blob:",
      "worker-src 'self' blob:",
      "frame-ancestors 'none'",
    ].join('; '),
  },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  reactStrictMode: true,
  compress: true,
  transpilePackages: ['maplibre-gl'],
  async headers() {
    return [{ source: '/(.*)', headers: SECURITY_HEADERS }];
  },
  webpack: (config) => {
    config.resolve.fallback = { ...config.resolve.fallback, fs: false };
    config.module.rules.push({ test: /\.geojson$/, type: 'json' });
    return config;
  },
};

export default nextConfig;

initOpenNextCloudflareForDev();
