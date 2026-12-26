// Build staged ACS education files from the (already filled) shared cache. No network (cacheOnly). Idempotent.
// usage: node build.mjs [acs5|backfill|acs1|sd|all]
// Rows are streamed to ndjson buckets under the scratch folder, then split (<= 20 MB, by indicator) into
// public/data/geo_indicators_education_census_acs*_*.json and public/data/education_entities/census_acs5_district_*.json (temp file then rename).
import fs from 'node:fs';
import path from 'node:path';
import { CATALOG, CATALOG_1YR, CATALOG_SD } from './catalog.mjs';
import * as L from './lib.mjs';
import { STATS, ROOT } from '../census_client.mjs';
import { META } from '../../../_shared-hde/meta.mjs';

L.OPTS.cacheOnly = process.env.CACHE_ONLY === '1'; // default: cache first, fetch only the few layout-label files the pull did not need (logged in STATS.requests)
const SCRATCH = 'C:/Users/meeha/gate-scratch/stat-verify/topic-education/census/build_tmp';
fs.mkdirSync(SCRATCH, { recursive: true });
const DATA = path.join(ROOT, 'public', 'data');
const ENT = path.join(DATA, 'education_entities');
const what = process.argv[2] ?? 'all';
const SD_YEARS_NOTE = 'anchor vintages 2010, 2014, 2019, 2024';

