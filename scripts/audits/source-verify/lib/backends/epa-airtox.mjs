// source-verify / lib / backends / epa-airtox.mjs   (Wave 2B, EPA: NATA / AirToxScreen lifetime cancer risk and respiratory hazard index, Nebraska counties and tracts)
// Origin: the ORIGINAL EPA workbooks (xlsx; read in place as data: zip members xl/sharedStrings.xml and the first worksheet parsed with a streaming reader):
//   * county 2020 (https://www.epa.gov/system/files/documents/2025-01/national_cancerrisk_by_county_srcgrp.xlsx and ..._poll.xlsx): total as published, source groups (sum of the
//     per-source-group columns, OR- onroad, NR- nonroad, PT- point, NP- nonpoint, BACKGROUND / BIOGENICS / SECONDARY / FIRE background) and six pollutant columns;
//   * tract / county 2011, 2014, 2017, 2018, 2019 (national tract workbooks that also hold county rows): total cancer risk and respiratory hazard index.
// Served value = the published value (county 2020 groups: sum of columns, rounded by the generator to 4 / 5 decimals).
import fs from 'node:fs';
import path from 'node:path';
import { zipIndex, zipRead, zipStream, fingerprint } from './wave2b-common.mjs';
import { pullCachePath } from './epa-geo.mjs';

export const AT_DIR = process.env.EPA_AIRTOX_DIR || 'C:/Users/meeha/gate-scratch/source-cache/epa-airtoxscreen';
export const AT_CACHE = process.env.EPA_AIRTOX_CACHE || 'C:/Users/meeha/gate-scratch/source-verify/w2b-epa/airtox-ne.json';
export const COUNTY_BASE = 'https://www.epa.gov/system/files/documents/2025-01/';
export const COUNTY_FILES = ['national_cancerrisk_by_county_srcgrp.xlsx', 'national_cancerrisk_by_county_poll.xlsx'];
export const D = 'https://www.epa.gov/system/files/';
export const TRACT_FILES = {   // year -> [cancer workbook, hazard-index workbook] (local folder name, publisher url)
  2011: [['2011nata_national_cancerrisk_by_tract_source.xlsx', 'https://www.epa.gov/sites/default/files/2015-12/2011nata_national_cancerrisk_by_tract_source.xlsx'], ['2011nata_national_resp_by_tract_source.xlsx', 'https://www.epa.gov/sites/default/files/2015-12/2011nata_national_resp_by_tract_source.xlsx']],
  2014: [['nata2014v2_national_cancerrisk_by_tract_srcgrp.xlsx', 'https://www.epa.gov/sites/default/files/2018-08/nata2014v2_national_cancerrisk_by_tract_srcgrp.xlsx'], ['nata2014v2_national_allhi.xlsx', 'https://www.epa.gov/sites/default/files/2018-08/nata2014v2_national_allhi.xlsx']],
  2017: [['national_cancerrisk_by_tract_srcgrp.xlsx', D + 'other-files/2022-03/national_cancerrisk_by_tract_srcgrp.xlsx'], ['national_allhi_by_tract.xlsx', D + 'other-files/2022-03/national_allhi_by_tract.xlsx']],
  2018: [['2018_National_CancerRisk_by_tract_srcgrp.xlsx', D + 'documents/2022-12/2018_National_CancerRisk_by_tract_srcgrp.xlsx'], ['2018_National_AllHI_by_tract.xlsx', D + 'documents/2022-08/2018_National_AllHI_by_tract.xlsx']],
  2019: [['2019_National_CancerRisk_by_tract_srcgrp.xlsx', D + 'documents/2022-12/2019_National_CancerRisk_by_tract_srcgrp.xlsx'], ['2019_National_RespHI_by_tract_poll.xlsx', D + 'documents/2022-12/2019_National_RespHI_by_tract_poll.xlsx']],
};
const GROUPS = { onroad: ['OR-'], nonroad: ['NR-'], point: ['PT-'], nonpoint: ['NP-'], background_biogenic: ['BACKGROUND', 'BIOGENICS', 'SECONDARY', 'FIRE'] };
const POLL = { FORMALDEHYDE: 'formaldehyde', BENZENE: 'benzene', '1,3-BUTADIENE': '13_butadiene', ACETALDEHYDE: 'acetaldehyde', 'ETHYLENE OXIDE': 'ethylene_oxide', 'CARBON TETRACHLORIDE': 'carbon_tetrachloride' };
export const AIRTOX_ID_RX = /^nea_env_airtox_/;

