// source-verify / lib / backends / ipeds.mjs   (Wave 2B: NCES IPEDS complete data files, Nebraska institutions aggregated to state / county / place / ZCTA)
// Re-derives every served IPEDS cell from the ORIGINAL official zips (https://nces.ed.gov/ipeds/datacenter/data/<NAME>.zip, read in place from the local copy after a size /
// Last-Modified check against the publisher) by applying the documented rules, independently of the project's staging code (ipeds_ne.py), of the staged institution files and of
// any processed copy. Documented rules (scripts/data-pull/education/highered/README.md and the generator's docstring):
//   * an institution is a Nebraska one when HD STABBR = NE in any collection 2009-2024; it is placed with the HD row of the collection year (fall year; academic-year START year + 1
//     for academic-year files), falling back to the latest HD year it appears in: county = HD COUNTYCD (only 31xxx), place = HD CITY matched by exact name (case-insensitive) to
//     geo_place_bridge (city id `City:<Name>`), ZCTA = HD ZIP5 when it is a current NE ZCTA in geo_zip_crosswalk; the state gets every institution. A county code outside Nebraska
//     (HD2010 Nebraska Indian Community College carries an Ohio code) is repaired from the same unit in the nearest year that carries a Nebraska code.
//   * counts are summed over institutions; rates are POOLED FROM COUNTS (100 * sum numerators / sum denominators, written with 2 decimals), never averaged; a share or rate whose
//     summed denominator is below 100 is suppressed (value null, low_n), a zero denominator has no row.
//   * race basis: white, black, asian, aian, nhpi, multiracial are non-Hispanic, hispanic is any race; nonresident alien and race-unknown are separate all-race count series.
//   * year convention: fall series use the fall year; academic-year series (12-month enrollment, completions, graduation rates, outcome measures, financial aid) use the START
//     year (file year - 1). Pooled `_pooled3yr` series sum numerators and denominators of the collections y-2..y per institution before aggregating (needs y-2 and y-1 present).
//   * the revised (`_rv`) csv member is preferred when a zip holds both; blank, '.', '-', '-1', '-2', '-3' are not reported.
// Only the geography references (geo_place_bridge, geo_zip_crosswalk) come from public/data. A served cell the files cannot reproduce is a MISMATCH (value without origin
// estimate); a cell no rule reaches stays UNVERIFIABLE. Served rows never carry a null (suppressed rows are kept out of the shards), so no hidden-by-rule cell occurs; the
// documented suppression is still checked: a served value where the origin denominator is below 100 is reported as a MISMATCH.
import fs from 'node:fs';
import path from 'node:path';
import { compareCell, STATUS } from '../compare.mjs';
import { streamServed, fingerprint, zipIndex, zipStream, csvSplit } from './wave2b-common.mjs';
import { PUBLIC_DATA } from '../paths.mjs';

export const SYSTEM = 'nces-ipeds';
export const IPEDS_DIR = process.env.IPEDS_DIR || 'C:/Users/meeha/gate-scratch/source-cache/ipeds';
export const PUBLISHER = 'https://nces.ed.gov/ipeds/datacenter/data/';
export const MIN_DEN = 100;
export const ID_RX = /^nea_edu_ipeds_/;
export const FOLD_ID = 'education.ipeds_bachelors_share';

// ---------- reading the original files ----------
const cleanHead = (h) => h.replace(/^\uFEFF/, '').replace(/^\u00ef\u00bb\u00bf/, '').trim().toUpperCase();
/** IPEDS numeric cell -> number | null (blank, '.', '-', '-1', '-2', '-3 and unparsable text are "not reported") */
export function num(v) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  if (s === '' || s === '.' || s === '-' || s === '-1' || s === '-2' || s === '-3') return null;
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s)) return null;
  return Number(s);
}