const POOLS = (() => { const j = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_rural_classification.json'), 'utf8').replace(/^\uFEFF/, '')); return Object.entries(j.pools).filter(([k, v]) => v.level === 'county' && k !== 'nebraska').map(([k, v]) => ({ key: k, label: v.label, members: v.members })); })();
function poolVars(recsMap, members) {
  const tot = {};
  for (const gid of members) { const rec = recsMap.get(gid); if (!rec) continue;
    for (const [n, v] of Object.entries(rec.vars)) { const t = (tot[n] ??= { E: 0, M2: 0, z: 0, nul: false }); if (v.E === null || v.E === undefined) { t.nul = true; continue; } t.E += v.E; if (v.E === 0) t.z = Math.max(t.z, v.M ?? 0); else t.M2 += (v.M ?? 0) ** 2; } }
  const out = {}; for (const [n, t] of Object.entries(tot)) out[n] = t.nul ? { E: null, M: null } : { E: t.E, M: Math.sqrt(t.M2 + t.z ** 2) };
  return out;
}
const bridge = L.placeBridge();
const ALIAS = { '3124055': '3124005' };
const shortPlace = (n) => n.replace(/, Nebraska$/, '').replace(/ (city|village|town|CDP|borough|municipality)$/i, '');

const buckets = new Map(); // name -> fd
const bucketPath = (b) => path.join(SCRATCH, b + '.ndjson');
function emitRow(bucket, row) {
  let fd = buckets.get(bucket); if (fd === undefined) { fd = fs.openSync(bucketPath(bucket), 'w'); buckets.set(bucket, fd); }
  fs.writeSync(fd, JSON.stringify(row) + '\n');
}
const stats = {}; // id|geo|race -> {rows, sup, reasons:{}, years:Set, planned:Set}
const absent = {}; // id|geo -> {no_estimate, zero_den, layout}
const dropped = { place: {}, zcta: 0, tract: 0 };
const layoutFail = {}; const notPulled = new Set(); const unwritten = {}; // `${survey}|${spec}|${variant}|${year}` -> bad
const timings = {};
const note = (id, geo, race, row) => {
  const k = `${id}|${geo}|${race}`; const s = (stats[k] ??= { rows: 0, sup: 0, reasons: {}, years: new Set(), moe: 0, den: 0, bands: {} });
  s.rows++; s.years.add(row.year); if (row.suppressed) { s.sup++; s.reasons[row.suppression_reason] = (s.reasons[row.suppression_reason] ?? 0) + 1; }
  if (row.moe != null) s.moe++; if (row.denominator != null) s.den++; if (row.reliability_band) s.bands[row.reliability_band] = (s.bands[row.reliability_band] ?? 0) + 1;
};
const noteAbsent = (id, geo, kind) => { const k = `${id}|${geo}`; (absent[k] ??= { no_estimate: 0, zero_den: 0 })[kind]++; };
const planned = {}; // id|geo -> Set(years)

function mergeVarsSum(list, nums) {
  const tot = {};
  for (const n of nums) {
    let e = 0, m2 = 0, ok = true;
    for (const rec of list) { const v = rec?.vars?.[n]; if (!v || v.E === null || v.E === undefined) { ok = false; break; } e += v.E; m2 += (v.M ?? 0) ** 2; }
    tot[n] = ok ? { E: e, M: Math.sqrt(m2) } : { E: null, M: null };
  }
  return tot;
}

function geoInfo(geo, gid, name, year) {
  if (geo === 'state') return { id: '31', name: 'Nebraska', level: 'state' };
  if (geo === 'county') return { id: gid, name, level: 'county' };
  if (geo === 'place') {
    let fips = ALIAS[gid] && year <= 2013 ? ALIAS[gid] : gid;
    const b = bridge.get(fips);
    if (!b) { const d = (dropped.place[gid] ??= { place_fips: gid, name, years: new Set(), rows: 0 }); d.years.add(year); d.rows++; return null; }
    return { id: b.city_id, name: b.name, level: 'place', place_fips: fips, vintage_place_code: fips !== gid ? gid : undefined };
  }
  if (geo === 'zcta') { if (!L.zctaCrosswalk().has(gid)) { dropped.zcta++; return null; } return { id: gid, name: `ZCTA5 ${gid}`, level: 'zcta' }; }
  if (geo === 'tract') { if (!L.tractCrosswalk().has(gid)) { dropped.tract++; return null; } return { id: gid, name, level: 'tract', tract_boundaries: year <= 2009 ? '2000' : year <= 2019 ? '2010' : '2020' }; }
  return { id: gid, name: name.replace(/, Nebraska$/, ''), level: 'school_district' };
}

const ORDER = ['indicator_id', 'indicator', 'domain', 'geography_id', 'place_fips', 'geography_level', 'geography_name', 'county_fips', 'city', 'zip', 'locale', 'race_group', 'raceth_label', 'year', 'period', 'value', 'unit', 'moe', 'cv', 'reliability_band', 'numerator', 'denominator', 'suppressed', 'suppression_reason', 'source', 'vintage', 'quality_flag', 'tract_boundaries', 'vintage_place_code', 'pooled', 'pool_key', 'n_members'];
const ordered = (r) => { const o = {}; for (const k of ORDER) if (r[k] !== undefined && r[k] !== null) o[k] = r[k]; if (r.value === null) o.value = null; if (r.moe === null && r.suppressed) { /* keep absent */ } return o; };

function makeRow(spec, ind, survey, v, geo, gi, year, race, res, cls) {
  const isRate = ind.type === 'rate';
  const existing = !!spec.existingIds;
  const unit = isRate ? (existing ? 'percent' : 'percent_0_100') : ind.type === 'median' ? (existing ? 'dollars' : 'usd') : 'count';
  const label = existing ? (META[ind.id]?.name ?? ind.label) : ind.label;
  const sup = !!cls.reason;
  const per = survey === 'acs1' ? String(year) : `${year - 4}-${year}`;
  const tbl = race.group === 'all' ? v.table : v.table;
  const row = {
    indicator_id: ind.id, indicator: label, domain: 'education', geography_id: gi.id, place_fips: gi.place_fips, geography_level: gi.level, geography_name: gi.name,
    county_fips: undefined, race_group: race.group, raceth_label: race.label, year, period: per,
    value: sup ? null : (ind.type === 'count' ? Math.round(res.value) : L.r2(res.value)), unit,
    moe: res.moe == null ? undefined : (ind.type === 'count' ? Math.round(res.moe) : L.r2(res.moe)), cv: L.r3(cls.cv) ?? undefined, reliability_band: cls.band ?? undefined,
    numerator: isRate ? Math.round(res.num) : undefined, denominator: isRate ? Math.round(res.den) : undefined,
    suppressed: sup, suppression_reason: sup ? cls.reason : undefined,
    source: `Census ACS ${survey === 'acs1' ? '1-year' : '5-year'} ${tbl}${spec.race ? 'A-I' : ''}`,
    vintage: `ACS${survey === 'acs1' ? '1' : '5'} ${per}`,
    quality_flag: `acs_sample_estimate_moe90${sup ? ';suppressed_' + cls.reason : ''}`,
    tract_boundaries: gi.tract_boundaries, vintage_place_code: gi.vintage_place_code,
  };
  if (gi.sd) Object.assign(row, gi.sd);
  return row;
}

async function runSpec(spec, survey, geos, bucketOf, sdMeta) {
  for (const v of spec.variants) for (const geo of geos) {
    for (const year of L.yearsFor(survey, geo, v.years, !!spec.existingIds)) {
      const t0 = Date.now();
      for (const ind of spec.indicators) if (ind.v[v.k] && !(ind.fine === false && !['state', 'county'].includes(geo))) (planned[`${ind.id}|${geoLevelName(geo)}`] ??= new Set()).add(year);
      let chk; try { chk = await L.checkAssert(survey, year, v.table + (spec.race ? 'A' : ''), v.assert); } catch (e) { if (!/cache miss/.test(e.message)) throw e; notPulled.add(`${survey}|${spec.key}|${geo}|${year}`); continue; }
      if (!chk.ok) { layoutFail[`${survey}|${spec.key}|${v.k}|${year}`] = chk.bad; continue; }
      const recs = {}; let ok = true; let miss = false;
      try { for (const Lt of L.letters(spec)) { const r = await L.fetchGroup(survey, year, geo, v.table + (Lt ?? '')); if (!r) { ok = false; break; } recs[Lt ?? 'base'] = r; } } catch (e) { if (!/cache miss/.test(e.message)) throw e; miss = true; }
      if (miss) { notPulled.add(`${survey}|${spec.key}|${geo}|${year}`); continue; }
      if (!ok) { for (const ind of spec.indicators) if (ind.v[v.k]) noteAbsent(ind.id, geoLevelName(geo), 'no_estimate'); continue; }
      const baseRecs = spec.race && !v.noBase ? await L.fetchGroup(survey, year, geo, v.table) : null;
      let baseCompat = {}, baseMapOk = false;
      if (baseRecs) for (const ind of spec.indicators) { const es = L.toEvalInd(ind, v.k); if (!es || es.type === 'median') continue; const nums = es.type === 'count' ? es.vars : [...es.num, ...es.den.plus, ...es.den.minus]; baseCompat[ind.id] = await L.labelsEqual(survey, year, v.table + 'A', v.table, nums); }
      if (spec.baseAssert && baseRecs) baseMapOk = (await L.checkAssert(survey, year, v.table, spec.baseAssert)).ok;
      const keyRecs = spec.race ? recs.A : recs.base;
      for (const [gid, rec0] of keyRecs) {
        const gi0 = geoInfo(geo, gid, rec0.name, year); if (!gi0) continue;
        const gi = sdMeta ? { ...gi0, sd: sdMeta(gid) } : gi0;
        const emit = (ind, race, res) => {
          const lvl = geoLevelName(geo);
          if (ind.fine === false && !['state', 'county'].includes(geo)) return;
          if (!res) return noteAbsent(ind.id, lvl, 'no_estimate');
          if (res.zeroDen) return noteAbsent(ind.id, lvl, 'zero_den');
          const cls = L.classify(ind, res);
          if (cls.reason && race.group !== 'all' && !['state', 'county'].includes(geo) && process.env.FINE_SUP !== 'keep') { const k = `${ind.id}|${lvl}|${race.group}`; const s = (unwritten[k] ??= { n: 0, reasons: {}, years: new Set() }); s.n++; s.reasons[cls.reason] = (s.reasons[cls.reason] ?? 0) + 1; s.years.add(year); return; }
          const row = makeRow(spec, ind, survey, v, geo, gi, year, race, res, cls);
          const o = ordered(row);
          emitRow(bucketOf(spec, geo, year, ind), o); note(ind.id, lvl, race.group, o);
        };
        if (spec.race) {
          for (const Lt of L.OUT_LETTERS) { const rec = recs[Lt].get(gid); if (!rec) continue; for (const ind of spec.indicators) { const es = L.toEvalInd(ind, v.k); if (es) emit(ind, { group: L.LETTERS[Lt].group, label: L.LETTERS[Lt].label }, L.evalIndicator(es, rec.vars)); } }
          const sumRecs = L.SUM_LETTERS.map((Lt) => recs[Lt].get(gid));
          for (const ind of spec.indicators) {
            const es = L.toEvalInd(ind, v.k); if (!es) continue;
            const nums = es.type === 'count' ? es.vars : [...es.num, ...es.den.plus, ...es.den.minus];
            let res = sumRecs.every(Boolean) ? L.evalIndicator(es, mergeVarsSum(sumRecs, [...new Set(nums)])) : null;
            if (!res && baseCompat[ind.id] && baseRecs?.get(gid)) res = L.evalIndicator(es, baseRecs.get(gid).vars);
            if (!res && baseMapOk && ind.base && baseRecs?.get(gid)) res = L.evalIndicator({ ...es, num: ind.base.num, den: ind.base.den }, baseRecs.get(gid).vars);
            emit(ind, { group: 'all', label: 'All' }, res);
          }
        } else {
          for (const ind of spec.indicators) { const es = L.toEvalInd(ind, v.k); if (es) emit(ind, { group: 'all', label: 'All' }, L.evalIndicator(es, rec0.vars)); }
        }
      }
      if (geo === 'county' && spec.race && !spec.existingIds && !sdMeta && survey === 'acs5') {
        for (const pool of POOLS) {
          const pv = {}; for (const Lt of L.letters(spec)) pv[Lt] = poolVars(recs[Lt], pool.members);
          const gi = { id: 'rural_pool:' + pool.key, name: pool.label, level: 'region', extra: { pooled: true, pool_key: pool.key, n_members: pool.members.length } };
          for (const ind of spec.indicators) {
            const es = L.toEvalInd(ind, v.k); if (!es) continue;
            const indP = { ...ind, id: ind.id + '_rural_pool', label: ind.label + ' (pooled area)' };
            const nums = es.type === 'count' ? es.vars : [...es.num, ...es.den.plus, ...es.den.minus];
            const one = (race, res) => {
              if (!res || res.zeroDen) return noteAbsent(indP.id, 'region', res ? 'zero_den' : 'no_estimate');
              const cls = L.classify(indP, res); const row = makeRow(spec, indP, survey, v, geo, gi, year, race, res, cls); Object.assign(row, gi.extra);
              const o = ordered(row); emitRow('acs5_pooled_rural_2010_2024', o); note(indP.id, 'region', race.group, o);
            };
            (planned[`${indP.id}|region`] ??= new Set()).add(year);
            for (const Lt of L.OUT_LETTERS) one({ group: L.LETTERS[Lt].group, label: L.LETTERS[Lt].label }, L.evalIndicator(es, pv[Lt]));
            one({ group: 'all', label: 'All' }, L.evalIndicator(es, mergeVarsSum(L.SUM_LETTERS.map((Lt) => ({ vars: pv[Lt] })), [...new Set(nums)])));
          }
        }
      }
      (timings[`${survey}|${spec.key}|${geo}`] ??= []).push(Date.now() - t0);
    }
  }
}
const GEOS_ENV = process.env.BUILD_GEOS ? process.env.BUILD_GEOS.split(',') : null;
const geoLevelName = (g) => (g.startsWith('sd_') ? 'school_district' : g);

// ── bucket routing ──
const rangeOf = (lo, hi) => `${lo}_${hi}`;
const bucketAcs5 = (spec, geo, year, ind) => spec.existingIds ? `backfill_${geo === 'state' || geo === 'county' ? 'statecounty' : geo}_2010_2011` : `acs5_${geo === 'state' || geo === 'county' ? 'statecounty_2010_2024' : geo === 'zcta' ? 'zcta_2015_2024' : geo + '_2010_2024'}`;
const bucketAcs1 = (spec, geo) => `acs1_${geo === 'place' ? 'place' : 'statecounty'}_2010_2025`;
const bucketSd = () => 'sd_district_2010_2024';

// ── school-district metadata (county, city, zip, locale) from the CCD entity files (read-only) ──
function sdMetaLoader() {
  const dir = path.join(ENT, 'ccd_directory_district_2010_2024.json');
  const m = new Map();
  if (fs.existsSync(dir)) {
    const rows = JSON.parse(fs.readFileSync(dir, 'utf8').replace(/^\uFEFF/, ''));
    for (const r of rows) { const cur = m.get(r.geography_id); if (!cur || r.year > cur.year) m.set(r.geography_id, { year: r.year, county_fips: r.county_fips, city: r.city, zip: r.zip, locale: r.locale, name: r.geography_name }); }
  }
  return (gid) => { const x = m.get(gid); return x ? { county_fips: x.county_fips, city: x.city, zip: x.zip, locale: x.locale } : {}; };
}

const t0 = Date.now(); const cpu0 = process.cpuUsage();
const mark = (n) => { timings['_stage_' + n] = { wall_s: +((Date.now() - t0) / 1000).toFixed(1), cpu_s: +(((process.cpuUsage(cpu0).user + process.cpuUsage(cpu0).system) / 1e6)).toFixed(1), rss_mb: Math.round(process.memoryUsage().rss / 1048576) }; };
if (what === 'all' || what === 'acs5') {
  for (const spec of CATALOG.filter((c) => !c.existingIds)) await runSpec(spec, 'acs5', (GEOS_ENV ?? ['state', 'county', 'place', 'zcta', 'tract']), bucketAcs5);
  mark('acs5');
}
if (what === 'all' || what === 'backfill') {
  for (const spec of CATALOG.filter((c) => c.existingIds)) await runSpec(spec, 'acs5', ['state', 'county', 'place', 'tract'], bucketAcs5);
  mark('backfill');
}
if (what === 'all' || what === 'acs1') {
  for (const spec of CATALOG_1YR) await runSpec(spec, 'acs1', ['state', 'county', 'place'], bucketAcs1);
  mark('acs1');
}
if (what === 'all' || what === 'sd') {
  for (const spec of CATALOG_SD) await runSpec(spec, 'acs5', ['sd_unified'], bucketSd, sdMetaLoader());
  mark('sd');
}
for (const fd of buckets.values()) fs.closeSync(fd);

// ── finalize: split each bucket by indicator into <= 20 MB files ──
const LIMIT = 20 * 1048576;
const outputs = [];
function finalize(bucket) {
  const lines = fs.readFileSync(bucketPath(bucket), 'utf8').split('\n').filter(Boolean);
  const isEntity = bucket.startsWith('sd_');
  const byInd = new Map();
  for (const ln of lines) { const id = ln.slice(ln.indexOf(':"') + 2, ln.indexOf('","')); const g = byInd.get(id) ?? { rows: [], b: 0 }; g.rows.push(ln); g.b += ln.length + 2; byInd.set(id, g); }
  const total = [...byInd.values()].reduce((a, g) => a + g.b, 0);
  const parts = []; let part = [], pb = 0;
  const sorted = [...byInd].sort((a, b) => a[0].localeCompare(b[0]));
  if (total <= LIMIT) parts.push(sorted.flatMap(([, g]) => g.rows));
  else {
    for (const [, g] of sorted) { if (pb + g.b > LIMIT && part.length) { parts.push(part); part = []; pb = 0; } if (g.b > LIMIT) { // one indicator larger than a file: split by rows
        for (let i = 0, cur = [], cb = 0; i <= g.rows.length; i++) { if (i === g.rows.length) { if (cur.length) parts.push(cur); break; } cur.push(g.rows[i]); cb += g.rows[i].length + 2; if (cb > LIMIT * 0.98) { parts.push(cur); cur = []; cb = 0; } } continue; }
      part.push(...g.rows); pb += g.b; }
    if (part.length) parts.push(part);
  }
  parts.forEach((rows, i) => {
    const suffix = parts.length > 1 ? `_p${i + 1}` : '';
    const file = isEntity ? path.join(ENT, `census_acs5_district_2010_2024${suffix}.json`) : path.join(DATA, `geo_indicators_education_census_${bucket}${suffix}.json`);
    const body = '[\n' + rows.join(',\n') + '\n]\n';
    const tmp = file + '.tmp-' + process.pid; fs.writeFileSync(tmp, body); fs.renameSync(tmp, file);
    const ids = new Set(rows.map((ln) => ln.slice(ln.indexOf(':"') + 2, ln.indexOf('","'))));
    outputs.push({ file: path.basename(file), dir: isEntity ? 'public/data/education_entities' : 'public/data', rows: rows.length, bytes: Buffer.byteLength(body), indicator_ids: [...ids].sort() });
  });
}
for (const b of buckets.keys()) finalize(b);
mark('finalize');

const ser = (o) => JSON.parse(JSON.stringify(o, (k, v) => (v instanceof Set ? [...v].sort() : v)));
const outStats = {};
for (const [k, s] of Object.entries(stats)) outStats[k] = { ...s, years: [...s.years].sort() };
const plannedOut = Object.fromEntries(Object.entries(planned).map(([k, s]) => [k, [...s].sort()]));
const droppedOut = { place: Object.values(dropped.place).map((d) => ({ ...d, years: [...d.years].sort() })), zcta_not_in_crosswalk: dropped.zcta, tract_not_in_crosswalk: dropped.tract };
const tims = {}; for (const [k, v] of Object.entries(timings)) tims[k] = Array.isArray(v) ? { n: v.length, ms: v.reduce((a, b) => a + b, 0) } : v;
fs.writeFileSync(path.join(path.dirname(SCRATCH), `build_stats_${what}.json`), JSON.stringify({ built_at: new Date().toISOString(), what, outputs, stats: outStats, planned: plannedOut, absent, layoutFail, notPulled: [...notPulled], unwritten: Object.fromEntries(Object.entries(unwritten).map(([k, v]) => [k, { ...v, years: [...v.years].sort() }])), dropped: droppedOut, timings: tims, cache: STATS }, null, 1));
console.log(JSON.stringify({ what, outputs: outputs.map((o) => [o.file, o.rows, +(o.bytes / 1048576).toFixed(1)]), layoutFail: Object.keys(layoutFail).length, dropped: { places: droppedOut.place.length, zcta: dropped.zcta, tract: dropped.tract }, cache: STATS, timings: Object.fromEntries(Object.entries(timings).filter(([k]) => k.startsWith('_stage_'))) }, null, 1));
