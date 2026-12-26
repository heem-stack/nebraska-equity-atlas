// Shared engine for the topic-education CCD family: geography assignment (identical to ccd_enrollment.mjs), row builders, size-capped atomic writers, stage timers.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA, readJson, atomicWrite, urbanAll } from './_lib.mjs';

export { DATA, ROOT, readJson, urbanAll };
export const ENT = path.join(DATA, 'education_entities');
fs.mkdirSync(ENT, { recursive: true });
export const EVID = 'C:/Users/meeha/gate-scratch/stat-verify/topic-education/ccd';
export const YEARS = Array.from({ length: 15 }, (_, i) => 2010 + i); // fall year of the school year; 2024 = SY 2024-25
export const period = (y) => `${y}-${String((y + 1) % 100).padStart(2, '0')}`;
export const RACE = { 99: 'all', 1: 'white', 2: 'black', 3: 'hispanic', 4: 'asian', 5: 'aian', 6: 'nhpi', 7: 'multiracial' };
export const RACES = ['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial'];
// labels identical to the existing CCD files (catalog.mjs LETTERS) so one chip set renders for the whole CCD family
export const LABEL = { all: 'All', white: 'White', black: 'Black', hispanic: 'Latino', asian: 'Asian American', aian: 'Native American', nhpi: 'Pacific Islander', multiracial: 'Mixed/other' };
export const SOURCE = 'NCES Common Core of Data (CCD) via the Urban Institute Education Data Portal API';
export const r2 = (x) => Math.round(x * 100) / 100;
export const r4 = (x) => Math.round(x * 10000) / 10000;
export const valid = (v) => v !== null && v !== undefined && typeof v === 'number' && Number.isFinite(v) && v >= 0;

// ---- geography references (same sources and rules as ccd_enrollment.mjs)
const bridge = readJson(path.join(DATA, 'geo_place_bridge.json'));
export const placeByName = new Map(bridge.map((b) => [b.name.trim().toLowerCase(), b]));
export const zipSet = new Set(readJson(path.join(DATA, 'geo_zip_crosswalk.json')).zips.filter((z) => z.status === 'zcta_current').map((z) => z.zip));
export const countyName = new Map(readJson(path.join(DATA, 'geo_crosswalk.json')).filter((r) => r.geography_type === 'county').map((r) => [r.geography_id, String(r.name).replace(/, NE$/, ', Nebraska')]));
const locFile = readJson(path.join(DATA, 'geo_rural_school_locale.json'));
export const localeBySchool = new Map(locFile.schools.map((s) => [s.ncessch, s.locale_by_year]));
export const LOCALE_CODES = locFile.meta.locale_codes;

/** targets a school/LEA record contributes to: [geo, id, name, place_fips|null]; unmatched place/zip counted by the caller */
export function targetsOf(s, tally) {
  const t = [['state', '31', 'Nebraska', null]];
  const cc = String(s.county_code ?? '');
  if (cc.startsWith('31') && cc.length === 5) t.push(['county', cc, countyName.get(cc) ?? cc, null]); else if (tally) tally.county_missing = (tally.county_missing || 0) + 1;
  const pb = placeByName.get(String(s.city_location ?? '').trim().toLowerCase());
  if (pb) t.push(['place', pb.city_id, pb.name, pb.place_fips]); else if (tally) tally.place_unmatched = (tally.place_unmatched || 0) + 1;
  const zip = String(s.zip_location ?? '').slice(0, 5);
  if (zipSet.has(zip)) t.push(['zcta', zip, null, null]); else if (tally) tally.zip_not_zcta = (tally.zip_not_zcta || 0) + 1;
  return t;
}

// ---- unit accumulator
export class Units {
  constructor() { this.m = new Map(); }
  get(geo, id, name, pf) { const k = geo + '|' + id; let u = this.m.get(k); if (!u) { u = { geo, id, name, pf, s: {}, n: {}, bad: {} }; this.m.set(k, u); } return u; }
  all(geo) { return [...this.m.values()].filter((u) => u.geo === geo); }
}
export function add(u, key, v) { if (valid(v)) { u.s[key] = (u.s[key] || 0) + v; u.n[key] = (u.n[key] || 0) + 1; } else u.bad[key] = (u.bad[key] || 0) + 1; }

// ---- row builder
export function geoBase(u, race, year, extra = {}) {
  const b = { geography_id: u.id, ...(u.pf ? { place_fips: u.pf } : {}), geography_level: u.geo, ...(u.name ? { geography_name: u.name } : {}), race_group: race, raceth_label: LABEL[race], year, period: period(year) };
  return Object.assign(b, extra);
}

// ---- writers: collect rows, then write size-capped atomic parts
export const MAXB = 24000000; // decimal bytes: every file <= 25 MB
export function writeParts(dir, stem, rows, { sortKey } = {}) {
  // stem like 'geo_indicators_education_ccd_sex_county'; adds _<y0>_<y1> and _pN when the 24 MB cap is exceeded. Returns [{file, rows, bytes}]
  if (!rows.length) return [];
  // remove stale parts of this stem from an earlier run (pattern requires the year suffix, so the pre-existing staged files are never matched)
  const esc = path.basename(stem).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); const re = new RegExp('^' + esc + '_\\d{4}(_\\d{4})?(_p\\d+)?\\.json$');
  for (const f of fs.readdirSync(dir)) if (re.test(f)) fs.unlinkSync(path.join(dir, f));
  let y0 = Infinity, y1 = -Infinity; for (const r of rows) { if (r.year < y0) y0 = r.year; if (r.year > y1) y1 = r.year; }
  const parts = []; let cur = []; let size = 2;
  for (const r of rows) { const s = JSON.stringify(r); if (size + s.length + 1 > MAXB && cur.length) { parts.push(cur); cur = []; size = 2; } cur.push(s); size += s.length + 1; }
  parts.push(cur);
  const out = [];
  parts.forEach((p, i) => {
    const name = `${stem}_${y0 === y1 ? y0 : y0 + '_' + y1}${parts.length > 1 ? '_p' + (i + 1) : ''}.json`;
    const body = '[' + p.join(',') + ']'; atomicWrite(path.join(dir, name), body);
    out.push({ file: name, rows: p.length, bytes: Buffer.byteLength(body), y0, y1 });
  });
  return out;
}

// ---- stage timer (wall s, cpu s, peak RSS MB, rows/s) appended to the evidence log
const T = [];
export async function stage(name, fn) {
  const t0 = process.hrtime.bigint(), c0 = process.cpuUsage();
  const res = await fn();
  const wall = Number(process.hrtime.bigint() - t0) / 1e9; const c = process.cpuUsage(c0); const cpu = (c.user + c.system) / 1e6;
  const rows = typeof res === 'number' ? res : (res?.rows ?? null);
  const rec = { stage: name, wall_s: +wall.toFixed(2), cpu_s: +cpu.toFixed(2), peak_rss_mb: Math.round(process.resourceUsage().maxRSS / 1024), rows, rows_per_s: rows ? Math.round(rows / wall) : null, ts: new Date().toISOString() };
  T.push(rec); fs.appendFileSync(path.join(EVID, 'timings.jsonl'), JSON.stringify(rec) + '\n'); console.log(JSON.stringify(rec));
  return res;
}
