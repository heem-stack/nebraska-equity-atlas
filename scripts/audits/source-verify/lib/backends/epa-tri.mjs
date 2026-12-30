// source-verify / lib / backends / epa-tri.mjs   (Wave 2B, EPA: Toxics Release Inventory, Nebraska)
// Re-derives every served nea_env_tri_* cell from the ORIGINAL TRI Basic Data Files (https://data.epa.gov/efservice/downloads/tri/mv_tri_basic_download/<year>_NE/csv,
// one csv per reporting year) and the documented rules of the series (scripts/data-pull/environment/README_epa_facilities.md), independently of the project's code:
//   * a facility-year exists when the facility filed at least one Form R or Form A for the reporting year; forms are de-duplicated on DOC_CTRL_NUM only;
//   * air = fugitive (5.1) + stack (5.2); water = 5.3; onsite / offsite / total = EPA's ON-SITE RELEASE TOTAL / OFF-SITE RELEASE TOTAL / TOTAL RELEASES columns;
//     land = onsite - air - water (rounding noise of -0.001 lb is set to 0); carcinogen = TOTAL RELEASES of forms whose CARCINOGEN flag is YES;
//     quantities reported in grams (dioxin and dioxin-like compounds, UNIT OF MEASURE = Grams) are converted to pounds (453.59237 g per lb);
//   * a facility sits where its most recent report places it: the FRS point of its FRS ID (ECHO roster) when that record is precise (not a centroid, accuracy <= 100 m),
//     else the TRI point (flagged); tract / place by point in polygon (TIGER 2020), county = tract county or the county name the TRI record publishes, ZCTA = the TRI ZIP;
//   * county rows are a complete grid (a county with no facility is a true 0); tract / place / ZCTA rows exist for units where a TRI facility was ever located.
import path from 'node:path';
import { loadGeo, goodPoint, readPullCache, parseCsv, csvObjects } from './epa-geo.mjs';

export const TRI_URL = (y) => `https://data.epa.gov/efservice/downloads/tri/mv_tri_basic_download/${y}_NE/csv`;
export const TRI_FIRST = 1987;
export const TRI_LAST = 2025;
export const TRI_IDS = Object.freeze({
  nea_env_tri_facilities: 'facilities', nea_env_tri_releases_total: 'total', nea_env_tri_releases_onsite: 'onsite', nea_env_tri_releases_offsite: 'offsite',
  nea_env_tri_releases_air: 'air', nea_env_tri_releases_water: 'water', nea_env_tri_releases_land: 'land', nea_env_tri_releases_carcinogens: 'carcinogen',
});
export const TRI_RATE_ID = 'nea_env_tri_facilities_rate';
const GRAMS_PER_POUND = 453.59237;
const COLS = { fug: '5.1 - FUGITIVE AIR', stack: '5.2 - STACK AIR', water: '5.3 - WATER', onsite: 'ON-SITE RELEASE TOTAL', offsite: 'OFF-SITE RELEASE TOTAL', total: 'TOTAL RELEASES' };
const num = (v) => { const s = (v ?? '').trim(); return s === '' ? 0 : Number(s); };

/** one TRI csv (bytes) -> form records; throws when the header lacks a column the rules need */
export function parseTriCsv(buf) {
  const rows = parseCsv(buf.toString('utf8'));
  const head = rows[0].map((h) => (h.includes('. ') ? h.split('. ').slice(1).join('. ') : h));   // "37. 5.1 - FUGITIVE AIR" -> "5.1 - FUGITIVE AIR"
  const ix = {}; head.forEach((h, i) => { if (!(h in ix)) ix[h] = i; });
  for (const c of ['YEAR', 'TRIFD', 'FRS ID', 'COUNTY', 'ZIP', 'LATITUDE', 'LONGITUDE', 'DOC_CTRL_NUM', 'FORM TYPE', 'CARCINOGEN', 'UNIT OF MEASURE', ...Object.values(COLS)]) if (!(c in ix)) throw new Error('TRI header lacks ' + c);
  const out = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i]; if (r.length < 2) continue;
    const g = (c) => r[ix[c]] ?? '';
    const unit = g('UNIT OF MEASURE').trim(); const k = unit.toLowerCase() === 'grams' ? 1 / GRAMS_PER_POUND : 1;
    out.push({ year: Number(g('YEAR')), trifd: g('TRIFD').trim(), frs: g('FRS ID').trim(), county: g('COUNTY').trim(), zip: g('ZIP').trim(), lat: g('LATITUDE').trim(), lon: g('LONGITUDE').trim(),
      doc: g('DOC_CTRL_NUM').trim(), carc: g('CARCINOGEN').trim().toUpperCase() === 'YES',
      fug: num(g(COLS.fug)) * k, stack: num(g(COLS.stack)) * k, water: num(g(COLS.water)) * k, onsite: num(g(COLS.onsite)) * k, offsite: num(g(COLS.offsite)) * k, total: num(g(COLS.total)) * k });
  }
  return out;
}

