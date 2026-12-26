#!/usr/bin/env node
/**
 * Writes public/data/rei_trend.json: the REI BY YEAR from the ACS 5-year race series in the geography shards (vintages 2010 to the latest, end-year labelled:
 * 2010 = the 2006-2010 file). Same method, same strict rule and the same reliability standard as the headline REI (rei-method.mjs); a year is rated only when the
 * place passes the same minimums (at least 2 domains with at least 2 indicators with reliable race-specific values and a published group population of at least 100).
 *
 *   node scripts/data-quality/build-rei-trend.mjs
 *
 * What the trend measures: ONLY the ACS indicators (acs-shards: poverty, median household income, per capita income, unemployment, employment-to-population ratio,
 * homeownership, overcrowding, bachelor's and high-school attainment, uninsured 19-64 where published). The headline REI also uses single-vintage CRDC school
 * indicators and state-level series that have no history, so a trend value is not the headline number. Within one place, years are comparable only when they were
 * scored on the SAME domains: `comparable` is true for the years whose domain set equals the place's latest year.
 * 5-year vintages overlap (2023 and 2024 share four survey years): consecutive years are not independent observations.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, ROOT } from './lib.mjs';
import os from 'node:os';
import { createRequire } from 'node:module';
import { METHOD_VERSION, COMPARISON_RACES, DOMAIN_MAP, DENOMINATOR_POLICY, requireDenominatorFor, scoreGeo, r2, writeFileRetry, MIN_DENOMINATOR, MIN_GROUPS, MIN_INDICATORS, MIN_DOMAINS } from './rei-method.mjs';
import { ACS_INDICATORS, FIRST_YEAR, readAcsGeo, shardFilesFor, reiCrosswalk, isPooledArea } from './rei-acs-shards.mjs';
import { hashFiles, storedHash, cost, wantsForce } from './rei-build-util.mjs';

function loadReliability() {
  const req = createRequire(import.meta.url);
  const out = path.join(os.tmpdir(), `rei-trend-reliability-${process.pid}.cjs`);
  req('esbuild').buildSync({ entryPoints: [path.join(ROOT, 'lib', 'reliability.ts')], bundle: true, format: 'cjs', platform: 'node', outfile: out, logLevel: 'silent' });
  const mod = req(out);
  try { fs.unlinkSync(out); } catch { /* ignore */ }
  return mod;
}

