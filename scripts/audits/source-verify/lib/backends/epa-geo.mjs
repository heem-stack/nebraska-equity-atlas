// source-verify / lib / backends / epa-geo.mjs   (Wave 2B, EPA: shared origin readers and the geography rule of the EPA facility series)
// Everything here parses ORIGINAL official files as DATA (never executes or imports them):
//   * Census TIGER/Line 2020 Nebraska tract and place shapefiles (zip: .shp + .dbf), point-in-polygon by the even-odd rule over every ring of a shape,
//   * ECHO facility roster downloads (csv), TRI Basic Data File csv, Cleanups in My Community feature-service pages,
//   * the documented coordinate-precision rule of the series (README_epa_facilities.md): a point is used for a tract / place only when it is not a state, county,
//     ZIP or place-name centroid AND the stated accuracy is at most 100 m; ZCTA = the facility ZIP code when the site serves that ZCTA; county = the tract's county
//     when the point is usable, otherwise the county the record itself publishes.
// Only geography REFERENCES (which tract / ZCTA / place ids the site serves, the place-name bridge) are read from public/data.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { zipIndex, zipRead } from './wave2b-common.mjs';
import { PUBLIC_DATA } from '../paths.mjs';

export const EPA_SCRATCH = process.env.EPA_SCRATCH || 'C:/Users/meeha/gate-scratch/stat-verify/topic-environment';   // the pull's own raw-response folder (original bytes, key-free)
export const EPA_PULL_CACHE = path.join(EPA_SCRATCH, 'cache');
export const NE_BBOX = Object.freeze({ minLon: -104.06, minLat: 39.99, maxLon: -95.30, maxLat: 43.01 });
export const POOR_METHODS = new Set(['state centroid', 'county centroid', 'zip code centroid', 'zip code-centroid', 'place name centroid', 'unknown', '']);
export const MAX_ACCURACY_M = 100;

const stripBom = (t) => t.replace(/^\uFEFF/, '');

/** full RFC-4180 csv text -> array of string arrays (quoted fields may hold commas, doubled quotes and line breaks) */
export function parseCsv(text) {
  const t = stripBom(text); const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { if (cur.endsWith('\r')) cur = cur.slice(0, -1); row.push(cur); cur = ''; if (row.length > 1 || row[0] !== '') rows.push(row); row = []; }
    else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows;
}
/** csv text -> array of objects keyed by the header */
export function csvObjects(text) {
  const rows = parseCsv(text); const h = rows[0]; const out = [];
  for (let i = 1; i < rows.length; i++) { const o = {}; for (let j = 0; j < h.length; j++) o[h[j]] = rows[i][j] ?? ''; out.push(o); }
  return out;
}

/** python urllib quote_plus compatible (the pull's cache key is the sha1 of the key-free, query-sorted request; its files are named by that hash) */
const qp = (s) => encodeURIComponent(s).replace(/%20/g, '+').replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
export function pullIdent(url) {
  const u = new URL(url);
  const q = [...u.searchParams.entries()].filter(([k]) => k !== 'key' && k !== 'api_key').sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  return `${u.protocol}//${u.host}${u.pathname}?${q.map(([k, v]) => `${qp(k)}=${qp(v)}`).join('&')}`;
}
export const pullCachePath = (url) => path.join(EPA_PULL_CACHE, crypto.createHash('sha1').update(pullIdent(url)).digest('hex') + '.bin');
export const readPullCache = (url) => { const p = pullCachePath(url); return fs.existsSync(p) ? fs.readFileSync(p) : null; };

