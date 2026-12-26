'use strict';
/** Helpers shared by the census_bls fix-data generators (new files only; reads served shards, never writes public/data). */
const fs = require('fs');
const path = require('path');
const C = require('./_common.cjs');
const L = require('../sources/census_nonacs_lib.cjs');
const { http, served, row, round, OUT_ROOT } = C;

/** label/unit/domain exactly as served for an indicator id (state shard first, then Douglas county). */
function meta(id) {
  for (const [lvl, gid] of [['state', '31'], ['county', '31055'], ['county', '31109']]) {
    const s = served.loadServed(lvl, gid);
    const r = s && s.rows.find((x) => x.indicator_id === id);
    if (r) return { label: r.label, unit: r.unit, domain: r.domain };
  }
  throw new Error('indicator not served: ' + id);
}
const COUNTIES = C.countyNames(); // {'31001': 'Adams County, Nebraska'}
const geoName = (level, id) => (level === 'state' ? 'Nebraska' : COUNTIES[id]);
const GEO_LIST = [['state', '31'], ...served.NE_COUNTIES.map((c) => ['county', c])];

/** build a pipeline row for (indicator id) using served metadata */
function mk(id, level, gid, race, year, value, o = {}) {
  const m = meta(id);
  return row({
    indicator_id: id, indicator: m.label, domain: m.domain, geography_level: level, geography_id: gid, geography_name: geoName(level, gid),
    race_group: race, year, value, unit: m.unit, suppressed: value === null || value === undefined || !!o.suppressed,
    suppression_reason: o.reason, quality_flag: o.flag ?? null, source: o.source, vintage: o.vintage ?? year,
    numerator: o.numerator, denominator: o.denominator, moe: o.moe, period: o.period,
  });
}
/** fresh (cache-bypassing) Census fetch */
async function fresh(url, params) {
  return L.objs(await http.get(url, { params, secretParam: ['key', 'CENSUS_API_KEY'], noCache: true, retries: 3 }));
}
/** duplicate-key check; returns number of duplicates */
function dupCheck(rows) {
  const seen = new Set(); let d = 0;
  for (const r of rows) { const k = [r.indicator_id, r.geography_level, r.geography_id, r.race_group, r.year].join('|'); if (seen.has(k)) d++; seen.add(k); }
  return d;
}
/** served years for an indicator across state + all counties (set of `${level}|${id}|${race}|${year}`) */
function servedKeys(indicators) {
  const keys = new Set();
  for (const [lvl, gid] of GEO_LIST) {
    const s = served.loadServed(lvl, gid); if (!s) continue;
    for (const r of s.rows) if (indicators.includes(r.indicator_id)) keys.add([r.indicator_id, lvl, gid, r.race, r.year].join('|'));
  }
  return keys;
}
function kbEstimate(rows) { return Math.round(rows.reduce((a, r) => a + 14 + String(r.value).length + 6, 0) / 1024); }
const summarize = (rows) => rows.reduce((m, r) => ((m[r.indicator_id] = (m[r.indicator_id] || 0) + 1), m), {});
module.exports = { C, L, http, served, row, round, OUT_ROOT, meta, geoName, mk, fresh, dupCheck, servedKeys, kbEstimate, summarize, GEO_LIST, COUNTIES, writePackage: C.writePackage, PULLED_BY: C.PULLED_BY };
