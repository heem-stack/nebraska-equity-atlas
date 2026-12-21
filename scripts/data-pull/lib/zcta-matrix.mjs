/**
 * zcta-matrix.mjs -- ZCTA x race x indicator x vintage coverage.
 *
 * Requirement: every Nebraska ZIP area (the 586 current ZCTAs in public/data/geo_zip_crosswalk.json)
 * should carry ALL race groups for every indicator that has race data at any level.
 *
 * Universe  : ZCTAs with status zcta_current in geo_zip_crosswalk.json.
 * Files     : every public/data file whose name contains "zcta" (registered or not, so new domain
 *             files are measured before they are wired) -- rows are classified as ZCTA when the
 *             page's resolveGeo level is 'zcta' OR the file is a zcta file and the id is 5 digits.
 * Expected  : a race group is EXPECTED for indicator I if I has a non-suppressed value for that
 *             race at ANY level (state/county/place/zcta/tract) in ANY public/data geo file.
 * Cell state per (zcta, indicator, year, race):
 *     value       a non-suppressed number exists
 *     suppressed  a row exists but value is null / suppressed (small-n; legitimate, must be shown
 *                 as "suppressed", never 0)
 *     missing     no row at all although the indicator is expected for that race and the ZCTA has
 *                 an `all` row for the same indicator/year (=> the pull skipped it)
 *     no_zip_data the ZCTA has no row at all for that indicator/year (not even `all`)
 */
import fs from 'node:fs';
import path from 'node:path';
import { readJson, rowsOf, REPO_ROOT } from './results-path.mjs';

const DATA = path.join(REPO_ROOT, 'public', 'data');
const RACES = ['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other'];

export function loadUniverse() {
  const f = path.join(DATA, 'geo_zip_crosswalk.json');
  if (!fs.existsSync(f)) throw new Error('geo_zip_crosswalk.json missing: run scripts/data-pull/wiring/build-zip-crosswalk.mjs first');
  return new Set(readJson(f).zips.filter((z) => z.status === 'zcta_current').map((z) => z.zip));
}

/** Expected races per indicator from ALL levels of ALL geo_indicators files. */
function expectedRacesFromAllFiles(rp, onlyFiles) {
  const exp = new Map();
  const files = fs.readdirSync(DATA).filter((f) => /^(geo_indicators_.*|geo_city_data|health_zcta)\.json$/.test(f));
  for (const f of files) {
    if (onlyFiles && !onlyFiles.includes(f) && !f.includes('zcta')) { /* still scan: expectation is global */ }
    let rows; try { rows = rowsOf(readJson(path.join(DATA, f))); } catch { continue; }
    for (const r of rows) {
      const m = rp.mapRow(r);
      if (m.suppressed || typeof m.value !== 'number' || !RACES.includes(m.race)) continue;
      let s = exp.get(m.indicator_id); if (!s) exp.set(m.indicator_id, (s = new Set()));
      s.add(m.race);
    }
  }
  return exp;
}

