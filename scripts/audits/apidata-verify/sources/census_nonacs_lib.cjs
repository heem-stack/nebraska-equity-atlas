'use strict';
/**
 * Shared helpers for the census_nonacs_* modules (non-ACS Census Bureau products + BLS).
 * Keys never appear here: http.get() injects CENSUS_API_KEY in-process and redacts every log line.
 */
const BASE = 'https://api.census.gov/data';
const NOTES = {};
function flushNotes(ledger, log) {
  for (const [k, n] of Object.entries(NOTES)) { const [fam, kind] = k.split('|'); ledger.recordUnverified('note_suppressed_served_null', { series: fam, kind, cells: n }); log('note: suppressed served null', k, n); delete NOTES[k]; }
}
const SENT = new Set([-666666666, -999999999, -888888888, -222222222, -333333333, -555555555, -777777777]);

async function cget(http, url, params) {
  try {
    return await http.get(url, { params, secretParam: ['key', 'CENSUS_API_KEY'], retries: 3 });
  } catch (e) {
    if (/HTTP 204/.test(e.message)) return null;          // Census answers 204 for an empty combination
    if (/HTTP 400/.test(e.message) && /error|unknown|unsupported|invalid/i.test(e.message)) { e.apiError = true; }
    throw e;
  }
}
/** array-of-arrays -> array of objects */
function objs(j) {
  if (!j || j.length < 2) return [];
  const h = j[0];
  return j.slice(1).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i]])));
}
/** parse a Census cell: null / non-numeric / sentinel -> null */
function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  if (SENT.has(n) || n <= -111111111) return null;
  return n;
}
const r2 = (x) => Math.round(x * 100) / 100;
const r1 = (x) => Math.round(x * 10) / 10;

/** all served rows of one indicator in one geography */
function rowsOf(served, level, id, indicatorId) {
  const s = served.loadServed(level, id);
  return s ? s.rows.filter((r) => r.indicator_id === indicatorId) : null;
}

const YEAR_ALT = (srcMap, race, year) => ({
  year_minus1: srcMap.get(`${race}|${year - 1}`),
  year_plus1: srcMap.get(`${race}|${year + 1}`),
});

/**
 * Compare one indicator in one geography against a source map (key `${race}|${year}` -> value).
 * opts: { ledger, family, indicatorId, level, geoId, source, rows (served rows), srcMap, unit, pipeline_step, proposed_fix,
 *         years (optional Set of years to check), races (optional Set), cands(key,race,year)->candidates, den(key)->{n,d} }
 * Returns counts {compared, mismatches}.
 */
function compareCells(o) {
  const { ledger, family, indicatorId, level, geoId, source, rows, srcMap, unit, pipeline_step, proposed_fix } = o;
  const byKey = new Map(); const dups = [];
  for (const r of rows || []) {
    const k = `${r.race}|${r.year}`;
    if (byKey.has(k)) { dups.push(k); if (byKey.get(k).value === null) byKey.set(k, r); continue; }
    byKey.set(k, r);
  }
  const keys = new Set([...byKey.keys(), ...srcMap.keys()]);
  let compared = 0, bad = 0;
  for (const k of keys) {
    const [race, ys] = k.split('|'); const year = Number(ys);
    if (o.years && !o.years.has(year)) continue;
    if (o.races && !o.races.has(race)) continue;
    const sv = byKey.get(k); const src = srcMap.has(k) ? srcMap.get(k) : null;
    if (!sv && (src === null || src === undefined)) continue;
    const served = sv ? sv.value : null;
    if (sv && sv.suppressed && (served === null || served === undefined)) {   // intentional suppression: a note, not a mismatch
      const nk = `${family}|${src === null || src === undefined ? 'source_also_unpublished' : 'source_has_value'}`;
      NOTES[nk] = (NOTES[nk] || 0) + 1; continue;
    }
    const cands = { ...YEAR_ALT(srcMap, race, year), ...(o.cands ? o.cands(k, race, year) : {}) };
    const c = ledger.record({
      family, series_id: indicatorId, indicator_id: indicatorId, source, geo_level: level, geo_id: geoId, race, year,
      served, source_value: src, unit: unit || (sv && sv.unit) || 'count', candidates: cands, pipeline_step, proposed_fix,
      ...(o.den ? o.den(k) : {}),
    });
    compared++; if (!c.match) {
      bad++;
      const sNum = served === null ? NaN : Number(served), tNum = src === null ? NaN : Number(src);
      if ((unit === 'percent' || (sv && sv.unit === 'percent')) && Number.isFinite(sNum) && Number.isFinite(tNum) && Math.abs(sNum - tNum) <= 0.0101) {
        // one-hundredth apart: Python round() is half-to-even on the float, JS Math.round is half-up (or the source pull rounded before dividing)
        Object.assign(ledger.rows[ledger.rows.length - 1], { root_cause: 'rounding_tie_half_even_vs_half_up', severity: 'low' });
      } else if (o.rootOverride) { const ov = o.rootOverride(k, served, src); if (ov) { const row = ledger.rows[ledger.rows.length - 1]; Object.assign(row, ov); } }
    }
  }
  for (const k of dups) {
    // a duplicated (race, year) cell in one shard is a defect by itself
    ledger.record({ family: family + ':dupcheck', series_id: indicatorId, indicator_id: indicatorId, source, geo_level: level, geo_id: geoId,
      race: k.split('|')[0], year: Number(k.split('|')[1]), served: 2, source_value: 1, unit: 'count',
      candidates: {}, pipeline_step: 'shard build (duplicate rows)', proposed_fix: 'dedupe on (indicator,race,year,geo) before writing the shard' });
  }
  return { compared, bad };
}

/** the stratified sample of counties and the sample years for a series */
function pickYears(all, mustHave = []) {
  const ys = [...new Set(all)].sort((a, b) => a - b);
  if (ys.length <= 12) return new Set(ys);
  const out = new Set([ys[0], ys[ys.length - 1], ys[Math.floor(ys.length / 2)], ...mustHave]);
  return out;
}

module.exports = { flushNotes, BASE, cget, objs, num, r2, r1, rowsOf, compareCells, pickYears, SENT };
