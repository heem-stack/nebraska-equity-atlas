#!/usr/bin/env node
/**
 * build-home-stats.mjs -- refreshes the four site-wide totals in public/data/home_stats.json (home tiles, methodology and SEO copy
 * read them via lib/seo-site.ts / components/home-stats.tsx) from the data itself, so they can never go stale:
 *
 *   totalIndicators = distinct registry ids that are not superseded and not hidden  (same rule as lib/data-guards.ts indicatorCount)
 *   totalDomains    = the 14 canonical domains of public/data/domains_meta.json
 *   totalGeoUnits   = geographies with a shard (public/data/geo_shards/index.json)
 *   totalDataRows   = rows the Downloads catalog serves (public/data/downloads_meta.json totalRows)
 *   domains         = [{ domain, url_slug, display_label, indicator_count }] one per canonical domain (domains_meta.json order), indicator_count =
 *                     registry ids of that domain that are not superseded and not hidden; sum(indicator_count) === totalIndicators
 *
 * The curated headline indicators in the file are left untouched. Reads only small metadata files (never raw sources or shards), so it
 * is safe in the Cloudflare Pages build; runs in `npm run build` after pages-prebuild. Idempotent: it rewrites the file only when a
 * total changes. Exit 1 if an input is missing (a stale tile is worse than a failed build).
 *
 *   node scripts/data-pull/wiring/build-home-stats.mjs [--check|--print]   (--check: print the diff and exit 1 if the file is stale; writes nothing;
 *   --print: print the computed totals as JSON). The counting rule MUST equal lib/data-guards.ts indicatorCount + registryDomain:
 *   __tests__/home-stats-rule.test.ts runs both on the real registry and asserts equality.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DATA = path.join(ROOT, 'public', 'data');
const rd = (f) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8').replace(/^\uFEFF/, ''));
const writeRetry = (file, text) => { // temp file + rename, retrying while Windows has the target locked (a truncating write fails with UNKNOWN there)
  const tmp = `${file}.${process.pid}.tmp`;
  for (let i = 0; ; i++) {
    try { fs.writeFileSync(tmp, text); fs.renameSync(tmp, file); return; }
    catch (e) { if (i >= 30 || !['EPERM', 'EBUSY', 'EACCES', 'UNKNOWN'].includes(e.code)) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500); }
  }
};
const check = process.argv.includes('--check');
const print = process.argv.includes('--print'); // print the computed totals as JSON and exit (used by the jest consistency test)

let registry, domains, shardIndex, catalog, hs;
try {
  registry = rd('indicator_registry.json').indicators;
  domains = rd('domains_meta.json');
  shardIndex = rd(path.join('geo_shards', 'index.json'));
  catalog = rd('downloads_meta.json');
  hs = rd('home_stats.json');
} catch (e) { console.error(`build-home-stats: cannot read an input (${e.message})`); process.exit(1); }

const totals = {
  totalIndicators: Object.values(registry).filter((m) => m && !m.supersededBy && !m.hidden).length,
  totalDomains: domains.length,
  totalGeoUnits: Object.values(shardIndex.levels).reduce((n, l) => n + Object.keys(l).length, 0),
  totalDataRows: catalog.totalRows,
};
const ALIAS = { workforce: 'workforce_development', justice: 'criminal_justice', demographic: 'demographics', population: 'demographics', civic_engagement: 'civic', housing_infrastructure: 'housing' };
const canon = (x) => { const t = String(x ?? '').trim().toLowerCase(); return ALIAS[t] ?? t; };
const perDomain = {};
for (const m of Object.values(registry)) { if (m && !m.supersededBy && !m.hidden) { const d = canon(m.domain); perDomain[d] = (perDomain[d] ?? 0) + 1; } }
totals.domains = domains.map((d) => ({ domain: d.domain, url_slug: d.url_slug, display_label: d.display_label, indicator_count: perDomain[d.domain] ?? 0 }));
const stray = Object.keys(perDomain).filter((d) => !domains.some((x) => x.domain === d));
if (stray.length) { console.error(`build-home-stats: registry domains missing from domains_meta.json: ${stray.join(', ')}`); process.exit(1); }
if (print) { console.log(JSON.stringify(totals)); process.exit(0); }
const changed = Object.entries(totals).filter(([k, v]) => JSON.stringify(hs[k]) !== JSON.stringify(v));
if (!changed.length) { console.log(`build-home-stats: up to date (${Object.entries(totals).filter(([k]) => k !== 'domains').map(([, v]) => v).join(' / ')})`); process.exit(0); }
console.log('build-home-stats: ' + changed.map(([k, v]) => `${k} ${k === 'domains' ? 'refreshed' : `${hs[k]} -> ${v}`}`).join(', '));
if (check) process.exit(1);
Object.assign(hs, totals);
writeRetry(path.join(DATA, 'home_stats.json'), JSON.stringify(hs, null, 2) + '\n');
console.log('build-home-stats: wrote public/data/home_stats.json');
