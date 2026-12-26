'use strict';
/**
 * BLS LAUS (public API v1, no key) for state + stratified counties, and LEHD LODES8 (public gz CSV) county jobs by worker race.
 * Raw responses are cached key-free under the audit cache folder. No credential is used by this module.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const L = require('./census_nonacs_lib.cjs');

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
async function blsPost(http, series, y0, y1, log) {
  const body = JSON.stringify({ seriesid: series, startyear: String(y0), endyear: String(y1) });
  const key = require('crypto').createHash('sha1').update(body).digest('hex').slice(0, 16);
  const cf = path.join(http.CACHE_DIR, `bls_${key}.json`);
  if (fs.existsSync(cf)) return JSON.parse(fs.readFileSync(cf, 'utf8'));
  await sleep(1200);
  const res = await fetch('https://api.bls.gov/publicAPI/v1/timeseries/data/', { method: 'POST', headers: { 'Content-type': 'application/json', 'User-Agent': 'stat-accuracy-audit/1.0' }, body });
  const j = JSON.parse(await res.text());
  if (j.status !== 'REQUEST_SUCCEEDED') { log('BLS not processed:', (j.message || []).join(' | ').slice(0, 200)); return { status: j.status, message: j.message }; }
  fs.writeFileSync(cf, JSON.stringify(j)); return j;
}

async function dl(http, url, name) {
  const p = path.join(http.CACHE_DIR, name);
  if (fs.existsSync(p)) return fs.readFileSync(p);
  await sleep(800);
  const res = await fetch(url, { headers: { 'User-Agent': 'stat-accuracy-audit/1.0' } });
  if (res.status !== 200) throw new Error(`HTTP ${res.status} ${url}`);
  const buf = Buffer.from(await res.arrayBuffer()); fs.writeFileSync(p, buf); return buf;
}

async function run({ ledger, served, http, log }) {
  // ---------------- BLS LAUS
  const counties = served.countySample(14);
  const sid = {};
  for (const m of ['003', '006']) {
    sid[`LASST31${'0'.repeat(10)}${m}`] = ['31', 'state', m];
    for (const c of counties) sid[`LAUCN${c}${'0'.repeat(7)}${m}`] = [c, 'county', m];
  }
  const ids = Object.keys(sid);
  const monthly = {}; let throttled = false;
  for (const [a, b] of [[2015, 2024], [2025, 2025]]) for (let i = 0; i < ids.length; i += 25) {
    const j = await blsPost(http, ids.slice(i, i + 25), a, b, log);
    if (j.status !== 'REQUEST_SUCCEEDED') { throttled = true; break; }
    for (const s of j.Results.series) { const [gid, gt, m] = sid[s.seriesID]; for (const p of s.data) { if (!p.period.startsWith('M') || p.period === 'M13') continue; const v = p.value === '-' || p.value === '' ? null : Number(p.value.replace(/,/g, '')); (((monthly[`${gt}|${gid}|${p.year}`] ||= {})[m] ||= {})[p.period] = v); } }
  }
  let cells = 0;
  if (throttled) {
    ledger.recordUnverified('BLS LAUS', { series: 'bls_laus_unemployment_rate, bls_laus_labor_force', reason: 'BLS public API v1 throttled (25 queries/day); not verified in this run', best_source: 'download.bls.gov/pub/time.series/la/la.data.64.County', credential: 'none (flat file) or BLS_API_KEY for v2' });
  } else {
    const src = {};
    for (const [k, mm] of Object.entries(monthly)) {
      const [gt, gid, yr] = k.split('|'); const rate = mm['003'] || {}, lf = mm['006'] || {};
      const full = Object.keys(rate).length === 12 && Object.keys(lf).length === 12 && [...Object.values(rate), ...Object.values(lf)].every((v) => v !== null);
      const r = full ? 100 * Object.keys(rate).reduce((a, p) => a + rate[p] / 100 * lf[p], 0) / Object.keys(rate).reduce((a, p) => a + lf[p], 0) : null;
      const l = full ? Object.values(lf).reduce((a, v) => a + v, 0) / 12 : null;
      const e = (src[`${gt}|${gid}`] ||= { rate: new Map(), lf: new Map() }); e.rate.set(`all|${yr}`, r === null ? null : r); e.lf.set(`all|${yr}`, l);
    }
    for (const [k, e] of Object.entries(src)) {
      const [gt, gid] = k.split('|');
      cells += L.compareCells({ ledger, family: 'BLS LAUS', indicatorId: 'bls_laus_unemployment_rate', level: gt, geoId: gid, source: 'BLS LAUS series 003 annualised (LF-weighted)', rows: L.rowsOf(served, gt, gid, 'bls_laus_unemployment_rate') || [], srcMap: e.rate, unit: 'per_1000' /* tolerance 0.051 = half of the 1-decimal rounding */, pipeline_step: 'scripts/data-pull/economics/bls_laus.py', proposed_fix: 'n/a' }).compared;
      cells += L.compareCells({ ledger, family: 'BLS LAUS', indicatorId: 'bls_laus_labor_force', level: gt, geoId: gid, source: 'BLS LAUS series 006 mean of 12 months', rows: L.rowsOf(served, gt, gid, 'bls_laus_labor_force') || [], srcMap: e.lf, unit: 'count', pipeline_step: 'scripts/data-pull/economics/bls_laus.py', proposed_fix: 'n/a' }).compared;
    }
  }
  log('laus cells', cells);

  // ---------------- LODES8 county jobs by worker race
  const RACES = { all: 'C000', white: 'CR01', black: 'CR02', aian: 'CR03', asian: 'CR04', nhpi: 'CR05', multiracial: 'CR07', hispanic: 'CT02' };
  const lodesUnv = [];
  for (const y of [2015, 2018, 2021, 2022, 2023, 2024]) for (const [kind, ind, geoCol] of [['rac', 'lodes_jobs_by_residence', 'h_geocode'], ['wac', 'lodes_jobs_by_workplace', 'w_geocode']]) {
    let buf;
    try { buf = await dl(http, `https://lehd.ces.census.gov/data/lodes/LODES8/ne/${kind}/ne_${kind}_S000_JT00_${y}.csv.gz`, `lodes_ne_${kind}_${y}.csv.gz`); } catch (e) { lodesUnv.push(`${kind} ${y}: ${e.message}`); continue; }
    const lines = zlib.gunzipSync(buf).toString('utf8').split('\n'); const hdr = lines[0].split(','); const gi = hdr.indexOf(geoCol); const ci = Object.fromEntries(Object.entries(RACES).map(([r, c]) => [r, hdr.indexOf(c)]));
    const agg = {};
    for (let i = 1; i < lines.length; i++) { const f = lines[i].split(','); if (f.length < 5) continue; const cty = f[gi].slice(0, 5); const a = (agg[cty] ||= {}); for (const [r, ix] of Object.entries(ci)) a[r] = (a[r] || 0) + Number(f[ix]); }
    for (const cty of served.NE_COUNTIES) {
      const a = agg[cty] || Object.fromEntries(Object.keys(RACES).map((r) => [r, 0]));
      const srcMap = new Map(Object.entries(a).map(([r, v]) => [`${r}|${y}`, v]));
      cells += L.compareCells({ ledger, family: 'LODES county', indicatorId: ind, level: 'county', geoId: cty, source: `LODES8 ne ${kind} S000 JT00 ${y}`, rows: (L.rowsOf(served, 'county', cty, ind) || []).filter((r) => r.year === y), srcMap, unit: 'count', years: new Set([y]),
        pipeline_step: 'scripts/data-pull/economics/lodes_jobs_by_race.py', proposed_fix: 'n/a' }).compared;
    }
    log('lodes', kind, y);
  }
  if (lodesUnv.length) ledger.recordUnverified('LODES', { series: 'lodes_jobs_by_residence / workplace some years', reason: lodesUnv.join('; ').slice(0, 300), best_source: 'lehd.ces.census.gov/data/lodes/LODES8/ne', credential: 'none' });
  L.flushNotes(ledger, log);
  log('laus+lodes cells', cells);
}
module.exports = { run };
