'use strict';
/**
 * Independent live re-check (noCache) of the FBI county back-fill packages: for a sample of counties and both windows, re-pull the agencies of that
 * county from cde.ucr.cjis.gov/LATEST (arrests all-offense, selected offense ids, SHR, hate) and compare to the package rows.
 * Also checks: sum of mapped agencies vs the state-level CDE total for each window (coverage), and rate = numerator/denominator * 1e5.
 *   node fbi_county_backfill_validate.cjs  -> prints a table and writes fbi_county_backfill_validation.json next to the package.
 */
const fs = require('fs'); const path = require('path');
const http = require('../lib/http.cjs');
const PKG = 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports/stat-apidata-fixdata';
const B = 'https://cde.ucr.cjis.gov/LATEST';
const meta = JSON.parse(fs.readFileSync(path.join(http.ROOT, 'scripts/data-pull/.cache/justice/fbi_agency.json'), 'utf8')).agencies;
const W = { '2011-2015': ['01-2011', '12-2015'], '2006-2010': ['01-2006', '12-2010'] };
const CAT = { White: 'white', 'Black or African American': 'black', 'American Indian or Alaska Native': 'aian' };
const rowsA = JSON.parse(fs.readFileSync(path.join(PKG, 'fbi_county_arrests_pooled_back/rows.json'), 'utf8'));
const rowsO = JSON.parse(fs.readFileSync(path.join(PKG, 'fbi_county_offense_pooled_back/rows.json'), 'utf8'));
const rowsS = JSON.parse(fs.readFileSync(path.join(PKG, 'fbi_county_shr_hate_pooled_back/rows.json'), 'utf8'));
const find = (rows, id, f, race, w) => rows.find((r) => r.indicator_id === id && r.geography_id === f && r.race_group === race && r.period === w);
const V = (r) => (r ? (r.suppressed ? r.raw_value_suppressed : r.value) : undefined); // suppressed cells keep the raw count
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function live(url, params) { for (let a = 0; a < 5; a++) { try { await sleep(400); return await http.get(url, { params, noCache: true, timeoutMs: 180000, retries: 2 }); } catch (e) { if (!/403|fetch failed|GET failed/.test(e.message)) throw e; await sleep(15000 * (a + 1)); } } throw new Error('live failed ' + url); }
(async () => {
  const out = []; let ok = 0, bad = 0;
  const cmp = (what, pkgv, srcv) => { const pass = pkgv === srcv; pass ? ok++ : bad++; out.push({ what, package: pkgv, source_live: srcv, match: pass }); };
  const counties = ['31055', '31109', '31173', '31107', '31079', '31019', '31157', '31045'];
  for (const f of counties) {
    const ags = Object.keys(meta).filter((o) => meta[o].fips === f);
    for (const w of Object.keys(W)) {
      const [a, b] = W[w]; const tot = { all: 0, white: 0, black: 0, aian: 0 }; const off = { 11: 0 }; let dr = { all: 0, black: 0 };
      for (const o of ags) {
        const d = await live(`${B}/arrest/agency/${o}/all`, { type: 'totals', from: a, to: b });
        for (const [k, v] of Object.entries(d['Arrestee Race'])) { if (!v) continue; if (['White', 'Black or African American', 'American Indian or Alaska Native', 'Asian', 'Native Hawaiian or Other Pacific Islander', 'Unknown', 'Multiple', 'Asian, Native Hawaiian, or Other Pacific Islander'].includes(k)) tot.all += v; if (CAT[k]) tot[CAT[k]] += v; }
        if (f === '31109' || f === '31173') { const x = await live(`${B}/arrest/agency/${o}/70`, { type: 'totals', from: a, to: b }); off.larceny = (off.larceny || 0) + (x['Arrestee Race'].White || 0) + (x['Arrestee Race']['Black or African American'] || 0); }
      }
      cmp(`${f} ${w} all-offense arrests, all races`, V(find(rowsA, 'nea_cj_fbi_arrests_count_pooled5yr', f, 'all', w)), tot.all);
      for (const r of ['white', 'black', 'aian']) cmp(`${f} ${w} all-offense arrests, ${r}`, V(find(rowsA, 'nea_cj_fbi_arrests_count_pooled5yr', f, r, w)), tot[r]);
      if (off.larceny != null) { const p = (V(find(rowsO, 'nea_cj_fbi_arrests_larceny_theft_count_pooled5yr', f, 'white', w)) ?? 0) + (V(find(rowsO, 'nea_cj_fbi_arrests_larceny_theft_count_pooled5yr', f, 'black', w)) ?? 0); cmp(`${f} ${w} larceny-theft arrests, white+black`, p, off.larceny); }
    }
  }
  // SHR / hate for 3 counties x 2 windows (homicide victims all, hate incidents all)
  for (const f of ['31055', '31109', '31153']) {
    const ags = Object.keys(meta).filter((o) => meta[o].fips === f);
    for (const w of Object.keys(W)) { const [a, b] = W[w]; let hv = 0, hi = 0;
      for (const o of ags) { const s = await live(`${B}/shr/agency/${o}`, { type: 'totals', from: a, to: b }); hv += Object.entries(s.victim.race).filter(([k]) => ['White', 'Black or African American', 'American Indian or Alaska Native', 'Asian', 'Native Hawaiian or Other Pacific Islander', 'Multiple', 'Unknown'].includes(k)).reduce((x, [, v]) => x + (v || 0), 0);
        const h = await live(`${B}/hate-crime/agency/${o}`, { type: 'totals', from: a, to: b }); const bias = h.incident_section.bias; hi += ['Anti-White', 'Anti-Black or African American', 'Anti-American Indian or Alaska Native', 'Anti-Asian', 'Anti-Native Hawaiian or Other Pacific Islander', 'Anti-Hispanic or Latino', 'Anti-Multiple Races, Group', 'Anti-Arab', 'Anti-Other Race/Ethnicity/Ancestry'].reduce((x, k) => x + (bias[k] || 0), 0); }
      cmp(`${f} ${w} SHR homicide victims, all`, V(find(rowsS, 'nea_cj_fbi_shr_homicide_victims_count_pooled5yr', f, 'all', w)), hv);
      cmp(`${f} ${w} hate-crime incidents (race/ethnicity bias), all`, V(find(rowsS, 'nea_cj_fbi_hate_crime_incidents_count_pooled5yr', f, 'all', w)), hi); }
  }
  // arithmetic: rate = numerator / denominator * 1e5
  let arith = 0, arithBad = 0; for (const rows of [rowsA, rowsO, rowsS]) for (const r of rows) if (r.unit === 'per_100k' && r.numerator != null && r.denominator) { const raw = r.numerator / r.denominator * 1e5; const v = r.suppressed ? r.raw_value_suppressed : r.value; if (v != null) { arith++; if (Math.abs(raw - v) > 0.06) arithBad++; } }
  // coverage vs state total per window
  const cov = {};
  for (const w of Object.keys(W)) { const [a, b] = W[w]; const s = await live(`${B}/arrest/state/NE/all`, { type: 'totals', from: a, to: b }); const stateTot = Object.values(s['Arrestee Race']).reduce((x, v) => x + (v || 0), 0);
    const pk = rowsA.filter((r) => r.indicator_id === 'nea_cj_fbi_arrests_count_pooled5yr' && r.race_group === 'all' && r.period === w).reduce((x, r) => x + (V(r) || 0), 0); cov[w] = { state_total_live: stateTot, sum_of_county_rows: pk, share: Math.round(pk / stateTot * 10000) / 100 }; }
  const res = { checks: ok + bad, match: ok, mismatch: bad, rate_arithmetic_checked: arith, rate_arithmetic_bad: arithBad, coverage_vs_state: cov, detail: out };
  fs.writeFileSync(path.join(PKG, 'fbi_county_arrests_pooled_back', 'validation_live.json'), JSON.stringify(res, null, 1));
  console.log(JSON.stringify({ ...res, detail: out.filter((o) => !o.match) }, null, 1));
  console.log(out.slice(0, 12).map((o) => `${o.match ? 'OK ' : 'BAD'} ${o.what}: package ${o.package} / live ${o.source_live}`).join('\n'));
})().catch((e) => { console.error('FAILED', http.redact(e.message)); process.exit(1); });
