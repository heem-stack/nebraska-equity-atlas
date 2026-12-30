// source-verify / lib / backends / misc-noaa.mjs   (Wave 2B: NOAA NCEI nClimDiv county climate + Storm Events Database, Nebraska)
// Re-derives the served cells from the ORIGINAL NCEI files, independently of the pull generator (scripts/data-pull/environment/pull_noaa.py):
//   * nClimDiv county files https://www.ncei.noaa.gov/pub/data/cirs/climdiv/climdiv-<element>cy-v1.0.0-<YYYYMMDD> (fixed width: state code 25 = Nebraska, county FIPS, element code, year, 12 monthly
//     values; -99.9 / -9.99 missing). tmpccy = element 02 (mean temperature), pcpncy 01 (precipitation), tmaxcy 27, cddccy 26, hddccy 25. Annual temperature = mean of the 12 months,
//     precipitation and degree days = sum of the 12 months, summer maximum = mean of June to August; a year with a missing month in the used set carries no value.
//   * Storm Events details files https://www.ncei.noaa.gov/pub/data/swdi/stormevents/csvfiles/StormEvents_details-ftp_v1.0_d<year>_c<compiled>.csv.gz (the latest compile per year):
//     Nebraska rows (STATE_FIPS 31) of county type (CZ_TYPE C; NWS zone events carry no county), one row per EVENT_ID, year = YEAR, county = 31 + CZ_FIPS. Counts: Tornado; Hail;
//     Thunderstorm Wind (legacy name Tstm Wind); Flood + Flash Flood. Casualties = DEATHS_DIRECT + INJURIES_DIRECT over all event types; damage = DAMAGE_PROPERTY + DAMAGE_CROPS (a number with the
//     suffix K, M or B; blank = 0) over all event types. A county-year with no row has a true 0 (the database is a list of reported events).
// The originals are read in place from the raw-response cache of the pull (byte copies of the NCEI files, checked against the publisher size and Last-Modified); per-year compact caches of the RAW
// values derived here are kept under w2b-misc/ with the fingerprint of every source file inside, so an offline rerun does not rescan the files.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { cachedGet } from '../cache.mjs';
import { csvSplit, fingerprint } from './wave2b-common.mjs';
import { atomicWrite } from '../paths.mjs';

export const SYSTEM = 'fema-noaa';
export const NOAA_ID_RX = /^nea_env_(climate_|storm_)/;
export const CL = 'https://www.ncei.noaa.gov/pub/data/cirs/climdiv/';
export const SE = 'https://www.ncei.noaa.gov/pub/data/swdi/stormevents/csvfiles/';
export const RAW_DIRS = [process.env.MISC_NOAA_DIR, 'C:/Users/meeha/gate-scratch/source-files/fema-noaa', 'C:/Users/meeha/gate-scratch/stat-verify/topic-environment/cache'].filter(Boolean);
export const CACHE_DIR = process.env.MISC_CACHE_DIR || 'C:/Users/meeha/gate-scratch/source-verify/w2b-misc';
const ELEM = { tmpccy: '02', pcpncy: '01', tmaxcy: '27', cddccy: '26', hddccy: '25' };
const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex');

/** the pull's raw-response cache names a file by sha1 of its key-free URL ('?' + sorted query); a plain copy by its own name is also accepted */
export function localFor(url) {
  const name = url.replace(/.*\//, '');
  for (const d of RAW_DIRS) {
    const plain = path.join(d, name); if (fs.existsSync(plain)) return plain;
    const h = path.join(d, sha1(url + '?') + '.bin'); if (fs.existsSync(h)) return h;
  }
  return null;
}

export function parseListing(html) {
  const names = [...new Set([...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]))];
  const clim = {}; for (const n of names) { const m = /^climdiv-([a-z]{6})-v1\.0\.0-(\d{8})$/.exec(n); if (m && ELEM[m[1]] && (!clim[m[1]] || n > clim[m[1]])) clim[m[1]] = n; }
  const best = {}; for (const n of names) { const m = /^StormEvents_details-ftp_v1\.0_d(\d{4})_c(\d{8})\.csv\.gz$/.exec(n); if (m && (!best[m[1]] || n > best[m[1]])) best[m[1]] = n; }
  return { clim, best };
}

