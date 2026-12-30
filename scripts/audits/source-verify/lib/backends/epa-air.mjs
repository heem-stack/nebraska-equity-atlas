// source-verify / lib / backends / epa-air.mjs   (Wave 2B, EPA: AirData county AQI summaries and monitor concentrations, Nebraska counties)
// Origin: the ORIGINAL EPA AQS pre-generated files https://aqs.epa.gov/aqsweb/airdata/annual_aqi_by_county_<year>.zip and annual_conc_by_monitor_<year>.zip (one csv per zip), read as data.
// Rules (pull_epa_airdata.py header; documented at https://aqs.epa.gov/aqsweb/airdata/FileFormats.html):
//   * AQI: a county-year row exists when Days with AQI > 0; good-days share = 100 x Good Days / Days with AQI; unhealthy days = USG + Unhealthy + Very Unhealthy + Hazardous days;
//     median, 90th percentile and maximum AQI as published.
//   * PM2.5: Parameter 'PM2.5 - Local Conditions', Metric 'Quarterly Means of Daily Means', Pollutant Standard 'PM25 Annual*', Completeness Indicator Y; arithmetic mean per
//     (site, POC); co-located POCs of one site are averaged pairwise in file order; the county value is the highest site mean.
//   * Ozone: Parameter 'Ozone', Pollutant Standard 'Ozone 8-hour 2015', Completeness Y; 4th Max Value (ppm) x 1000 = ppb; highest POC per site, then highest site.
//   * counties without a monitor have no row (no value, not 0).
import fs from 'node:fs';
import { zipIndex, zipRead } from './wave2b-common.mjs';
import { readPullCache, pullCachePath, csvObjects } from './epa-geo.mjs';

export const AIR_BASE = 'https://aqs.epa.gov/aqsweb/airdata';
export const AQI_IDS = Object.freeze({ nea_env_aqi_good_days_pct: 'good', nea_env_aqi_unhealthy_days: 'bad', nea_env_aqi_median: 'median', nea_env_aqi_p90: 'p90', nea_env_aqi_max: 'max' });
export const CONC_IDS = Object.freeze({ nea_env_pm25_monitor_annual_mean: 'pm25', nea_env_ozone_monitor_4th_max: 'o3' });
export const AIR_ID_RX = /^nea_env_(aqi_|pm25_monitor_|ozone_monitor_)/;
export const airUrl = (kind, y) => `${AIR_BASE}/${kind === 'aqi' ? 'annual_aqi_by_county_' : 'annual_conc_by_monitor_'}${y}.zip`;
const num = (v) => { const s = String(v ?? '').trim(); if (s === '') return null; const n = Number(s); return Number.isFinite(n) ? n : null; };

export function readAirZip(kind, y) {
  const p = pullCachePath(airUrl(kind, y)); if (!fs.existsSync(p)) return null;
  const idx = zipIndex(p); const name = [...idx.entries.keys()][0];
  return { path: p, rows: csvObjects(zipRead(idx, idx.entries.get(name)).toString('utf8')) };
}

/** county name -> served gid (the site's own county list) */
export function countyIds(geo) { const m = new Map(); for (const [k, v] of geo.counties) m.set(v.replace(' County, NE', ''), k); return m; }

/** AQI rows of one year -> Map(gid -> { good, bad, median, p90, max, nd }) */
export function aqiYear(rows, cid) {
  const out = new Map();
  for (const r of rows) {
    if (r.State !== 'Nebraska') continue; const gid = cid.get(r.County); if (!gid) continue;
    const nd = parseInt(r['Days with AQI'], 10); if (!(nd > 0)) continue;
    const bad = ['Unhealthy for Sensitive Groups Days', 'Unhealthy Days', 'Very Unhealthy Days', 'Hazardous Days'].reduce((a, k) => a + parseInt(r[k], 10), 0);
    out.set(gid, { good: (100 * parseInt(r['Good Days'], 10)) / nd, bad, median: Number(r['Median AQI']), p90: Number(r['90th Percentile AQI']), max: Number(r['Max AQI']), nd });
  }
  return out;
}
/** monitor concentration rows of one year -> { pm25: Map(gid -> value), o3: Map(gid -> value) } */
export function concYear(rows, cid) {
  const pm = new Map(), o3 = new Map();
  for (const r of rows) {
    if (r['State Name'] !== 'Nebraska') continue; const gid = cid.get(r['County Name']); if (!gid) continue;
    if (r['Parameter Name'] === 'PM2.5 - Local Conditions' && r['Metric Used'] === 'Quarterly Means of Daily Means' && r['Pollutant Standard'].startsWith('PM25 Annual') && r['Completeness Indicator'] === 'Y') {
      const v = num(r['Arithmetic Mean']); if (v !== null) { const m = pm.get(gid) ?? pm.set(gid, new Map()).get(gid); m.set(r['Site Num'] + '|' + r.POC, v); }
    }
    if (r['Parameter Name'] === 'Ozone' && r['Pollutant Standard'] === 'Ozone 8-hour 2015' && r['Completeness Indicator'] === 'Y') {
      const v = num(r['4th Max Value']); if (v !== null) { const m = o3.get(gid) ?? o3.set(gid, new Map()).get(gid); m.set(r['Site Num'] + '|' + r.POC, v * 1000); }
    }
  }
  const pmOut = new Map(), o3Out = new Map();
  for (const [gid, mons] of pm) { const site = new Map(); for (const [k, v] of mons) { const s = k.split('|')[0]; site.set(s, site.has(s) ? (site.get(s) + v) / 2 : v); } pmOut.set(gid, Math.max(...site.values())); }
  for (const [gid, mons] of o3) { const site = new Map(); for (const [k, v] of mons) { const s = k.split('|')[0]; site.set(s, Math.max(site.has(s) ? site.get(s) : -1, v)); } o3Out.set(gid, Math.max(...site.values())); }
  return { pm25: pmOut, o3: o3Out };
}
export { readPullCache };