async function main() {
  const t0 = Date.now();
  const REL = loadReliability();
  const reg = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'indicator_registry.json'), 'utf8')).indicators;
  const cw = reiCrosswalk(JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'geo_crosswalk.json'), 'utf8')));
  const names = new Map(cw.map((g) => [g.geography_type + '|' + g.geography_id, g.name.replace(/, NE$/, '')]));
  const meta = {};
  // same eligibility rule as build-rei-inputs.mjs: an indicator the registry does not mark comparable across race groups is held, never scored
  const ACS_USED = [], ACS_HELD = {};
  for (const id of ACS_INDICATORS) {
    const m = reg[id];
    if (!m || isPooledArea(m) || m.comparableAcrossRaces !== true || (m.direction !== 'higher_better' && m.direction !== 'lower_better') || !DOMAIN_MAP[m.domain]) { ACS_HELD[id] = 'registry: not comparable across race groups'; continue; }
    ACS_USED.push(id);
    meta[id] = { label: m.label, domain: DOMAIN_MAP[m.domain], direction: m.direction, unit: m.unit };
  }
  const fam = (id) => REL.inferSourceFamily(reg[id]?.source ?? null);
  const geoList = [['state', '31', 'Nebraska'], ...cw.map((g) => [g.geography_type, g.geography_id, names.get(g.geography_type + '|' + g.geography_id)])];
  // REI_TREND_GEOS=31,31055 rebuilds only those geographies (the tests use it to check reproducibility without reading all 1,200 shards)
  const only = process.env.REI_TREND_GEOS ? new Set(process.env.REI_TREND_GEOS.split(',')) : null;
  const outDir = process.env.REI_OUT_DIR ?? DATA_DIR;
  const inputHash = hashFiles([
    path.join(DATA_DIR, 'indicator_registry.json'), path.join(DATA_DIR, 'geo_crosswalk.json'), ...geoList.flatMap(([t, i]) => shardFilesFor(DATA_DIR, t, i)),
    ...['rei-method.mjs', 'build-rei-trend.mjs', 'rei-acs-shards.mjs', 'rei-build-util.mjs'].map((f) => path.join(ROOT, 'scripts', 'data-quality', f)), path.join(ROOT, 'lib', 'reliability.ts'), path.join(ROOT, 'lib', 'data-standard-constants.json'),
  ]);
  if (process.argv.includes('--hash-only')) { console.log(JSON.stringify({ inputHash })); return; }
  if (!only && !wantsForce() && storedHash(path.join(outDir, 'rei_trend.json')) === inputHash) { console.log(JSON.stringify({ upToDate: true, inputHash, ...cost('rei_trend (skipped, hash unchanged)', t0) })); return; }
  const diag = { conflicts: 0, missingShard: 0 };
  const years = new Set(); const geos = {}; let cellsTotal = 0, cellsUnreliable = 0;
  for (const [type, id, name] of geoList) {
    if (only && !only.has(id)) continue;
    const sh = readAcsGeo(DATA_DIR, type, id, diag); if (!sh) continue;
    const need = requireDenominatorFor(type);
    const rows = [];
    const yrs = new Set(); for (const byYear of Object.values(sh)) for (const y of Object.keys(byYear)) yrs.add(+y);
    for (const y of [...yrs].sort((a, b) => a - b)) {
      const cells = {};
      for (const ind of ACS_USED) {
        const byRace = sh[ind]?.[y]; if (!byRace?.white) continue;
        const mk = (race, c) => {
          const o = { v: c.v }; if (c.pop != null) o.n = c.pop; if (c.moe != null) o.m = c.moe; cellsTotal++;
          const res = REL.classifyReliability({ value: c.v, moe: c.moe ?? null, unit: meta[ind].unit, source_family: fam(ind), geography_level: type, race, year: `${y - 4}-${y}`, group_population: c.pop ?? null, suppressed: false });
          if (!REL.usagePolicy(res, { level: type, unit: meta[ind].unit, race }).derived) { o.u = res.status; cellsUnreliable++; }
          return o;
        };
        const cell = { year: `${y - 4}-${y}`, ref: mk('white', byRace.white), groups: {} };
        for (const r of COMPARISON_RACES) if (byRace[r]) cell.groups[r] = mk(r, byRace[r]);
        cells[ind] = cell;
      }
      const res = scoreGeo(cells, meta, { requireDenominator: need });
      years.add(y);
      if (res.rated) rows.push({ year: y, rei: r2(res.rei), n_domains: res.n_domains, domains: Object.fromEntries(res.domain_names.map((d) => [d, r2(res.domains[d].parity)])),
        // the (indicator -> comparison groups) pairs that were used, so an independent check can recompute the year from the shards without re-running the reliability standard
        used: Object.fromEntries(res.domain_names.flatMap((d) => res.domains[d].indicators.map((i) => [i.id, Object.keys(i.groups).sort()]))) });
    }
    if (!rows.length) continue;
    const latest = rows[rows.length - 1];
    const latestSet = Object.keys(latest.domains).sort().join('+');
    for (const r of rows) r.comparable = Object.keys(r.domains).sort().join('+') === latestSet;
    geos[id] = { type, name, domains_latest: Object.keys(latest.domains).sort(), series: rows };
  }
  const doc = {
    schemaVersion: 1, generatedBy: 'scripts/data-quality/build-rei-trend.mjs', methodVersion: METHOD_VERSION, inputHash,
    definition: {
      source: 'ACS 5-year race series in public/data/geo_shards (vintage end years; 2010 = 2006-2010)', indicators: ACS_USED, heldIndicators: ACS_HELD, reference: 'White alone not Hispanic (ACS iteration H)',
      rule: { denominatorPolicy: DENOMINATOR_POLICY, MIN_DENOMINATOR, MIN_GROUPS, MIN_INDICATORS, MIN_DOMAINS, groupSize: 'ACS B01001 population of the group in the same geography and year', reliability: 'lib/reliability.ts classifyReliability + usagePolicy(...).derived (ACS margin of error, 90 percent)' },
      comparable: 'true when the year was scored on the same domains as the place\'s latest rated year; compare only those years with each other',
      overlap: 'ACS 5-year vintages overlap: consecutive years share survey years',
    },
    years: [...years].sort((a, b) => a - b), geographiesWithATrend: Object.keys(geos).length, cells: { classified: cellsTotal, notDerivable: cellsUnreliable }, diagnostics: diag, geos,
  };
  fs.mkdirSync(outDir, { recursive: true });
  await writeFileRetry(fs, path.join(outDir, 'rei_trend.json'), JSON.stringify(doc) + '\n');
  const byType = {}; for (const g of Object.values(geos)) byType[g.type] = (byType[g.type] ?? 0) + 1;
  const ratedYears = {}; for (const g of Object.values(geos)) for (const r of g.series) ratedYears[r.year] = (ratedYears[r.year] ?? 0) + 1;
  console.log(JSON.stringify({ cost: cost('rei_trend', t0), geographiesWithATrend: byType, ratedGeographiesByYear: ratedYears, cells: doc.cells, state: geos['31']?.series.map((r) => [r.year, r.rei, r.n_domains, r.comparable]) }, null, 1));
}

if (process.argv[1]?.endsWith('build-rei-trend.mjs')) main();