const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16))).replace(/&amp;/g, '&');
const colIdx = (ref) => { let n = 0; for (const ch of ref) { if (ch < 'A' || ch > 'Z') break; n = n * 26 + (ch.charCodeAt(0) - 64); } return n - 1; };

/** stream the first worksheet of an xlsx; calls onRow(cells: string[]) per row (cells sparse -> '') and stops when it returns false */
export async function readXlsx(file, onRow) {
  const idx = zipIndex(file);
  const sst = []; const ss = idx.entries.get('xl/sharedStrings.xml');
  if (ss) { const x = zipRead(idx, ss).toString('utf8'); const re = /<si>([\s\S]*?)<\/si>/g; let m; while ((m = re.exec(x))) { let t = ''; const rt = /<t[^>]*>([\s\S]*?)<\/t>/g; let q; while ((q = rt.exec(m[1]))) t += q[1]; sst.push(unesc(t)); } }
  const wb = zipRead(idx, idx.entries.get('xl/workbook.xml')).toString('utf8'); const rels = zipRead(idx, idx.entries.get('xl/_rels/workbook.xml.rels')).toString('utf8');
  const rid = /<sheet [^>]*r:id="([^"]+)"/.exec(wb)[1]; const tgt = new RegExp(`<Relationship [^>]*Id="${rid}"[^>]*>`).exec(rels)[0]; const tm = /Target="([^"]+)"/.exec(tgt)[1];
  const sheetPath = tm.startsWith('/') ? tm.slice(1) : 'xl/' + tm.replace(/^\.\//, '');
  const stream = zipStream(idx, idx.entries.get(sheetPath)).setEncoding('utf8');
  let buf = ''; let stop = false;
  const parseRow = (row) => {
    const cells = []; const re = /<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g; let m;
    while ((m = re.exec(row))) {
      const at = m[1]; const ref = /r="([A-Z]+)\d+"/.exec(at)[1]; const t = /\bt="([^"]+)"/.exec(at)?.[1]; const body = m[2] || '';
      let v = ''; const vm = /<v>([\s\S]*?)<\/v>/.exec(body);
      if (t === 's') v = vm ? sst[Number(vm[1])] ?? '' : ''; else if (t === 'inlineStr') { const im = /<t[^>]*>([\s\S]*?)<\/t>/.exec(body); v = im ? unesc(im[1]) : ''; } else v = vm ? unesc(vm[1]) : '';
      cells[colIdx(ref)] = v;
    }
    for (let i = 0; i < cells.length; i++) if (cells[i] === undefined) cells[i] = '';
    return cells;
  };
  for await (const chunk of stream) {
    buf += chunk; let a;
    while ((a = buf.indexOf('</row>')) >= 0) { const s = buf.lastIndexOf('<row', a); const row = buf.slice(s, a + 6); buf = buf.slice(a + 6); if (s >= 0 && onRow(parseRow(row)) === false) { stop = true; break; } }
    if (stop) { stream.destroy(); break; }
  }
}

const norm = (x) => String(x ?? '').trim();
/** county workbooks (2020): NE rows only */
export async function readCountyFile(file, ne) {
  let head = null; const rows = [];
  await readXlsx(file, (c) => { if (head === null) { head = c; return true; } if (c[1] === 'NE') rows.push(c); return true; });
  return { head, rows };
}
/** national tract workbook: NE rows of the wanted columns { key: header substring } -> { head, rows: [{ t, pop, vals }] } */
export async function readTractFile(file, want) {
  let head = null; let idx = null; const rows = []; let names = null, ti = -1, pi = -1, fi = -1;
  await readXlsx(file, (c) => {
    if (head === null) {
      head = c; names = c.map((h) => norm(h).toLowerCase()); ti = names.indexOf('tract'); pi = names.indexOf('population'); fi = names.indexOf('fips');
      idx = Object.fromEntries(Object.entries(want).map(([k, pat]) => { const i = c.findIndex((h) => typeof h === 'string' && h.toLowerCase().includes(pat.toLowerCase())); if (i < 0) throw new Error('header ' + pat + ' not in ' + path.basename(file)); return [k, i]; }));
      return true;
    }
    let t = c[ti]; if (t === undefined || t === '') return true;
    t = String(t).trim().replace(/\.0+$/, '').padStart(11, '0');
    if (t === '00000000000' && fi >= 0 && c[fi]) t = String(c[fi]).trim().padStart(5, '0') + '000000';
    if (!t.startsWith('31')) return true;
    rows.push({ t, pop: c[pi], vals: Object.fromEntries(Object.entries(idx).map(([k, i]) => [k, c[i]])) });
    return true;
  });
  return { head, rows };
}

