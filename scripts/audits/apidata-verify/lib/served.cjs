'use strict';
/** Read SERVED values (what the site ships) from public/data/geo_shards, and seeded sampling helpers. */
const fs = require('fs');
const path = require('path');
const { ROOT } = require('./http.cjs');

const SHARDS = path.join(ROOT, 'public', 'data', 'geo_shards');
const cache = new Map();

// stat-datawriter splits big shards into a core + parts (geo_shards/<level>-parts.json, state-parts.json). The ONE sanctioned reader is
// readGeoShardRows (scripts/data-pull/wiring/lib/state-parts.mjs); it reads core + parts and calls our decodeShard once per file.
// Node >= 22.12 can require() an ES module that has no top-level await.
// Loaded lazily so the pure helpers below (sampling) stay importable from jest, which cannot load ESM.
let _readGeoShardRows = null;
function readGeoShardRows(...a) {
  if (!_readGeoShardRows) _readGeoShardRows = require(path.join(ROOT, 'scripts', 'data-pull', 'wiring', 'lib', 'state-parts.mjs')).readGeoShardRows;
  return _readGeoShardRows(...a);
}

function shardPath(level, id) { return path.join(SHARDS, level, `${id}.json`); }
function hasShard(level, id) { return fs.existsSync(shardPath(level, id)); }

/** Decode ONE shard file (core or part) to row objects. Lookup tables are per file (parts are pruned and re-indexed), so resolve everything here. */
function decodeShard(s) {
  const out = [];
  for (const r of s.rows) {
    const ind = s.ind[r[0]];
    const sup = r[4]; // row = [indIdx, raceIdx, year, value, s, measIdx, extra]; s: 0 ok, 1 suppressed, 2+k reason why[k]
    out.push({
      indicator_id: ind[0], label: ind[1], domain: ind[2], unit: ind[3], source: s.src[ind[4]] ?? null,
      race: s.race[r[1]][0], year: r[2], value: r[3], meas: s.meas[r[5]] || '',
      suppressed: sup > 0, why: sup > 1 ? s.why[sup - 2] : null, extra: r[6] || null,
    });
  }
  return out;
}

/** Returns { rows: [{indicator_id,label,domain,unit,source,race,year,value,suppressed,why,meas,extra}] } for one geography (core + parts), or null when absent. */
function loadServed(level, id) {
  const k = `${level}/${id}`;
  if (cache.has(k)) return cache.get(k);
  if (!fs.existsSync(shardPath(level, id))) { cache.set(k, null); return null; }
  const res = { rows: readGeoShardRows(SHARDS, level, id, decodeShard) };
  cache.set(k, res);
  if (cache.size > 24) cache.delete(cache.keys().next().value); // bounded cache (efficiency rule 2): tract/place shards are large; modules re-read by geography
  return res;
}
function clearCache() { cache.clear(); }

/** All served rows for an indicator id (exact) in a geography. */
function rowsFor(level, id, indicatorId) {
  const s = loadServed(level, id);
  return s ? s.rows.filter((r) => r.indicator_id === indicatorId) : [];
}
function indicatorIds(level, id, re) {
  const s = loadServed(level, id);
  if (!s) return [];
  return [...new Set(s.rows.map((r) => r.indicator_id))].filter((x) => re.test(x));
}

// Seeded PRNG (mulberry32) for reproducible stratified samples.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function sample(arr, n, seed) {
  const r = rng(seed); const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, n);
}

const SEED = 20261223;

/** The 93 Nebraska county FIPS and a stratified sample: always the 6 largest + seeded random others. */
const NE_COUNTIES = Array.from({ length: 93 }, (_, i) => `31${String(i * 2 + 1).padStart(3, '0')}`);
const BIG6 = ['31055', '31109', '31153', '31019', '31079', '31093']; // Douglas, Lancaster, Sarpy, Buffalo, Hall, Dodge
function countySample(n = 14, seed = SEED) {
  const rest = NE_COUNTIES.filter((c) => !BIG6.includes(c));
  return [...BIG6, ...sample(rest, Math.max(0, n - BIG6.length), seed)];
}

module.exports = { loadServed, decodeShard, rowsFor, indicatorIds, hasShard, clearCache, rng, sample, countySample, NE_COUNTIES, BIG6, SEED, SHARDS };