// ---------- shapefile (polygon) + dbf reader ----------
function readDbf(buf, idField) {
  const nrec = buf.readUInt32LE(4), hlen = buf.readUInt16LE(8), rlen = buf.readUInt16LE(10);
  const fields = []; let off = 32;
  while (buf[off] !== 0x0d) { const name = buf.toString('latin1', off, off + 11).split('\0')[0]; fields.push({ name, len: buf[off + 16] }); off += 32; }
  const ix = fields.findIndex((f) => f.name === idField); if (ix < 0) throw new Error('dbf lacks field ' + idField);
  let skip = 1; for (let k = 0; k < ix; k++) skip += fields[k].len;
  const out = [];
  for (let i = 0; i < nrec; i++) { const p = hlen + i * rlen; out.push(buf.toString('latin1', p + skip, p + skip + fields[ix].len).trim()); }
  return out;
}
function readShp(buf) {
  const polys = []; let pos = 100;
  while (pos + 8 <= buf.length) {
    const clen = buf.readUInt32BE(pos + 4) * 2; const b = pos + 8; pos = b + clen;
    const st = buf.readUInt32LE(b);
    if (st === 0) { polys.push(null); continue; }
    if (st !== 5) throw new Error('unexpected shape type ' + st);
    const nparts = buf.readUInt32LE(b + 36), npts = buf.readUInt32LE(b + 40);
    const parts = []; for (let k = 0; k < nparts; k++) parts.push(buf.readUInt32LE(b + 44 + 4 * k)); parts.push(npts);
    const pb = b + 44 + 4 * nparts; const rings = [];
    for (let k = 0; k < nparts; k++) { const ring = []; for (let j = parts[k]; j < parts[k + 1]; j++) ring.push([buf.readDoubleLE(pb + 16 * j), buf.readDoubleLE(pb + 16 * j + 8)]); rings.push(ring); }
    polys.push(rings);
  }
  return polys;
}
/** { GEOID -> rings } of a TIGER polygon zip */
export function readTigerZip(zipFile, idField = 'GEOID') {
  const idx = zipIndex(zipFile); const names = [...idx.entries.keys()];
  const shpN = names.find((n) => n.toLowerCase().endsWith('.shp')), dbfN = names.find((n) => n.toLowerCase().endsWith('.dbf'));
  if (!shpN || !dbfN) throw new Error('shapefile members missing in ' + zipFile);
  const ids = readDbf(zipRead(idx, idx.entries.get(dbfN)), idField); const polys = readShp(zipRead(idx, idx.entries.get(shpN)));
  if (ids.length !== polys.length) throw new Error('dbf/shp record counts differ in ' + zipFile);
  const out = new Map(); ids.forEach((id, i) => { if (polys[i]) out.set(id, polys[i]); });
  return out;
}

export class PolyIndex {
  constructor(polys, cell = 0.25) {
    this.cell = cell; this.shapes = new Map(); this.grid = new Map();
    for (const [pid, rings] of polys) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const r of rings) for (const [x, y] of r) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      this.shapes.set(pid, { bb: [x0, y0, x1, y1], rings });
      for (let gx = Math.floor(x0 / cell); gx <= Math.floor(x1 / cell); gx++) for (let gy = Math.floor(y0 / cell); gy <= Math.floor(y1 / cell); gy++) { const k = gx + ',' + gy; (this.grid.get(k) ?? this.grid.set(k, []).get(k)).push(pid); }
    }
  }
  static inside(x, y, rings) {   // even-odd rule across all rings (outer boundaries and holes of one shape)
    let c = false;
    for (const ring of rings) { const n = ring.length; for (let i = 0, j = n - 1; i < n; j = i++) { const [xi, yi] = ring[i], [xj, yj] = ring[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } }
    return c;
  }
  /** id of the polygon containing (x = lon, y = lat); the lowest id wins an edge tie (deterministic) */
  find(x, y) {
    let best = null;
    for (const pid of this.grid.get(Math.floor(x / this.cell) + ',' + Math.floor(y / this.cell)) ?? []) {
      const { bb, rings } = this.shapes.get(pid);
      if (bb[0] <= x && x <= bb[2] && bb[1] <= y && y <= bb[3] && PolyIndex.inside(x, y, rings) && (best === null || pid < best)) best = pid;
    }
    return best;
  }
}

/** the documented coordinate-precision rule */
export function goodPoint(method, accuracy) {
  if (POOR_METHODS.has((method || '').trim().toLowerCase())) return false;
  const a = Number((accuracy ?? '').toString().trim()); if ((accuracy ?? '').toString().trim() === '' || !Number.isFinite(a)) return false;
  return a <= MAX_ACCURACY_M;
}
export function validPoint(lat, lon) {
  const la = Number(lat), lo = Number(lon); if (String(lat ?? '').trim() === '' || String(lon ?? '').trim() === '' || !Number.isFinite(la) || !Number.isFinite(lo)) return null;
  return la >= NE_BBOX.minLat && la <= NE_BBOX.maxLat && lo >= NE_BBOX.minLon && lo <= NE_BBOX.maxLon ? [lo, la] : null;
}

