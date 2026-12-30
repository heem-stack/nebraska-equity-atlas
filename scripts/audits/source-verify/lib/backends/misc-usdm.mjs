// source-verify / lib / backends / misc-usdm.mjs   (Wave 2B: U.S. Drought Monitor county statistics, Nebraska)
// Origin: the keyless U.S. Drought Monitor data service of the National Drought Mitigation Center (University of Nebraska-Lincoln):
//   https://usdmdataservices.unl.edu/api/CountyStatistics/GetDroughtSeverityStatisticsByAreaPercent?aoi=NE&startdate=<m/d/yyyy>&enddate=<m/d/yyyy>&statisticsType=1
// statisticsType 1 = cumulative percent of the county area in at least that category (D0..D4), one row per county and weekly map (MapDate, Tuesday).
// Served cells: mean over the weekly maps of the calendar year of D1 (moderate drought or worse) and of D3 (extreme or worse); the count of weekly maps with D1 > 50 percent.
// A year is the year of MapDate. The cached body keeps only the columns this backend reads.
import crypto from 'node:crypto';
import { cachedGet } from '../cache.mjs';
import { csvSplit } from './wave2b-common.mjs';

export const SYSTEM = 'fema-noaa';
export const USDM_ID_RX = /^nea_env_drought_/;
const USDM_IDS = ['nea_env_drought_d1_area_mean', 'nea_env_drought_d3_area_mean', 'nea_env_drought_weeks_over_half'];
const U = 'https://usdmdataservices.unl.edu/api/CountyStatistics/GetDroughtSeverityStatisticsByAreaPercent';

/** csv text -> compact csv of FIPS,MapDate,D1,D3 plus the fingerprint of the raw body */
export const scrubUsdm = (text) => {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/); const h = csvSplit(lines[0]).map((c) => c.trim().replace(/^"|"$/g, ''));
  const ix = Object.fromEntries(h.map((c, i) => [c, i])); for (const c of ['FIPS', 'MapDate', 'D1', 'D3']) if (!(c in ix)) throw new Error('USDM header lacks ' + c);
  const out = ['FIPS,MapDate,D1,D3'];
  for (let i = 1; i < lines.length; i++) { if (!lines[i]) continue; const f = csvSplit(lines[i]).map((c) => c.replace(/^"|"$/g, '')); out.push([f[ix.FIPS], f[ix.MapDate], f[ix.D1], f[ix.D3]].join(',')); }
  return { raw_sha256: crypto.createHash('sha256').update(text).digest('hex'), raw_bytes: Buffer.byteLength(text), csv: out.join('\n') };
};
/** compact csv -> Map('fips|year' -> [[d1, d3, mapDate]]) */
export function parseUsdm(csv, year, into = new Map()) {
  const lines = csv.split('\n');
  for (let i = 1; i < lines.length; i++) {
    const [f, d, d1, d3] = lines[i].split(','); if (!f || Number(String(d).slice(0, 4)) !== year) continue;
    const k = `${f}|${year}`; (into.get(k) ?? into.set(k, []).get(k)).push([Number(d1), Number(d3), d]);
  }
  return into;
}

export function makeUsdm({ rec, log, years }) {
  const memo = new Map(); const prov = { years: {} };
  async function year(y) {
    if (memo.has(y)) return memo.get(y);
    const url = `${U}?aoi=NE&startdate=1/1/${y}&enddate=12/31/${y}&statisticsType=1`;
    const r = await cachedGet({ source: 'usdm', vintage: String(y), url, parse: 'text', gapMs: 600, scrub: scrubUsdm });
    let out;
    if (r.status === 'ok') { rec.noteOrigin(SYSTEM, 'U.S. Drought Monitor county statistics (NDMC data service)', String(y), r.fetched_at, r.from); prov.years[y] = { raw_sha256: r.body.raw_sha256, raw_bytes: r.body.raw_bytes, fetched_at: r.fetched_at }; out = { status: 'ok', m: parseUsdm(r.body.csv, y) }; }
    else out = { status: r.status };
    memo.set(y, out); return out;
  }
  return { year, prov };
}

export async function deriveUsdmCell({ r, src }) {
  if (r.level !== 'county' || !USDM_IDS.includes(r.id)) return { unver: 'no_origin_rule_for_cell' };
  const Y = await src.year(Number(r.year));
  if (Y.status === 'missing') return { unver: 'cache_miss_offline' };
  if (Y.status === 'blocked') return { unver: 'source_blocked' };
  if (Y.status !== 'ok') return { unver: 'origin_not_published' };
  const request = `usdmdataservices.unl.edu CountyStatistics ByAreaPercent aoi=NE statisticsType=1 year ${r.year} county ${r.gid}`;
  const w = Y.m.get(`${r.gid}|${r.year}`);
  if (!w) return { origin: { found: false, value: null }, request, why: 'no_weekly_maps_in_origin' };
  const sorted = [...w].sort((a, b) => (a[2] < b[2] ? -1 : 1)); const n = sorted.length;
  const calc = (rows) => (r.id === 'nea_env_drought_d1_area_mean' ? rows.reduce((a, x) => a + x[0], 0) / rows.length : r.id === 'nea_env_drought_d3_area_mean' ? rows.reduce((a, x) => a + x[1], 0) / rows.length : rows.filter((x) => x[0] > 50).length);
  const transform = r.id === 'nea_env_drought_weeks_over_half' ? 'count_of_weekly_maps' : 'mean_of_weekly_percent';
  const value = calc(sorted);
  // diagnostic only (never excuses a mismatch): the served value equals the same statistic over the first k weekly maps, i.e. the origin gained maps after the pull
  let why = null;
  if (typeof r.value === 'number' && Math.abs(r.value - value) > 0.0006) for (let k = n - 1; k >= Math.max(1, n - 4); k--) if (Math.abs(calc(sorted.slice(0, k)) - r.value) <= 0.0006) { why = `origin_has_${n - k}_newer_weekly_map_after_pull`; break; }
  return { origin: { found: true, value, directlyPublished: false, transform, suppressByRule: null }, request, why };
}