/** build the compact NE cache of every workbook (run once; CPU heavy) */
export async function buildAirtoxCache({ out = AT_CACHE, log = () => {} } = {}) {
  const res = { county2020: {}, tract: {}, files: [] };
  for (const f of COUNTY_FILES) {
    const p = pullCachePath(COUNTY_BASE + f); const fp = fingerprint(p); const { head, rows } = await readCountyFile(p);
    res.county2020[f] = { head, rows }; res.files.push({ name: f, local_path: p.replace(/\\/g, '/'), ...fp, publisher_url: COUNTY_BASE + f }); log('airtox ' + f + ' ' + rows.length + ' NE rows');
  }
  for (const [y, [[cf, cu], [hf, hu]]] of Object.entries(TRACT_FILES)) {
    const cp = path.join(AT_DIR, y, cf), hp = path.join(AT_DIR, y, hf);
    const c = await readTractFile(cp, { cancer: 'total cancer risk' }); const h = await readTractFile(hp, { resp: 'respiratory' });
    res.tract[y] = { cancer: c.rows.map((r) => [r.t, r.pop, r.vals.cancer]), resp: h.rows.map((r) => [r.t, r.pop, r.vals.resp]) };
    for (const [n, u, p] of [[cf, cu, cp], [hf, hu, hp]]) res.files.push({ name: n, local_path: p.replace(/\\/g, '/'), ...fingerprint(p), publisher_url: u });
    log(`airtox ${y}: cancer ${c.rows.length} NE rows, resp ${h.rows.length} NE rows`);
  }
  fs.writeFileSync(out, JSON.stringify(res)); return res;
}
export const loadAirtoxCache = () => JSON.parse(fs.readFileSync(AT_CACHE, 'utf8'));

const fnum = (v) => (v === '' || v === undefined || v === null ? 0 : parseFloat(v));
/** derived values: Map('<id>|<level>|<gid>|<year>' -> number) */
export function deriveAirtox(cache, { counties, tracts }) {
  const out = new Map(); const set = (id, lv, g, y, v) => out.set(`${id}|${lv}|${g}|${y}`, v);
  const sg = cache.county2020['national_cancerrisk_by_county_srcgrp.xlsx']; const pl = cache.county2020['national_cancerrisk_by_county_poll.xlsx'];
  for (const r of sg.rows) {
    const gid = String(parseInt(r[0], 10)); set('nea_env_airtox_cancer_risk_total', 'county', gid, 2020, fnum(r[5]));
    for (const [g, pref] of Object.entries(GROUPS)) { let v = 0; sg.head.forEach((h, i) => { if (typeof h === 'string' && h.endsWith('Cancer Risk (per million)') && pref.some((p) => h.startsWith(p))) v += fnum(r[i]); }); set(`nea_env_airtox_cancer_risk_${g}`, 'county', gid, 2020, v); }
  }
  const pidx = {}; pl.head.forEach((h, i) => { if (typeof h === 'string') pidx[h.toUpperCase().replace(' CANCER RISK (PER MILLION)', '')] = i; });
  for (const r of pl.rows) { const gid = String(parseInt(r[0], 10)); for (const [k, nm] of Object.entries(POLL)) if (k in pidx) set(`nea_env_airtox_cancer_risk_${nm}`, 'county', gid, 2020, fnum(r[pidx[k]])); }
  for (const [y, d] of Object.entries(cache.tract)) {
    const vals = new Map();
    for (const [t, , v] of d.cancer) (vals.get(t) ?? vals.set(t, {}).get(t)).cancer = v;
    for (const [t, , v] of d.resp) (vals.get(t) ?? vals.set(t, {}).get(t)).resp = v;
    for (const [t, dd] of vals) {
      let lv, gid;
      if (t.endsWith('000000') && t.slice(2, 5) !== '000') { lv = 'county'; gid = t.slice(0, 5); if (!counties.has(gid)) continue; }
      else if (t.endsWith('000000000')) continue;
      else { lv = 'tract'; gid = t; if (!tracts.has(gid)) continue; }
      if (dd.cancer !== undefined && dd.cancer !== '') set('nea_env_airtox_cancer_risk_total', lv, gid, y, parseFloat(dd.cancer));
      if (dd.resp !== undefined && dd.resp !== '') set('nea_env_airtox_resp_hazard_index', lv, gid, y, parseFloat(dd.resp));
    }
  }
  return out;
}