/** records of a csv text, a quoted field may hold line breaks (event narratives): lines are joined while the quote count is odd */
export function* csvRecords(text) {
  let pos = 0; const n = text.length; let acc = null;
  while (pos < n) {
    let e = text.indexOf('\n', pos); if (e < 0) e = n;
    let line = text.slice(pos, e); pos = e + 1; if (line.endsWith('\r')) line = line.slice(0, -1);
    const cur = acc === null ? line : acc + '\n' + line;
    let q = 0; for (let p = cur.indexOf('"'); p >= 0; p = cur.indexOf('"', p + 1)) q++;
    if (q % 2) { acc = cur; continue; }
    acc = null; if (cur) yield cur;
  }
}
const money = (s) => { s = (s || '').trim(); if (!s) return 0; const m = /^([\d.]+)([KMB]?)$/.exec(s); return m ? Number(m[1]) * { '': 1, K: 1e3, M: 1e6, B: 1e9 }[m[2]] : 0; };

/** Nebraska rows of one nClimDiv county file -> { 'gid|year': number[12] } */
export function parseClimdiv(text, element) {
  const code = ELEM[element]; const out = {};
  for (const ln of text.split(/\r?\n/)) {
    if (ln.slice(0, 2) !== '25' || ln.slice(5, 7) !== code) continue;
    const v = ln.slice(11).trim().split(/\s+/).map(Number); if (v.length !== 12) continue;
    out[`31${ln.slice(2, 5)}|${Number(ln.slice(7, 11))}`] = v;
  }
  return out;
}
/** Storm Events details text -> adds to agg (Map 'gid|year' -> [tornado, hail, wind, flood, casualties, damage]); seen = EVENT_IDs already counted */
export function aggStorm(text, agg, seen, stats) {
  const it = csvRecords(text); const head = it.next().value; if (!head) return;
  const h = csvSplit(head); const ix = Object.fromEntries(h.map((c, i) => [c.trim(), i]));
  for (const c of ['STATE_FIPS', 'CZ_TYPE', 'CZ_FIPS', 'EVENT_ID', 'YEAR', 'EVENT_TYPE', 'DEATHS_DIRECT', 'INJURIES_DIRECT', 'DAMAGE_PROPERTY', 'DAMAGE_CROPS']) if (!(c in ix)) throw new Error('Storm Events header lacks ' + c);
  for (const rec of it) {
    if (!rec.includes('NEBRASKA')) continue;
    const f = csvSplit(rec); if (f[ix.STATE_FIPS] !== '31') continue;
    if (f[ix.CZ_TYPE] !== 'C') { stats.zone++; continue; }
    const id = f[ix.EVENT_ID]; if (seen.has(id)) { stats.dup++; continue; } seen.add(id);
    const k = `31${f[ix.CZ_FIPS].padStart(3, '0')}|${Number(f[ix.YEAR])}`;
    const a = agg.get(k) ?? agg.set(k, [0, 0, 0, 0, 0, 0]).get(k); const et = f[ix.EVENT_TYPE];
    if (et === 'Tornado') a[0]++; else if (et === 'Hail') a[1]++; else if (et === 'Thunderstorm Wind' || et === 'Tstm Wind') a[2]++; else if (et === 'Flood' || et === 'Flash Flood') a[3]++;
    a[4] += Number(f[ix.DEATHS_DIRECT] || 0) + Number(f[ix.INJURIES_DIRECT] || 0);
    a[5] += money(f[ix.DAMAGE_PROPERTY]) + money(f[ix.DAMAGE_CROPS]);
    stats.rows++;
  }
}

