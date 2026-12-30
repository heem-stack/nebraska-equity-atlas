// source-verify / lib / backends / epa-ucmr.mjs   (Wave 2B, EPA: Unregulated Contaminant Monitoring Rule cycles 3, 4 and 5, Nebraska)
// Origin: the ORIGINAL EPA occurrence-data zips by state (https://www.epa.gov/dwucmr/occurrence-data-unregulated-contaminant-monitoring-rule): members UCMR<n>_All_MA_WY.txt (tab
// separated, one row per analytical result; Nebraska systems have a PWSID starting NE) and UCMR<n>_ZIPCodes.txt (PWSID -> ZIP codes served), read in place. The Nebraska rows are copied
// once into a compact cache that records the zip fingerprint.
// Rules (pull_water_ucmr34.py / pull_water_ucmr5.py headers):
//   * a system is TESTED when it has any result row; a DETECTION is AnalyticalResultsSign '=';
//   * UCMR 3 (served year 2015): any detection, PFAS (PFOA PFOS PFNA PFHxS PFHpA PFBS), hexavalent chromium ('chromium-6'), manganese; UCMR 4 (2020): any detection, cyanotoxins
//     (cylindrospermopsin, total microcystins, anatoxin-a), manganese; UCMR 5 (2025): any PFAS detected (every contaminant except lithium), PFOA / PFOS single results above 4 ng/L (value in
//     ug/L x 1000), PFOA / PFOS sampling-point mean above 4 ng/L (non-detects as 0), PFHxS / PFNA / HFPO-DA single results above 10 ng/L, highest PFOS (ng/L) and lithium (ug/L) detections;
//   * counties = the SDWIS county-served table of the same site series (epa-water.mjs derive().cnty); ZCTAs = the cycle's ZIP list entries the site serves as ZCTA;
//     a system counts in every county / ZIP it serves; a geography with no tested system has no row.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { zipIndex, zipStream, fingerprint } from './wave2b-common.mjs';

export const UCMR_ZIPS = {
  3: process.env.UCMR3_ZIP || 'C:/Users/meeha/gate-scratch/source-cache/epa-ucmr/ucmr3/ucmr3-occurrence-data-by-state.zip',
  4: process.env.UCMR4_ZIP || 'C:/Users/meeha/gate-scratch/source-cache/epa-ucmr/ucmr4/ucmr4-occurrence-data-by-state.zip',
  5: process.env.UCMR5_ZIP || 'C:/Users/meeha/gate-scratch/stat-verify/topic-environment/water/ucmr5/ucmr5-by-state.zip',
};
export const UCMR_URLS = { 3: 'https://www.epa.gov/system/files/other-files/2024-04/ucmr3-occurrence-data-by-state.zip', 4: 'https://www.epa.gov/system/files/other-files/2024-04/ucmr4-occurrence-data-by-state.zip', 5: 'https://www.epa.gov/system/files/other-files/2023-08/ucmr5-occurrence-data-by-state.zip' };
export const UCMR_CACHE = process.env.EPA_UCMR_CACHE || 'C:/Users/meeha/gate-scratch/source-verify/w2b-epa/ucmr-ne.json';
export const UCMR_ID_RX = /^nea_env_water_ucmr[345]_/;
const CYC = { 3: { year: 2015, pfas: ['PFOA', 'PFOS', 'PFNA', 'PFHxS', 'PFHpA', 'PFBS'], special: { cr6: ['chromium-6'], mn: ['manganese'] } }, 4: { year: 2020, pfas: [], special: { cyano: ['cylindrospermopsin', 'total microcystins', 'anatoxin-a'], mn: ['manganese'] } } };
const MCL = { PFOA: 4.0, PFOS: 4.0, PFHxS: 10.0, PFNA: 10.0, 'HFPO-DA': 10.0 };

async function readTsv(idx, member, filterNE) {
  const ent = idx.entries.get(member); if (!ent) throw new Error('zip lacks ' + member);
  const rl = readline.createInterface({ input: zipStream(idx, ent).setEncoding('latin1'), crlfDelay: Infinity });
  let head = null; const rows = [];
  for await (const line of rl) { if (head === null) { head = line.replace(/^\uFEFF/, '').split('\t'); continue; } if (filterNE && !line.startsWith('NE')) continue; const f = line.split('\t'); const o = {}; for (let i = 0; i < head.length; i++) o[head[i]] = f[i] ?? ''; rows.push(o); }
  return rows;
}
export async function buildUcmrCache({ out = UCMR_CACHE, log = () => {} } = {}) {
  const res = { cycles: {} };
  for (const c of [3, 4, 5]) {
    const f = UCMR_ZIPS[c]; const idx = zipIndex(f); const fp = fingerprint(f);
    const keep = ['PWSID', 'FacilityID', 'SamplePointID', 'Contaminant', 'AnalyticalResultsSign', 'AnalyticalResultValue'];
    const all = await readTsv(idx, `UCMR${c}_All_MA_WY.txt`, true); const zips = await readTsv(idx, `UCMR${c}_ZIPCodes.txt`, true);
    res.cycles[c] = { zip: path.basename(f), size: fp.size, sha256: fp.sha256, results: all.map((r) => keep.map((k) => r[k])), zips: zips.map((r) => [r.PWSID, r.ZIPCODE]) };
    log(`ucmr${c}: ${all.length} Nebraska result rows, ${zips.length} zip rows`);
  }
  fs.writeFileSync(out, JSON.stringify(res)); return res;
}
export const loadUcmrCache = () => JSON.parse(fs.readFileSync(UCMR_CACHE, 'utf8'));