/** every cached original TRI csv of the pull -> { forms, files: [{year, bytes, path}] } */
export function loadTriForms() {
  const forms = []; const files = [];
  for (let y = TRI_FIRST; y <= TRI_LAST + 1; y++) {
    const buf = readPullCache(TRI_URL(y)); if (!buf) continue;
    if (!/^\uFEFF?"?1\. YEAR/.test(buf.toString('utf8', 0, 20))) continue;   // an error page / empty year is not a TRI file
    for (const f of parseTriCsv(buf)) forms.push(f);
    files.push({ year: y, bytes: buf.length, name: `tri_basic_${y}_NE.csv`, publisher_url: TRI_URL(y), buf });
  }
  return { forms, files };
}

/** facility-year roll-up (docs de-duplicated) */
export function facilityYears(forms) {
  const out = new Map();
  for (const f of forms) {
    const k = f.trifd + '|' + f.year;
    let d = out.get(k); if (!d) { d = { docs: new Set(), total: 0, onsite: 0, offsite: 0, air: 0, water: 0, land: 0, carcinogen: 0 }; out.set(k, d); }
    if (d.docs.has(f.doc)) continue; d.docs.add(f.doc);
    const air = f.fug + f.stack;
    d.total += f.total; d.onsite += f.onsite; d.offsite += f.offsite; d.air += air; d.water += f.water;
    const land = f.onsite - air - f.water; d.land += land > -0.0015 && land < 0 ? 0 : land;
    if (f.carc) d.carcinogen += f.total;
  }
  return out;
}

/** facility -> geography (rule in the header comment); roster = Map(RegistryID -> { method, acc, lat, lon }) from the ECHO roster snapshot */
export function placeFacilities(forms, roster, geo) {
  const latest = new Map();
  for (const f of forms) { const p = latest.get(f.trifd); if (!p || f.year > p.year) latest.set(f.trifd, f); }   // first record of the most recent reporting year
  const out = new Map(); const flags = {};
  for (const [t, f] of latest) {
    const q = roster.get(f.frs);
    const ok = q === undefined ? true : goodPoint(q.method, q.acc);
    const [lat, lon] = q === undefined || !ok ? [f.lat, f.lon] : [q.lat, q.lon];
    const a = geo.assign({ lat, lon, zip: f.zip, srcCounty: geo.countyByName.get(f.county.toUpperCase()), usePoint: ok });
    out.set(t, { county: a.county, tract: a.tract, zcta: a.zcta, place: a.placeId });
    for (const x of a.flags) flags[x] = (flags[x] || 0) + 1;
  }
  return { fac: out, flags };
}

/** { level -> Map('gid|year' -> { facilities, total, ... }) } and the universe of ids with a row per level */
export function rollUp(fy, fac, geo, years) {
  const levels = { county: new Map(), tract: new Map(), zcta: new Map(), place: new Map() };
  for (const [k, d] of fy) {
    const [t, ys] = [k.slice(0, k.lastIndexOf('|')), Number(k.slice(k.lastIndexOf('|') + 1))];
    const f = fac.get(t); if (!f) continue;
    for (const lv of Object.keys(levels)) {
      const g = f[lv]; if (!g) continue;
      const key = g + '|' + ys; let a = levels[lv].get(key);
      if (!a) { a = { facilities: 0, total: 0, onsite: 0, offsite: 0, air: 0, water: 0, land: 0, carcinogen: 0 }; levels[lv].set(key, a); }
      a.facilities++; for (const m of ['total', 'onsite', 'offsite', 'air', 'water', 'land', 'carcinogen']) a[m] += d[m];
    }
  }
  const universe = { county: new Set(geo.counties.keys()) };
  for (const lv of ['tract', 'zcta', 'place']) universe[lv] = new Set([...levels[lv].keys()].map((k) => k.split('|')[0]));
  return { levels, universe };
}

export const round3 = (x) => Math.round(x * 1000) / 1000;
export { path };