const refJson = (n) => JSON.parse(stripBom(fs.readFileSync(path.join(PUBLIC_DATA, n), 'utf8')));
export const TIGER_DIR = process.env.EPA_TIGER_DIR || path.join(EPA_SCRATCH, 'tiger');
export const TRACT_ZIP = path.join(TIGER_DIR, 'tl_2020_31_tract.zip');
export const PLACE_ZIP = path.join(TIGER_DIR, 'tl_2020_31_place.zip');

let GEO = null;
/** the geography of the series: tract / place polygons (TIGER 2020, original), the served-id references from public/data */
export function loadGeo() {
  if (GEO) return GEO;
  const cw = refJson('geo_crosswalk.json'); const br = refJson('geo_place_bridge.json');
  const counties = new Map(cw.filter((x) => x.geography_type === 'county').map((x) => [x.geography_id, x.name]));
  const g = {
    counties, countyByName: new Map([...counties].map(([k, v]) => [v.replace(' County, NE', '').toUpperCase(), k])),
    zctaIds: new Set(cw.filter((x) => x.geography_type === 'zcta').map((x) => x.geography_id)),
    tractIds: new Set(cw.filter((x) => x.geography_type === 'tract').map((x) => x.geography_id)),
    placeByFips: new Map(br.map((b) => [b.place_fips, b])), placeName: new Map(br.map((b) => [b.city_id, b.name])),
    tr: new PolyIndex(readTigerZip(TRACT_ZIP)), pl: new PolyIndex(readTigerZip(PLACE_ZIP)),
  };
  g.zctaFromZip = (z) => { const s = String(z ?? '').trim().slice(0, 5); return g.zctaIds.has(s) ? s : null; };
  g.assign = ({ lat, lon, zip, srcCounty, usePoint = true }) => {
    const flags = []; let pt = validPoint(lat, lon); let tract = null, place = null;
    if (!usePoint) { pt = null; flags.push('coordinate_precision_too_low_for_tract_place'); }
    if (pt) { tract = g.tr.find(pt[0], pt[1]); place = g.pl.find(pt[0], pt[1]); if (tract === null) flags.push('point_outside_ne_tracts'); }
    else if (usePoint) flags.push('no_valid_coordinates');
    let county = tract ? tract.slice(0, 5) : null;
    if (county === null && srcCounty && g.counties.has(srcCounty)) { county = srcCounty; flags.push('county_from_source_field'); }
    let pid = null, pf = place;
    if (place) { const b = g.placeByFips.get(place); pid = b ? b.city_id : null; if (!b) flags.push('place_not_in_bridge'); }
    const tractOk = tract && g.tractIds.has(tract) ? tract : null;
    return { tract: tractOk, county, placeFips: pf, placeId: pid, zcta: g.zctaFromZip(zip), flags };
  };
  return (GEO = g);
}

// ---------- ECHO roster snapshot (the original get_download csv saved by the pull on its snapshot date) ----------
export const ECHO_RAW_DIR = path.join(EPA_SCRATCH, 'raw');
export function echoSnapshotFile(kind = 'roster') {
  const pre = kind === 'roster' ? 'echo_ne_roster_' : 'echo_ne_cwa_';
  const c = fs.readdirSync(ECHO_RAW_DIR).filter((f) => f.startsWith(pre) && f.endsWith('.csv')).sort();
  if (!c.length) throw new Error('no ECHO ' + kind + ' snapshot in ' + ECHO_RAW_DIR);
  return path.join(ECHO_RAW_DIR, c[c.length - 1]);
}
export function loadEchoCsv(kind = 'roster') {
  const f = echoSnapshotFile(kind); const buf = fs.readFileSync(f);
  return { file: f, snapshot: /_(\d{4}-\d{2}-\d{2})\.csv$/.exec(f)[1], rows: csvObjects(buf.toString('utf8')), size: buf.length };
}
/** Map(RegistryID -> { method, acc, lat, lon }) of the roster */
export function rosterQuality(rows) {
  const m = new Map();
  for (const r of rows) m.set(r.RegistryID, { method: r.FacCollectionMethod, acc: r.FacAccuracyMeters, lat: r.FacLat, lon: r.FacLong });
  return m;
}
