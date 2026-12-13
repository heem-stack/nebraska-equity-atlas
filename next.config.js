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
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  {
    key: 'Content-Security-Policy',
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-eval' 'unsafe-inline' blob:",
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self' data:",
      "img-src 'self' data: blob:",
      "connect-src 'self' https://pub-0127d4ad48f24685b22ebb63aa869484.r2.dev blob:",
      "worker-src 'self' blob:",
      "frame-ancestors 'none'",
    ].join('; '),
  },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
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

(async () => { await setupDevPlatform(); })();
module.exports = nextConfig;