/** rows of an iterable of csv lines as { COLUMN: value } (upper-case BOM-free keys, trimmed values); `keep` (Set of unit ids, or null) filters before the line is split */
export async function* parseRows(lines, keep = null) {
  let head = null, ui = -1;
  for await (const raw of lines) {
    if (head === null) { if (!raw.trim()) continue; head = csvSplit(raw).map(cleanHead); ui = head.indexOf('UNITID'); if (ui < 0) throw new Error('no UNITID column'); continue; }
    if (!raw) continue;
    if (keep && ui === 0) { const c = raw.indexOf(','); const uid = (c < 0 ? raw : raw.slice(0, c)).replace(/"/g, '').trim(); if (!keep.has(uid)) continue; }
    const f = csvSplit(raw);
    if (keep && ui !== 0 && !keep.has((f[ui] ?? '').trim())) continue;
    const o = {};
    for (let i = 0; i < head.length; i++) o[head[i]] = i < f.length ? f[i].trim() : '';
    yield o;
  }
}
/** lines (no \r\n) of a byte stream decoded as latin-1 (the encoding of the IPEDS files); faster than readline on the 60 MB members */
export async function* linesOf(stream) {
  let rest = '';
  for await (const chunk of stream) {
    const t = rest + chunk.toString('latin1'); let from = 0, nl;
    while ((nl = t.indexOf('\n', from)) >= 0) { yield t.slice(from, nl > from && t.charCodeAt(nl - 1) === 13 ? nl - 1 : nl); from = nl + 1; }
    rest = t.slice(from);
  }
  if (rest) yield rest.endsWith('\r') ? rest.slice(0, -1) : rest;
}
/** the csv member the generator reads: revised (_rv) first, then name order */
export function pickMember(names) {
  const cs = names.filter((n) => n.toLowerCase().endsWith('.csv'));
  if (!cs.length) return null;
  return cs.slice().sort((a, b) => { const ka = a.toLowerCase().includes('_rv') ? 0 : 1, kb = b.toLowerCase().includes('_rv') ? 0 : 1; return ka - kb || (a < b ? -1 : a > b ? 1 : 0); })[0];
}
/** rows of the original zip <dir>/<name>.zip, or null when the file is not on disk (a placeholder .404 is not a file) */
export function zipRowsOf(dir, name, keep) {
  const file = path.join(dir, name + '.zip');
  if (!fs.existsSync(file) || fs.statSync(file).size === 0) return null;
  const idx = zipIndex(file);
  const pick = pickMember([...idx.entries.keys()]);
  if (!pick) return null;
  return { file, member: pick, rows: parseRows(linesOf(zipStream(idx, idx.entries.get(pick))), keep) };
}

// ---------- institution placement (HD) ----------
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
export const HD_YEARS = range(2009, 2024);
/** { hd: Map(year -> Map(unit -> { city, zip, county })), ne: Set(unit), fixes: [...] } from an async `rowsOf(name, keep)` */
export async function loadHd(rowsOf, years = HD_YEARS) {
  const hd = new Map();
  for (const y of years) {
    const d = new Map(); const src = await rowsOf('HD' + y, null);
    if (src) for await (const r of src) { if (r.STABBR !== 'NE') continue; d.set(r.UNITID, { city: r.CITY, zip: (r.ZIP || '').slice(0, 5), county: r.COUNTYCD ? r.COUNTYCD.padStart(5, '0') : null }); }
    hd.set(y, d);
  }
  const fixes = [];
  for (const [y, d] of hd) for (const [u, a] of d) {
    if ((a.county || '').startsWith('31')) continue;
    for (const yy of [...hd.keys()].sort((p, q) => Math.abs(p - y) - Math.abs(q - y))) {
      const b = hd.get(yy).get(u);
      if (b && (b.county || '').startsWith('31')) { fixes.push({ year: y, unitid: u, from: a.county, to: b.county, from_year: yy }); a.county = b.county; break; }
    }
  }
  const ne = new Set(); for (const d of hd.values()) for (const u of d.keys()) ne.add(u);
  return { hd, ne, fixes };
}
/** geography references of the site (which place ids and ZCTAs it serves): reference only, never origin values */
export function siteGeo() {
  const strip = (t) => t.replace(/^\uFEFF/, '');
  const bridge = JSON.parse(strip(fs.readFileSync(path.join(PUBLIC_DATA, 'geo_place_bridge.json'), 'utf8')));
  const zips = JSON.parse(strip(fs.readFileSync(path.join(PUBLIC_DATA, 'geo_zip_crosswalk.json'), 'utf8'))).zips;
  const place = new Map(); for (const b of bridge) place.set(String(b.name).trim().toLowerCase(), b.city_id);
  return { place, zctas: new Set(zips.filter((z) => z.status === 'zcta_current').map((z) => z.zip)) };
}
/** the placement function: (unit, hdYear) -> [[level, gid], ...] */
export function makePlacer(hd, geo) {
  const memo = new Map();
  const attrs = (u, y) => { for (const yy of [y, ...range(2009, 2024).reverse()]) { const a = hd.get(yy)?.get(u); if (a) return a; } return null; };
  return (u, y) => {
    const k = u + '|' + y; let g = memo.get(k); if (g) return g;
    const a = attrs(u, y); g = [];
    if (a) {
      g.push(['state', '31']);
      if (a.county && a.county.startsWith('31')) g.push(['county', a.county]);
      const p = geo.place.get((a.city || '').trim().toLowerCase()); if (p) g.push(['place', p]);
      if (geo.zctas.has(a.zip)) g.push(['zcta', a.zip]);
    }
    memo.set(k, g); return g;
  };
}

// ---------- measures ----------
export const RACES = [['white', 'WHIT'], ['black', 'BKAA'], ['hispanic', 'HISP'], ['asian', 'ASIA'], ['aian', 'AIAN'], ['nhpi', 'NHPI'], ['multiracial', '2MOR']];
const P = 'nea_edu_ipeds_';
/** series id -> { pooled, kind: 'count'|'percent', ay: bool (academic-year file: placed with the HD of file year = year + 1) } or null */
export function measureOf(id) {
  if (!id.startsWith(P)) return null;
  const pooled = id.endsWith('_pooled3yr'); const b = id.slice(P.length).replace(/_pooled3yr$/, '');
  const known = /^(fall_enrollment_(all|undergraduate|graduate|first_time_ft|full_time|part_time)_(students|share)|fall_enrollment_(nonresident_alien|race_unknown)_students|enrollment_12month_(all|undergraduate|graduate)_(students|share)|completions_(certificates_under_4yr|associates|bachelors|postbaccalaureate_certificates|masters|doctoral|all)_(awards|share)|grad_rate_(150_all|150_bachelors|100_bachelors|transfer_out|200_bachelors|200_less_than_4yr)|om_award_rate_(4|6|8)yr_(all|pell|nonpell)|retention_rate_(full|part)_time|admissions_(applicants|admitted|admit_rate|yield)|pell_share_first_time|staff_(all_employees|instructional|instructional_full_time)_by_race_(count|share))$/.test(b);
  if (!known) return null;
  if (pooled && !/^(grad_rate_|om_award_rate_8yr_)/.test(b)) return null;
  const ay = /^(enrollment_12month|completions|grad_rate|om_award_rate|pell_share)/.test(b);
  const percent = /_share$/.test(b) || /^(grad_rate|om_award_rate|retention_rate|admissions_admit_rate|admissions_yield|pell_share)/.test(b);
  return { pooled, kind: percent ? 'percent' : 'count', ay };
}

/** component store: C.get(mid) = Map(`${year}|${race}` -> Map(unit -> { n, d })) */
export class Components {
  constructor() { this.m = new Map(); this.dups = new Map(); }
  put(mid, year, race, u, n, d = null) {
    if (n === null || n === undefined) return;
    let a = this.m.get(mid); if (!a) this.m.set(mid, (a = new Map()));
    const k = year + '|' + race; let b = a.get(k); if (!b) a.set(k, (b = new Map()));
    if (b.has(u)) this.dups.set(mid, (this.dups.get(mid) || 0) + 1);   // the origin carries two rows for the unit and cell: the last one wins (as in the generator); counted
    b.set(u, { n, d });
  }
}
const eachRow = async (rowsOf, name, keep, fn, used) => { const src = await rowsOf(name, keep); if (!src) return false; used?.add(name); for await (const r of src) fn(r); return true; };

const EF_LEVELS = [['all', '1'], ['undergraduate', '2'], ['graduate', '12'], ['first_time_ft', '24'], ['full_time', '21'], ['part_time', '41']];
const EFFY_LEVELS = [['all', '1'], ['undergraduate', '2'], ['graduate', '4']];
const AW_GROUPS = [['certificates_under_4yr', [1, 2, 4, 20, 21]], ['associates', [3]], ['bachelors', [5]], ['postbaccalaureate_certificates', [6, 8]], ['masters', [7]], ['doctoral', [17, 18, 19]], ['all', [1, 2, 3, 4, 5, 6, 7, 8, 17, 18, 19, 20, 21]]];
const GR_SPECS = [['150_all', 3, 2], ['150_bachelors', 12, 8], ['100_bachelors', 13, 8], ['transfer_out', 4, 2]];
const STAFF_CATS = [['all_employees', '1100'], ['instructional', '1210'], ['instructional_full_time', '2210']];
const OM_COH = [['all', '50'], ['pell', '51'], ['nonpell', '52']];
const yy2 = (y) => String(y).slice(2);

/** every family read from the original files; `fams` limits the families (tests); returns the Components and the set of file names read */
export async function buildComponents({ rowsOf, ne, fams = null, used = new Set() }) {
  const C = new Components(); const want = (f) => !fams || fams.includes(f);
  if (want('EF')) for (const y of range(2010, 2023)) {
    await eachRow(rowsOf, `EF${y}A`, ne, (r) => {
      const hit = EF_LEVELS.find(([, c]) => c === (r.EFALEVEL || '').trim()); if (!hit) return;
      const lv = hit[0], u = r.UNITID, tot = num(r.EFTOTLT); if (tot === null) return;
      C.put(`${P}fall_enrollment_${lv}_students`, y, 'all', u, tot); C.put(`${P}fall_enrollment_${lv}_share`, y, 'all', u, tot, tot);
      for (const [slug, stem] of RACES) { const v = num(r[`EF${stem}T`]); if (v === null) continue; C.put(`${P}fall_enrollment_${lv}_students`, y, slug, u, v); C.put(`${P}fall_enrollment_${lv}_share`, y, slug, u, v, tot); }
      if (lv === 'all') { C.put(`${P}fall_enrollment_nonresident_alien_students`, y, 'all', u, num(r.EFNRALT)); C.put(`${P}fall_enrollment_race_unknown_students`, y, 'all', u, num(r.EFUNKNT)); }
    }, used);
  }
  const effy = { white: 'EFYWHITT', black: 'EFYBKAAT', hispanic: 'EFYHISPT', asian: 'EFYASIAT', aian: 'EFYAIANT', nhpi: 'EFYNHPIT', multiracial: 'EFY2MORT' };
  if (want('EFFY')) for (const fy of range(2011, 2024)) {
    const y = fy - 1;
    await eachRow(rowsOf, `EFFY${fy}`, ne, (r) => {
      const hit = EFFY_LEVELS.find(([, c]) => c === (r.EFFYLEV || '').trim()); if (!hit) return;
      const lv = hit[0], u = r.UNITID, tot = num(r.EFYTOTLT); if (tot === null) return;
      C.put(`${P}enrollment_12month_${lv}_students`, y, 'all', u, tot); C.put(`${P}enrollment_12month_${lv}_share`, y, 'all', u, tot, tot);
      for (const [slug, col] of Object.entries(effy)) { const v = num(r[col]); if (v === null) continue; C.put(`${P}enrollment_12month_${lv}_students`, y, slug, u, v); C.put(`${P}enrollment_12month_${lv}_share`, y, slug, u, v, tot); }
    }, used);
  }
  const ccols = { white: 'CWHITT', black: 'CBKAAT', hispanic: 'CHISPT', asian: 'CASIAT', aian: 'CAIANT', nhpi: 'CNHPIT', multiracial: 'C2MORT' };
  if (want('C')) for (const fy of range(2011, 2024)) {
    const y = fy - 1; const acc = new Map();
    await eachRow(rowsOf, `C${fy}_A`, ne, (r) => {
      if (r.CIPCODE !== '99' || r.MAJORNUM !== '1') return;
      if (!/^[+-]?\d+$/.test(r.AWLEVEL || '')) return;
      const lv = parseInt(r.AWLEVEL, 10), u = r.UNITID, tot = num(r.CTOTALT); if (tot === null) return;
      for (const [gid, lvs] of AW_GROUPS) if (lvs.includes(lv)) {
        const k = u + '|' + gid; let d = acc.get(k); if (!d) acc.set(k, (d = { u, gid, all: 0, race: Object.fromEntries(Object.keys(ccols).map((s) => [s, 0])) }));
        d.all += tot; for (const [slug, col] of Object.entries(ccols)) d.race[slug] += num(r[col]) || 0;
      }
    }, used);
    for (const d of acc.values()) {
      C.put(`${P}completions_${d.gid}_awards`, y, 'all', d.u, d.all); C.put(`${P}completions_${d.gid}_share`, y, 'all', d.u, d.all, d.all);
      for (const slug of Object.keys(ccols)) { C.put(`${P}completions_${d.gid}_awards`, y, slug, d.u, d.race[slug]); C.put(`${P}completions_${d.gid}_share`, y, slug, d.u, d.race[slug], d.all); }
    }
  }
  const grcols = { white: 'GRWHITT', black: 'GRBKAAT', hispanic: 'GRHISPT', asian: 'GRASIAT', aian: 'GRAIANT', nhpi: 'GRNHPIT', multiracial: 'GR2MORT', all: 'GRTOTLT' };
  if (want('GR')) for (const fy of range(2011, 2023)) {
    const y = fy - 1; const byu = new Map();
    await eachRow(rowsOf, `GR${fy}`, ne, (r) => { let d = byu.get(r.UNITID); if (!d) byu.set(r.UNITID, (d = new Map())); d.set((r.GRTYPE || '').trim(), r); }, used);
    for (const [u, d] of byu) for (const [sfx, ng, dg] of GR_SPECS) {
      const rn = d.get(String(ng)), rd = d.get(String(dg)); if (!rn || !rd) continue;
      for (const [slug, col] of Object.entries(grcols)) { const n = num(rn[col]), dn = num(rd[col]); if (n === null || dn === null || dn === 0) continue; C.put(`${P}grad_rate_${sfx}`, y, slug, u, n, dn); }
    }
  }
  if (want('GR200')) for (const fy of range(2011, 2023)) {
    const y = fy - 1;
    await eachRow(rowsOf, `GR200_${yy2(fy)}`, ne, (r) => {
      for (const [sfx, pre] of [['bachelors', 'BA'], ['less_than_4yr', 'L4']]) { const n = num(r[pre + 'NC200']), d = num(r[pre + 'AC200']); if (n === null || d === null || d === 0) continue; C.put(`${P}grad_rate_200_${sfx}`, y, 'all', r.UNITID, n, d); }
    }, used);
  }
  if (want('OM')) {
    for (const fy of [2015, 2016]) {   // original layout: four entry cohorts, 6- and 8-year windows, no Pell split, no 4-year window; the four cohorts are summed
      const y = fy - 1; const acc = new Map();
      await eachRow(rowsOf, `OM${fy}`, ne, (r) => {
        if (!['1', '2', '3', '4'].includes((r.OMCHRT || '').trim())) return;
        let a = acc.get(r.UNITID); if (!a) acc.set(r.UNITID, (a = [0, 0, 0, 0]));
        ['OMAWDN6', 'OMACHT6', 'OMAWDN8', 'OMACHT8'].forEach((c, i) => { a[i] += num(r[c]) || 0; });
      }, used);
      for (const [u, [n6, d6, n8, d8]] of acc) for (const [w, n, d] of [[6, n6, d6], [8, n8, d8]]) if (d > 0) C.put(`${P}om_award_rate_${w}yr_all`, y, 'all', u, n, d);
    }
    for (const fy of range(2017, 2023)) {
      const y = fy - 1;
      await eachRow(rowsOf, `OM${fy}`, ne, (r) => {
        const hit = OM_COH.find(([, c]) => c === (r.OMCHRT || '').trim()); if (!hit) return;
        const d = num(r.OMACHRT); if (d === null || d === 0) return;
        for (const w of [4, 6, 8]) C.put(`${P}om_award_rate_${w}yr_${hit[0]}`, y, 'all', r.UNITID, num(r[`OMAWDN${w}`]), d);
      }, used);
    }
  }
  if (want('EFD')) for (const y of range(2010, 2023)) {
    await eachRow(rowsOf, `EF${y}D`, ne, (r) => {
      for (const [mid, nn, dd] of [['full_time', 'RET_NMF', 'RRFTCTA'], ['part_time', 'RET_NMP', 'RRPTCTA']]) { const n = num(r[nn]), d = num(r[dd]); if (n === null || d === null || d === 0) continue; C.put(`${P}retention_rate_${mid}`, y, 'all', r.UNITID, n, d); }
    }, used);
  }
  if (want('ADM')) for (const y of range(2014, 2023)) {
    await eachRow(rowsOf, `ADM${y}`, ne, (r) => {
      const u = r.UNITID, a = num(r.APPLCN), ad = num(r.ADMSSN), en = num(r.ENRLT); if (a === null || ad === null) return;
      C.put(`${P}admissions_applicants`, y, 'all', u, a); C.put(`${P}admissions_admitted`, y, 'all', u, ad);
      if (a > 0) C.put(`${P}admissions_admit_rate`, y, 'all', u, ad, a);
      if (ad > 0 && en !== null) C.put(`${P}admissions_yield`, y, 'all', u, en, ad);
    }, used);
  }
  if (want('SFA')) for (const fy of range(2011, 2023)) {
    const y = fy - 1;
    await eachRow(rowsOf, `SFA${yy2(fy - 1)}${yy2(fy)}`, ne, (r) => { const n = num(r.PGRNT_N), d = num(r.SCUGFFN); if (n === null || d === null || d === 0) return; C.put(`${P}pell_share_first_time`, y, 'all', r.UNITID, n, d); }, used);
  }
  const hrcols = { white: 'HRWHITT', black: 'HRBKAAT', hispanic: 'HRHISPT', asian: 'HRASIAT', aian: 'HRAIANT', nhpi: 'HRNHPIT', multiracial: 'HR2MORT' };
  if (want('STAFF')) for (const y of range(2012, 2023)) {
    await eachRow(rowsOf, `S${y}_OC`, ne, (r) => {
      const hit = STAFF_CATS.find(([, c]) => c === (r.STAFFCAT || '').trim()); if (!hit) return;
      const tot = num(r.HRTOTLT); if (tot === null) return; const u = r.UNITID, sid = hit[0];
      C.put(`${P}staff_${sid}_by_race_count`, y, 'all', u, tot); C.put(`${P}staff_${sid}_by_race_share`, y, 'all', u, tot, tot);
      for (const [slug, col] of Object.entries(hrcols)) { const v = num(r[col]); if (v === null) continue; C.put(`${P}staff_${sid}_by_race_count`, y, slug, u, v); C.put(`${P}staff_${sid}_by_race_share`, y, slug, u, v, tot); }
    }, used);
  }
  // pooled versions: numerators and denominators summed over the collections y-2..y per institution (documented pooled series)
  for (const mid of [...C.m.keys()]) {
    if (!(mid.startsWith(P + 'grad_rate_') || mid.startsWith(P + 'om_award_rate_8yr'))) continue;
    const base = C.m.get(mid); const years = [...new Set([...base.keys()].map((k) => Number(k.split('|')[0])))].sort((a, b) => a - b);
    const races = [...new Set([...base.keys()].map((k) => k.split('|')[1]))];
    for (const y of years) {
      if (!years.includes(y - 2) || !years.includes(y - 1)) continue;
      for (const race of races) {
        const units = new Map();
        for (const yy of [y - 2, y - 1, y]) for (const [u, { n, d }] of base.get(yy + '|' + race) || []) { const a = units.get(u) || { n: 0, d: 0 }; a.n += n; a.d += d; units.set(u, a); }
        for (const [u, a] of units) C.put(mid + '_pooled3yr', y, race, u, a.n, a.d);
      }
    }
  }
  return C;
}

/** round to 2 decimals the way the generator writes it (Python round: the exact binary value, an exact tie goes to the even last digit; JS toFixed picks the larger one) */
export function round2(x) {
  const s = x.toFixed(60), dot = s.indexOf('.');
  const tie = s[dot + 3] === '5' && /^0*$/.test(s.slice(dot + 4));
  const v = Number(s.slice(0, dot + 3)); const n = Math.round(Math.abs(v) * 100) * (x < 0 ? -1 : 1);
  if (!tie) return Number(x.toFixed(2));
  return (Math.abs(n) % 2 === 0 ? n : n + (x < 0 ? -1 : 1)) / 100;
}

/** aggregate the unit components to geographies: Map(`${mid}|${level}|${gid}|${year}|${race}`) -> { num, den, suppressed, value } (value null when suppressed or no row) */
export function aggregate(C, place) {
  const out = new Map();
  for (const [mid, cells] of C.m) {
    const meas = measureOf(mid); if (!meas) continue;
    for (const [k, byu] of cells) {
      const [ys, race] = k.split('|'); const year = Number(ys); const hdYear = year + (meas.ay ? 1 : 0);
      const acc = new Map();
      for (const [u, { n, d }] of byu) for (const [level, gid] of place(u, hdYear)) {
        const ak = level + '|' + gid; let a = acc.get(ak); if (!a) acc.set(ak, (a = { level, gid, num: 0, den: d === null ? null : 0 }));
        a.num += n; if (d !== null) a.den = (a.den || 0) + d;
      }
      for (const a of acc.values()) {
        const key = `${mid}|${a.level}|${a.gid}|${ys}|${race}`;
        if (meas.kind === 'count') { out.set(key, { num: a.num, den: null, suppressed: false, value: a.num }); continue; }
        if (a.den === null || a.den === 0) continue;   // no row
        const sup = a.den < MIN_DEN;
        out.set(key, { num: a.num, den: a.den, suppressed: sup, value: sup ? null : round2(100 * a.num / a.den) });
      }
    }
  }
  return out;
}

// ---------- compare ----------
const TRANSFORM = { count: 'sum_over_institutions', percent: 'pooled_share_100_x_sum_num_over_sum_den' };
/** one served row against the origin map; returns { res, origin, request, diag } */
export function deriveCell({ r, originMap, decimals }) {
  const meas = measureOf(r.id);
  const served = { value: typeof r.value === 'number' ? r.value : null, suppressed: r.s > 0, reason: r.why, decimals };
  const key = `${r.id}|${r.level}|${r.gid}|${r.year}|${r.race}`;
  const o = originMap.get(key);
  const request = `IPEDS files ${r.id} level=${r.level} geo=${r.gid} year=${r.year} race=${r.race}`;
  if (!o) {
    const origin = { found: false, value: null, moe: null, directlyPublished: false, transform: TRANSFORM[meas.kind], suppressByRule: null };
    const res = compareCell({ served, origin, backend: 'ipeds' });
    return { served, res, origin, request, diag: res.status === STATUS.MISMATCH ? { root_cause: 'no_origin_institution_data_for_cell', severity: null, note: 'no Nebraska institution of the unit reports this cell in the original files' } : null };
  }
  const hide = o.suppressed;   // the documented rule hides it: a served number is a violation
  const origin = { found: !hide, value: hide ? null : o.value, moe: null, directlyPublished: false, transform: TRANSFORM[meas.kind], suppressByRule: hide ? 'low_n_denominator_below_100' : null };
  const res = compareCell({ served, origin, backend: 'ipeds' });
  return { served, res, origin, request: request + ` num=${o.num} den=${o.den}`, diag: res.status === STATUS.MISMATCH ? { root_cause: hide ? 'served_value_where_denominator_below_100' : (res.sub === 'value_differs' ? 'value_differs_from_files' : res.sub), severity: null, note: hide ? `origin denominator ${o.den} < ${MIN_DEN}: the rule requires suppression` : `origin num=${o.num} den=${o.den}` } : null };
}

// ---------- the legacy fold series (no generator found in the repository) ----------
/** state-level share of bachelor's degrees by race (first major, CIPCODE 99, AWLEVEL 5) from one C<year>_A file: { race -> unrounded percent } */
export function bachelorsShares(rows) {
  const cols = Object.fromEntries(RACES.map(([s]) => [s, { white: 'CWHITT', black: 'CBKAAT', hispanic: 'CHISPT', asian: 'CASIAT', aian: 'CAIANT', nhpi: 'CNHPIT', multiracial: 'C2MORT' }[s]]));
  const sum = { all: 0, ...Object.fromEntries(Object.keys(cols).map((s) => [s, 0])) };
  for (const r of rows) { if (r.CIPCODE !== '99' || r.MAJORNUM !== '1' || r.AWLEVEL !== '5') continue; sum.all += num(r.CTOTALT) || 0; for (const [s, c] of Object.entries(cols)) sum[s] += num(r[c]) || 0; }
  if (!(sum.all > 0)) return {};
  return Object.fromEntries(Object.keys(cols).map((s) => [s, 100 * sum[s] / sum.all]));
}

// ---------- the run ----------
/** every original file a run reads: { name, path, publisher_url, size, sha256 } */
export function filesRead(names, dir = IPEDS_DIR) {
  return [...names].sort().map((n) => { const f = path.join(dir, n + '.zip'); return { name: n + '.zip', path: f, publisher_url: `${PUBLISHER}${n}.zip`, ...fingerprint(f) }; });
}

/** ctx: { manifest, levels, years, only, rec, log, outDir } */
export async function run(ctx) {
  const { manifest, levels, years, only, rec, log } = ctx;
  const ids = new Set(Object.keys(manifest).filter((id) => (ID_RX.test(id) || id === FOLD_ID) && manifest[id].origin?.system === SYSTEM && (!only || only.includes(id))));
  if (!ids.size) { log('ipeds: no series in scope'); return; }
  const used = new Set(); const missing = new Set();
  const rowsOf = (name, keep) => { const z = zipRowsOf(IPEDS_DIR, name, keep); if (!z) { missing.add(name); return null; } return z.rows; };
  const { hd, ne, fixes } = await loadHd(async (n, k) => { const r = rowsOf(n, k); if (r) used.add(n); return r; });
  log(`ipeds: HD loaded (${ne.size} Nebraska institutions ever, ${fixes.length} county-code repairs)`);
  const C = await buildComponents({ rowsOf: async (n, k) => rowsOf(n, k), ne, used });
  const originMap = aggregate(C, makePlacer(hd, siteGeo()));
  log(`ipeds: origin cells derived ${originMap.size}; files read ${used.size}; missing ${[...missing].join(',') || 'none'}`);
  const decimalsOf = (id) => manifest[id].decimals;
  const seen = new Set(); const fold = []; const foldLog = []; const mism = [];
  for await (const r of streamServed({ want: (id) => ids.has(id), levels })) {
    if (years && !years.includes(r.year)) continue;
    if (r.id === FOLD_ID) { fold.push(r); continue; }
    if (!measureOf(r.id)) { rec.unverifiableCell({ id: r.id, level: r.level, year: r.year, served: { value: typeof r.value === 'number' ? r.value : null, gid: r.gid, race: r.race }, reason: 'no_origin_rule_for_cell' }); continue; }
    seen.add(`${r.id}|${r.level}|${r.gid}|${r.year}|${r.race}`);
    const { served, res, origin, request, diag } = deriveCell({ r, originMap, decimals: decimalsOf(r.id) });
    rec.cell({ id: r.id, level: r.level, year: r.year, gid: r.gid, race: r.race, served: { ...served, gid: r.gid, race: r.race }, res, origin, request, diag });
    if (res.status === STATUS.MISMATCH) mism.push(JSON.stringify({ id: r.id, level: r.level, gid: r.gid, race: r.race, year: r.year, served: served.value, origin: origin.value, sub: res.sub, absDiff: res.absDiff, root_cause: diag?.root_cause ?? null, note: diag?.note ?? '', request }));
  }
  // fold series: derived with the project's own year convention (served year = academic-year START year -> file C<year+1>_A); a cell that does not reproduce stays UNVERIFIABLE
  // (there is no generator or documented rule for it, so a difference is not reported as a mismatch)
  const foldShares = new Map();
  for (const r of fold) {
    if (r.level !== 'state' || r.gid !== '31') { rec.unverifiableCell({ id: r.id, level: r.level, year: r.year, served: { value: r.value, gid: r.gid, race: r.race }, reason: 'no_origin_rule_for_cell' }); continue; }
    if (!foldShares.has(r.year)) {
      const src = rowsOf(`C${Number(r.year) + 1}_A`, ne); let sh = {};
      if (src) { used.add(`C${Number(r.year) + 1}_A`); const rows = []; for await (const x of src) rows.push(x); sh = bachelorsShares(rows); }
      foldShares.set(r.year, sh);
    }
    const v = foldShares.get(r.year)[r.race];
    const served = { value: r.value, suppressed: false, reason: null, decimals: decimalsOf(r.id) };
    if (typeof v !== 'number') { rec.unverifiableCell({ id: r.id, level: r.level, year: r.year, served: { ...served, gid: r.gid, race: r.race }, reason: 'no_origin_rule_for_cell' }); continue; }
    const origin = { found: true, value: v, moe: null, directlyPublished: false, transform: TRANSFORM.percent, suppressByRule: null };
    const res = compareCell({ served, origin, backend: 'ipeds' });
    foldLog.push({ year: r.year, race: r.race, served: r.value, origin: v, status: res.status, sub: res.sub });
    if (res.status === STATUS.MISMATCH) { rec.unverifiableCell({ id: r.id, level: r.level, year: r.year, served: { ...served, gid: r.gid, race: r.race }, reason: 'no_origin_rule_for_cell' }); continue; }
    rec.cell({ id: r.id, level: r.level, year: r.year, gid: r.gid, race: r.race, served: { ...served, gid: r.gid, race: r.race }, res, origin, request: `IPEDS C${Number(r.year) + 1}_A state race=${r.race}`, diag: null });
  }
  // coverage the other way round: origin cells the documented rules publish (count, or share with denominator >= 100) that the site does not serve
  const unserved = {}; const hidden = {};   // hidden: origin cells the documented rule suppresses (denominator < 100); the site correctly does not serve them
  for (const [k, o] of originMap) {
    if (o.suppressed && ids.has(k.split('|')[0])) { const h = (hidden[k.split('|')[0]] ??= { cells: 0, served: 0 }); h.cells++; if (seen.has(k)) h.served++; }
    if (o.suppressed || seen.has(k)) continue;
    const [id, level, , year] = k.split('|'); if ((levels && !levels.includes(level)) || (years && !years.includes(year)) || (only && !only.includes(id)) || !ids.has(id)) continue;
    const s = (unserved[id] ??= {}); s[level] = (s[level] || 0) + 1;
  }
  rec.noteOrigin(SYSTEM, 'IPEDS complete data files', 'NCES IPEDS 2009-2024 collections', null, 'file');
  ctx.ipedsFiles = filesRead(used);
  ctx.ipedsDetail = { files_missing: [...missing].sort(), origin_cells: originMap.size, origin_cells_not_served: unserved, origin_cells_suppressed_by_rule: hidden, duplicate_rows_last_wins: Object.fromEntries([...C.dups].sort()), hd_county_repairs: fixes, fold_series_attempt: foldLog };
  if (ctx.outDir) { fs.mkdirSync(ctx.outDir, { recursive: true }); fs.writeFileSync(path.join(ctx.outDir, 'ipeds-files.json'), JSON.stringify(ctx.ipedsFiles.map(({ path: _p, ...f }) => f), null, 1) + '\n'); fs.writeFileSync(path.join(ctx.outDir, 'ipeds-mismatch-cells.jsonl'), mism.length ? mism.join('\n') + '\n' : ''); fs.writeFileSync(path.join(ctx.outDir, 'ipeds-detail.json'), JSON.stringify(ctx.ipedsDetail, null, 1) + '\n'); }
  log(`ipeds: ${ctx.ipedsFiles.length} original files fingerprinted (${ctx.ipedsFiles.reduce((a, f) => a + f.size, 0)} bytes)`);
}