/** UCMR 3 / 4 statistics -> Map(pwsid -> flags) */
function stats34(results, cfg) {
  const S = new Map();
  for (const [pw, , , con, sign] of results) {
    const s = S.get(pw) ?? S.set(pw, {}).get(pw); s.tested = true;
    if (sign !== '=') continue; s.any = true;
    if (cfg.pfas.includes(con)) s.pfas = true;
    for (const [k, names] of Object.entries(cfg.special)) if (names.includes(con)) s[k] = true;
  }
  return S;
}
function stats5(results) {
  const S = new Map();
  for (const [pw, fac, pt, con, sign, val] of results) {
    const s = S.get(pw) ?? S.set(pw, { any_pfas: false, single: false, mean: false, other: false, max: new Map(), li: null, pts: new Map() }).get(pw);
    const det = sign === '='; const v = det && val !== '' ? parseFloat(val) * 1000 : 0;
    if (con === 'lithium') { if (det) { const lv = parseFloat(val); s.li = s.li === null ? lv : Math.max(s.li, lv); } continue; }
    if (det) { s.any_pfas = true; s.max.set(con, Math.max(s.max.get(con) ?? 0, v)); }
    if (con in MCL) {
      const k = fac + '|' + pt; const p = s.pts.get(k) ?? s.pts.set(k, new Map()).get(k); (p.get(con) ?? p.set(con, []).get(con)).push(v);
      if (det && v > MCL[con]) { if (con === 'PFOA' || con === 'PFOS') s.single = true; else s.other = true; }
    }
  }
  for (const s of S.values()) for (const d of s.pts.values()) for (const c of ['PFOA', 'PFOS']) { const vals = d.get(c); if (vals && vals.reduce((a, b) => a + b, 0) / vals.length > MCL[c]) s.mean = true; }
  return S;
}

/** derived values: Map('<id>|<level>|<gid>' -> number) for every UCMR series; cnty = Map(pwsid -> county ids); zctaIds = the site's ZCTA ids */
export function deriveUcmr(cache, cnty, zctaIds) {
  const out = new Map(); const set = (id, lv, g, v) => out.set(`${id}|${lv}|${g}`, v);
  const zmapOf = (zips) => { const m = new Map(); for (const [pw, z] of zips) { const zz = z.trim(); if (zctaIds.has(zz)) (m.get(pw) ?? m.set(pw, new Set()).get(pw)).add(zz); } return new Map([...m].map(([k, v]) => [k, [...v].sort()])); };
  for (const c of [3, 4]) {
    const cfg = CYC[c]; const S = stats34(cache.cycles[c].results, cfg); const keys = ['tested', 'any', ...(cfg.pfas.length ? ['pfas'] : []), ...Object.keys(cfg.special)];
    for (const [lv, geoOf] of [['county', cnty], ['zcta', zmapOf(cache.cycles[c].zips)]]) {
      const G = new Map();
      for (const [pw, s] of S) for (const g of geoOf.get(pw) || []) { const a = G.get(g) ?? G.set(g, {}).get(g); for (const k of keys) a[k] = (a[k] || 0) + (s[k] ? 1 : 0); }
      for (const [g, a] of G) for (const k of keys) set(`nea_env_water_ucmr${c}_${k === 'tested' ? 'systems_tested' : k + '_detect_systems'}`, lv, g, a[k] || 0);
    }
  }
  const S5 = stats5(cache.cycles[5].results);
  for (const [lv, geoOf] of [['county', cnty], ['zcta', zmapOf(cache.cycles[5].zips)]]) {
    const G = new Map(); const mx = new Map();
    for (const [pw, s] of S5) for (const g of geoOf.get(pw) || []) {
      const a = G.get(g) ?? G.set(g, { tested: 0, any: 0, single: 0, mean: 0, other: 0 }).get(g); a.tested++; a.any += s.any_pfas ? 1 : 0; a.single += s.single ? 1 : 0; a.mean += s.mean ? 1 : 0; a.other += s.other ? 1 : 0;
      const m = mx.get(g) ?? mx.set(g, {}).get(g);
      for (const c of ['PFOA', 'PFOS']) if (s.max.has(c)) m[c] = Math.max(m[c] ?? 0, s.max.get(c));
      if (s.li !== null) m.li = Math.max(m.li ?? 0, s.li);
    }
    for (const [g, a] of G) {
      set('nea_env_water_ucmr5_systems_tested', lv, g, a.tested); set('nea_env_water_ucmr5_pfas_detect_systems', lv, g, a.any); set('nea_env_water_ucmr5_pfoa_pfos_single_over', lv, g, a.single);
      set('nea_env_water_ucmr5_pfoa_pfos_mean_over', lv, g, a.mean); set('nea_env_water_ucmr5_other_pfas_over', lv, g, a.other); set('nea_env_water_ucmr5_pfas_detect_share', lv, g, (100 * a.any) / a.tested);
      const m = mx.get(g); if ('PFOS' in m) set('nea_env_water_ucmr5_pfos_max', lv, g, m.PFOS); if ('PFOA' in m) set('nea_env_water_ucmr5_pfoa_max', lv, g, m.PFOA); if ('li' in m) set('nea_env_water_ucmr5_lithium_max', lv, g, m.li);
    }
  }
  return out;
}
