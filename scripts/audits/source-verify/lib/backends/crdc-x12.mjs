// source-verify / lib / backends / crdc-x12.mjs   (Wave 2B: ED CRDC 2011-12, published as one Excel workbook per question)
// The 2011-12 workbooks name their cells <M|F>_<RACE>_7_<SUFFIX> (RACE: AME ASI HIS BLA WHI HI_PAC 2_OR_MORE; _7_ = the seven-category race scheme) and carry
// the grade offering as PreK, K, G1 ... G12 = 1. adapt2012() renames them to the <PREFIX>_<RACE>_<SEX> layout of the later collections (PREFIX = X12_<SUFFIX>) so one engine serves
// every year; it only renames, it never changes a value. Race codes: AME American Indian/Alaska Native, ASI Asian, HIS Hispanic, BLA Black, WHI White, HI_PAC Native Hawaiian/Pacific Islander,
// 2_OR_MORE Two or more races (all non-Hispanic except HIS), the same seven mutually exclusive categories.
import { loadFile, loadSource } from './crdc-core.mjs';

export const R12 = { AME: 'AM', ASI: 'AS', HIS: 'HI', BLA: 'BL', WHI: 'WH', HI_PAC: 'HP', '2_OR_MORE': 'TR' };
const RX_RACE = /^([MF])_(AME|ASI|HIS|BLA|WHI|HI_PAC|2_OR_MORE)[_-](?:7_)?(.+)$/;
const RX_TOT = /^([MF])_TOT_7_(.+)$/;
const tidy = (s) => s.replace(/(^|_)ENR(_|$)/g, '$1').replace(/^_+|_+$/g, '').replace(/_+/g, '_');

export function adapt2012(rec) {
  const out = {};
  for (const [c, v] of Object.entries(rec)) {
    let m = RX_TOT.exec(c);
    if (m) { out[`TOT_X12_${tidy(m[2])}_${m[1]}`] = v; continue; }
    m = RX_RACE.exec(c);
    if (m) {
      let suf = tidy(m[3]);
      if (suf.startsWith('NO_SERV')) suf = 'EXP_' + suf;   // the expulsion-without-services workbook mixes EXP_NO_SERV_DIS and NO_SERV_DIS headers
      out[`X12_${suf}_${R12[m[2]]}_${m[1]}`] = v;
    } else out[c] = v;
  }
  for (const [a, b] of [['PreK', 'PS'], ['K', 'KG'], ...Array.from({ length: 12 }, (_, i) => [`G${i + 1}`, `G${String(i + 1).padStart(2, '0')}`])]) if (a in rec && rec[a] !== '') out[`SCH_GRADE_${b}`] = String(rec[a]).trim() === '1' ? 'Yes' : 'No';
  return out;
}

/** workbook member matching: one member of the 2011-12 cache whose full name matches `rx` (temporary '$' files are not in the cache) -> slug */
export function memberSlug(year, rx) {
  const hits = loadSource(year).members.filter((m) => m.file && rx.test(m.member));
  return hits.length === 1 ? hits[0].file.replace(/\.json$/, '') : null;
}
/** the question workbooks of one measure merged per school (intersection of schools for 'with / without disability' pairs, union for the per-grade retention files), columns adapted */
export function merged2012(rxs, { union = false } = {}) {
  const parts = rxs.map((rx) => { const s = memberSlug(2012, rx); return s ? loadFile(2012, s) : null; });
  if (parts.some((p) => !p)) return null;
  const keys = union ? new Set(parts.flatMap((p) => [...p.rows.keys()])) : new Set([...parts[0].rows.keys()].filter((k) => parts.every((p) => p.rows.has(k))));
  const out = new Map();
  for (const k of keys) { const rec = {}; for (const p of parts) if (p.rows.has(k)) Object.assign(rec, adapt2012(p.rows.get(k))); out.set(k, rec); }
  return out;
}
/** prefixes (X12_<suffix>) a merged set of workbooks carries race cells for */
export function prefixes2012(recs) {
  const sample = new Set();
  for (const rec of recs.values()) { for (const c of Object.keys(rec)) { const m = /^(X12_.+)_AM_M$/.exec(c); if (m) sample.add(m[1]); } break; }
  return [...sample].sort();
}
export const DISC12 = {
  iss: { files: [/35-2 - /, /36-2 - /] }, oos_single: { files: [/35-3 - /, /36-3 - /] }, oos_multiple: { files: [/35-4 - /, /36-4 - /] },
  expulsion_with_services: { files: [/35-5 - /, /36-5 - /] }, expulsion_without_services: { files: [/35-6 - /, /36-6 - /] },
  law_enforcement_referral: { files: [/35-8 - /, /36-8 - /] }, school_arrest: { files: [/35-9 - /, /36-9 - /] }, corporal_punishment: { files: [/35-1 - /, /36-1 - /] },
  retention: { files: ['K', ...Array.from({ length: 12 }, (_, i) => String(i + 1))].map((g) => new RegExp(`Pt 2-30-${g} - `)), union: true },
  harassment_race_reported: { files: [/38-2 - Students reported/] }, gifted_talented: { files: [/_08 - Students enrolled in Gifted/] },
};
export const ENROLL12 = /_05 - Overall Enrollment\.xlsx$/;
