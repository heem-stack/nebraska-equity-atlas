// source-verify / lib / backends / edf-nde.mjs   (Wave 2B, source group ed-edfacts-nde-osep: Nebraska Department of Education absence workbooks, STATE level)
// ORIGINAL files: the NDE Data Reports workbooks 'Student Absence Counts by District' (https://www.education.ne.gov/dataservices/data-reports/), one per school year 2014-15 .. 2025-26
// (served year = the fall year of the school year). Read as DATA: an xlsx is a zip of xml, parsed here with the read-only zip reader (no spreadsheet library, nothing executed).
// Documented rules (the series definitions): statewide SUMMARY sheet, blocks RACE/ETHNICITY (race groups + TOTAL = all), GENDER and INDICATORS (POVERTY, SPECIAL EDUCATION, LEP = English learner);
// share = students with more than 10 / 15 / 20 days of absence, or chronically absent, divided by MEMBERSHIP, x 100, from the published counts; '*' = NDE masks cells under 10 students;
// a count above the membership is a source defect (not published); a membership under 100 is not published (low_n). Chronic absence exists from the 2018-19 workbook.
// NOT done here: the county / place / ZIP pools (they need the school directory join), district and school entity files, the grade x race sheet.
import fs from 'node:fs';
import path from 'node:path';
import { zipIndex, zipRead, fingerprint } from './wave2b-common.mjs';

export const NDE_DIR = process.env.NDE_DIR || 'C:/Users/meeha/gate-scratch/source-cache/nde';
export const NDE_URL = 'https://www.education.ne.gov/dataservices/data-reports/';
export const YEARS = Array.from({ length: 12 }, (_, i) => 2014 + i);
export const nameOf = (y) => `absence_${y}-${String(y + 1).slice(2)}.xlsx`;

const xmlText = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const colNum = (ref) => { const m = /^([A-Z]+)/.exec(ref); let n = 0; for (const ch of m[1]) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };

/** first worksheet of an xlsx -> array of rows (arrays of string | number | null) */
export function readFirstSheet(file) {
  const idx = zipIndex(file); const get = (n) => { const e = idx.entries.get(n); return e ? zipRead(idx, e).toString('utf8') : null; };
  const wbx = get('xl/workbook.xml'), rels = get('xl/_rels/workbook.xml.rels'), sst = get('xl/sharedStrings.xml');
  const sheets = [...wbx.matchAll(/<sheet\b[^>]*>/g)].map((m) => ({ name: /name="([^"]*)"/.exec(m[0])[1], rid: /r:id="([^"]*)"/.exec(m[0])[1] }));
  const relTarget = (rid) => { const m = [...rels.matchAll(/<Relationship\b[^>]*>/g)].find((x) => new RegExp(`Id="${rid}"`).test(x[0])); return /Target="([^"]*)"/.exec(m[0])[1].replace(/^\/?(xl\/)?/, 'xl/'); };
  const strings = sst ? [...sst.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => xmlText([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(''))) : [];
  const out = {};
  for (const sh of sheets.slice(0, 2)) {
    const xml = get(relTarget(sh.rid)); const rows = [];
    for (const rm of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const r = [];
      for (const cm of rm[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = cm[1], body = cm[2] || ''; const ref = /r="([A-Z]+\d+)"/.exec(attrs); if (!ref) continue;
        const t = /\bt="([^"]*)"/.exec(attrs)?.[1]; const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
        let val = null;
        if (t === 's' && v !== undefined) val = strings[Number(v)];
        else if (t === 'inlineStr') val = xmlText([...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join(''));
        else if (t === 'str' || t === 'e') val = v === undefined ? null : xmlText(v);
        else if (v !== undefined) val = Number(v);
        r[colNum(ref[1])] = val;
      }
      rows.push(r);
    }
    out[sh.name] = rows;
  }
  return out;
}

const RACE = { 'AMERICAN INDIAN OR ALASKA NATIVE': 'aian', ASIAN: 'asian', 'BLACK OR AFRICAN AMERICAN': 'black', HISPANIC: 'hispanic', 'NATIVE HAWAIIAN OR OTHER PACIFIC ISLANDER': 'nhpi', 'TWO OR MORE RACES': 'multiracial', WHITE: 'white', TOTAL: 'all' };
const SG = { POVERTY: 'poverty', 'SPECIAL EDUCATION': 'special_education', 'ENGLISH LEARNER': 'english_learner', LEP: 'english_learner', FEMALE: 'female', MALE: 'male' };
const MEAS = { gt10: [2, 'nea_edu_nde_absent_gt10_days_pct'], gt15: [4, 'nea_edu_nde_absent_gt15_days_pct'], gt20: [6, 'nea_edu_nde_absent_gt20_days_pct'], chronic: [8, 'nea_edu_nde_chronic_absent_pct'] };
const cell = (v) => (v === null || v === undefined ? null : typeof v === 'number' ? v : (String(v).trim() === '' || String(v).trim() === '*' ? '*' : (Number.isFinite(Number(String(v).replace(/,/g, ''))) ? Number(String(v).replace(/,/g, '')) : '*')));