export function makeNoaa({ rec, log }) {
  const memo = {}; const prov = { files: [] };
  async function listings() {
    if (memo.l) return memo.l;
    const a = await cachedGet({ source: 'ncei-listing', vintage: 'climdiv', url: CL, parse: 'text', gapMs: 600 });
    const b = await cachedGet({ source: 'ncei-listing', vintage: 'stormevents', url: SE, parse: 'text', gapMs: 600 });
    if (a.status !== 'ok' || b.status !== 'ok') return (memo.l = { status: a.status === 'missing' || b.status === 'missing' ? 'missing' : 'nf' });
    rec.noteOrigin(SYSTEM, 'NCEI nClimDiv directory listing', 'climdiv', a.fetched_at, a.from); rec.noteOrigin(SYSTEM, 'NCEI Storm Events directory listing', 'stormevents', b.fetched_at, b.from);
    return (memo.l = { status: 'ok', clim: parseListing(a.body).clim, best: parseListing(b.body).best, listingFetched: [a.fetched_at, b.fetched_at] });
  }
  /** the compact derived caches; rebuilt only when a source file fingerprint changed (heavy: run under the machine lock) */
  async function build(kind) {
    if (memo[kind]) return memo[kind];
    const L = await listings(); if (L.status !== 'ok') return (memo[kind] = L);
    const files = kind === 'climate' ? Object.entries(L.clim).sort().map(([e, n]) => ({ element: e, name: n, url: CL + n })) : Object.entries(L.best).filter(([y]) => Number(y) >= 1990).sort().map(([y, n]) => ({ year: y, name: n, url: SE + n }));
    const located = files.map((f) => ({ ...f, file: localFor(f.url) }));
    const lacking = located.filter((f) => !f.file); if (lacking.length) return (memo[kind] = { status: 'nofile', lacking: lacking.map((f) => f.name) });
    const fps = located.map((f) => ({ name: f.name, url: f.url, ...fingerprint(f.file) }));
    const cf = path.join(CACHE_DIR, `noaa-${kind}.json`);
    try { const c = JSON.parse(fs.readFileSync(cf, 'utf8')); if (JSON.stringify(c.files) === JSON.stringify(fps)) { prov.files.push(...fps); return (memo[kind] = { status: 'ok', ...c }); } } catch { /* rebuild */ }
    log(`misc-noaa: building ${kind} cache from ${located.length} files`);
    let data, stats = null;
    if (kind === 'climate') {
      data = {}; for (const f of located) data[f.element] = parseClimdiv(fs.readFileSync(f.file).toString('latin1'), f.element);
    } else {
      const agg = new Map(); const seen = new Set(); stats = { rows: 0, zone: 0, dup: 0 };
      for (const f of located) { aggStorm(zlib.gunzipSync(fs.readFileSync(f.file)).toString('latin1'), agg, seen, stats); }
      data = Object.fromEntries([...agg.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)));
    }
    const years = kind === 'storm' ? located.map((f) => Number(f.year)) : null;
    atomicWrite(cf, JSON.stringify({ built: 'raw values derived from the original NCEI files', files: fps, years, stats, data }));
    prov.files.push(...fps);
    return (memo[kind] = { status: 'ok', files: fps, years, stats, data });
  }
  return { build, listings, prov };
}

const bad = (s) => (s.status === 'missing' ? { unver: 'cache_miss_offline' } : s.status === 'nofile' ? { unver: 'bulk_file_not_api' } : { unver: 'origin_not_published' });
const CLIM = { nea_env_climate_temp_annual: ['tmpccy', (v) => v.reduce((a, b) => a + b, 0) / 12, 'mean_of_12_months'], nea_env_climate_precip_annual: ['pcpncy', (v) => v.reduce((a, b) => a + b, 0), 'sum_of_12_months'], nea_env_climate_summer_tmax: ['tmaxcy', (v) => (v[5] + v[6] + v[7]) / 3, 'mean_of_jun_aug'], nea_env_climate_cooling_degree_days: ['cddccy', (v) => v.reduce((a, b) => a + b, 0), 'sum_of_12_months'], nea_env_climate_heating_degree_days: ['hddccy', (v) => v.reduce((a, b) => a + b, 0), 'sum_of_12_months'] };
const STORM = { nea_env_storm_tornadoes: 0, nea_env_storm_hail: 1, nea_env_storm_wind: 2, nea_env_storm_floods: 3, nea_env_storm_casualties: 4, nea_env_storm_damage: 5 };

export async function deriveNoaaCell({ r, src }) {
  if (r.level !== 'county') return { unver: 'no_origin_rule_for_cell' };
  if (CLIM[r.id]) {
    const [el, fn, tr] = CLIM[r.id]; const c = await src.build('climate'); if (c.status !== 'ok') return bad(c);
    const v = c.data[el]?.[`${r.gid}|${r.year}`]; const request = `NCEI nClimDiv ${c.files.find((f) => f.name.includes(`-${el}-`))?.name}: Nebraska county ${r.gid}, year ${r.year}`;
    const miss = el === 'pcpncy' ? -9.99 : -99.9; const used = el === 'tmaxcy' && v ? [v[5], v[6], v[7]] : v;
    if (!v || used.some((x) => x <= miss + 0.001 || x < -90)) return { origin: { found: false, value: null }, request, why: !v ? 'no_row_in_climdiv_file' : 'missing_month_in_origin' };
    return { origin: { found: true, value: fn(v), directlyPublished: false, transform: tr, suppressByRule: null }, request };
  }
  if (r.id in STORM) {
    const c = await src.build('storm'); if (c.status !== 'ok') return bad(c);
    if (!c.years.includes(Number(r.year))) return { unver: 'origin_not_published' };
    const a = c.data[`${r.gid}|${r.year}`]; const k = STORM[r.id];
    const v = a ? a[k] : 0;
    return { origin: { found: true, value: k === 5 ? Math.round(v * 100) / 100 : v, directlyPublished: false, transform: k === 5 ? 'sum_of_event_damage' : 'count_of_event_records', suppressByRule: null }, request: `NCEI Storm Events details d${r.year}: county-type rows, county ${r.gid}${a ? '' : ' (no reported event: 0)'}` };
  }
  return { unver: 'no_origin_rule_for_cell' };
}