export function buildZctaMatrix(rp, { include } = {}) {
  const universe = loadUniverse();
  const zfiles = fs.readdirSync(DATA).filter((f) => /zcta/i.test(f) && /\.json$/.test(f) && !/^(equity_gap|geo_crosswalk|geo_zip|geo_qct)/.test(f))
    .filter((f) => !include || f.includes(include));
  // cells[id][year][race] = {v:Set, s:Set}; labels[id]
  const cells = new Map(); const labels = new Map(); const filesOf = new Map();
  for (const f of zfiles) {
    let rows; try { rows = rowsOf(readJson(path.join(DATA, f))); } catch { continue; }
    for (const r of rows) {
      const m = rp.mapRow(r);
      const z = String(m.geoId ?? '').slice(-5);
      const isZ = m.level === 'zcta' || (/^\d{5}$/.test(z) && /^(68|69)/.test(z) && m.level.startsWith('unknown'));
      if (!isZ || !universe.has(z) || !RACES.includes(m.race) || !m.indicator_id) continue;
      const year = m.year || 0;
      const byYear = cells.get(m.indicator_id) ?? cells.set(m.indicator_id, new Map()).get(m.indicator_id);
      const byRace = byYear.get(year) ?? byYear.set(year, new Map()).get(year);
      const c = byRace.get(m.race) ?? byRace.set(m.race, { v: new Set(), s: new Set() }).get(m.race);
      (m.suppressed || typeof m.value !== 'number' ? c.s : c.v).add(z);
      if (m.label && !labels.has(m.indicator_id)) labels.set(m.indicator_id, m.label);
      (filesOf.get(m.indicator_id) ?? filesOf.set(m.indicator_id, new Set()).get(m.indicator_id)).add(f);
    }
  }
  const expected = expectedRacesFromAllFiles(rp);
  const N = universe.size;
  const out = { universe: N, zctaFiles: zfiles.length, indicators: {}, totals: { cellsMissing: 0, cellsSuppressed: 0, cellsValue: 0, indicatorYears: 0 } };
  for (const [id, byYear] of cells) {
    const exp = [...(expected.get(id) ?? [])].filter((r) => r !== 'all' || true);
    const rec = { label: labels.get(id) ?? null, files: [...filesOf.get(id)].sort(), expectedRaces: exp.sort(), years: {} };
    for (const [year, byRace] of [...byYear].sort((a, b) => a[0] - b[0])) {
      const all = byRace.get('all');
      const allSet = new Set([...(all?.v ?? []), ...(all?.s ?? [])]);
      // any row at all for this indicator/year
      const anySet = new Set(); for (const c of byRace.values()) { c.v.forEach((z) => anySet.add(z)); c.s.forEach((z) => anySet.add(z)); }
      const y = { zctasWithAnyRow: anySet.size, zctasWithoutData: N - anySet.size, races: {} };
      for (const race of new Set([...exp, ...byRace.keys()])) {
        const c = byRace.get(race) ?? { v: new Set(), s: new Set() };
        const hasRow = new Set([...c.v, ...c.s]);
        // missing = ZCTAs that have an `all` (or any) row but no row for this race, when the race is expected
        const base = race === 'all' ? anySet : (allSet.size ? allSet : anySet);
        const missing = [...base].filter((z) => !hasRow.has(z));
        y.races[race] = {
          value: c.v.size, suppressed: c.s.size, missing: exp.includes(race) ? missing.length : 0,
          shareWithValue: +(c.v.size / N).toFixed(3),
          ...(exp.includes(race) && missing.length > 0 && missing.length <= 40 ? { missingZips: missing.sort() } : {}),
        };
        out.totals.cellsValue += c.v.size; out.totals.cellsSuppressed += c.s.size; if (exp.includes(race)) out.totals.cellsMissing += missing.length;
      }
      rec.years[year] = y; out.totals.indicatorYears++;
    }
    out.indicators[id] = rec;
  }
  return out;
}

export function summarize(matrix) {
  const lines = [];
  lines.push(`ZCTA matrix: ${matrix.universe} current ZCTAs, ${matrix.zctaFiles} zcta files, ${Object.keys(matrix.indicators).length} indicators, ${matrix.totals.indicatorYears} indicator-years`);
  lines.push(`cells: value=${matrix.totals.cellsValue} suppressed=${matrix.totals.cellsSuppressed} MISSING(no row, race expected)=${matrix.totals.cellsMissing}`);
  const raceTot = {};
  for (const i of Object.values(matrix.indicators)) for (const y of Object.values(i.years)) for (const [r, c] of Object.entries(y.races)) {
    const t = (raceTot[r] ??= { value: 0, suppressed: 0, missing: 0, slots: 0 }); t.value += c.value; t.suppressed += c.suppressed; t.missing += c.missing; t.slots += matrix.universe;
  }
  lines.push('by race (value / suppressed / missing, of indicator-year x ZCTA slots):');
  for (const [r, t] of Object.entries(raceTot)) lines.push(`  ${r.padEnd(12)} ${String(t.value).padStart(8)} / ${String(t.suppressed).padStart(7)} / ${String(t.missing).padStart(7)}   of ${t.slots}`);
  return lines.join('\n');
}