/** statewide SUMMARY rows -> [{ kind: 'race'|'sg', name, mem, counts: {gt10, gt15, gt20, chronic}, hasChronic }] */
export function summaryRows(rows) {
  const out = []; let block = null, pov = false, hasChronic = false;
  for (const r of rows) {
    const c0 = r[0] === null || r[0] === undefined ? '' : String(r[0]).trim();
    if (c0.startsWith('POVERTY = Y')) { pov = true; continue; }
    if (['GRADE', 'RACE/ETHNICITY', 'GENDER', 'INDICATORS'].includes(c0)) { block = pov && c0 === 'RACE/ETHNICITY' ? 'POVRACE' : c0; hasChronic = r.some((h) => typeof h === 'string' && /CHRONIC/i.test(h)); continue; }
    if (!c0 || block === null) continue;
    const mem = cell(r[1]); const counts = { gt10: cell(r[2]), gt15: cell(r[4]), gt20: cell(r[6]), chronic: hasChronic ? cell(r[8]) : null };
    if (block === 'RACE/ETHNICITY' && RACE[c0] !== undefined) out.push({ kind: 'race', name: RACE[c0], mem, counts, hasChronic });
    else if ((block === 'GENDER' || block === 'INDICATORS') && SG[c0] !== undefined) out.push({ kind: 'sg', name: SG[c0], mem, counts, hasChronic });
  }
  return out;
}

/** the share the series publishes for a count, or a reason it is not published */
export function shareOf(cnt, mem) {
  if (mem === null || mem === '*' || cnt === null) return { value: null, why: 'not_reported' };
  if (cnt === '*') return { value: null, why: 'source_asterisk_small_count' };
  if (cnt > mem) return { value: null, why: 'count_exceeds_membership_in_source' };
  if (mem < 100) return { value: null, why: 'low_n' };
  return { value: 100 * cnt / mem, why: null };
}

/** expected state cells of one workbook's SUMMARY: Map(`id|state|year|31|race` -> { value, transform }) */
export function expectedState(rows, year) {
  const out = new Map();
  for (const s of summaryRows(rows)) {
    for (const [m, [, id]] of Object.entries(MEAS)) {
      if (m === 'chronic' && !s.hasChronic) continue;
      if (s.kind === 'sg' && (m === 'gt10' || m === 'gt15')) continue;
      const sh = shareOf(s.counts[m], s.mem); if (sh.value === null) continue;
      const sid = s.kind === 'sg' ? `${id}_sg_${s.name}` : id; const race = s.kind === 'sg' ? 'all' : s.name;
      out.set(`${sid}|state|${year}|31|${race}`, { value: sh.value, transform: 'share_pct_of_published_counts' });
    }
  }
  return out;
}

export const NDE_ID_RX = /^nea_edu_nde_(absent_gt(10|15|20)_days_pct|chronic_absent_pct)(_sg_[a-z_]+)?$/;

/** compare every served STATE cell of the NDE series with the workbooks. Returns { n, files } or null */
export async function verifyState({ manifest, ids, levels, years, rec, log, compareRow }) {
  const { streamServed } = await import('./wave2b-common.mjs');
  const { STATUS } = await import('../compare.mjs');
  const expected = new Map(); const files = [];
  for (const y of YEARS) {
    const f = path.join(NDE_DIR, nameOf(y)); if (!fs.existsSync(f)) { log('nde: workbook missing ' + f); continue; }
    const sheets = readFirstSheet(f); const rows = sheets.SUMMARY; if (!rows) { log('nde: no SUMMARY sheet in ' + f); continue; }
    for (const [k, v] of expectedState(rows, y)) expected.set(k, v);
    files.push({ name: nameOf(y), size: fingerprint(f).size, sha256: fingerprint(f).sha256, publisher_url: NDE_URL });
  }
  if (!files.length) return null;
  let n = 0; const seen = new Set();
  for await (const r of streamServed({ want: (id) => ids.has(id) && NDE_ID_RX.test(id), levels: levels ? levels.filter((l) => l === 'state') : ['state'] })) {
    if (r.level !== 'state' || (years && !years.includes(r.year))) continue;
    const c = compareRow({ r, expected, decimals: manifest[r.id].decimals, zeroDefault: null, tag: 'NDE absence workbook SUMMARY' });
    seen.add(`${r.id}|${r.level}|${r.year}|${r.gid}|${r.race}`);
    rec.cell({ id: r.id, level: r.level, year: r.year, gid: r.gid, race: r.race, served: { ...c.served, gid: r.gid, race: r.race }, res: c.res, origin: c.origin, request: c.request,
      diag: c.res.status === STATUS.MISMATCH ? { root_cause: c.listed ? 'value_differs_from_published_counts' : 'served_value_without_published_count', severity: null, note: '' } : null });
    n++;
  }
  return { n, files };
}
