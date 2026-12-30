// source-verify / lib / backends / qcew.mjs   (Wave 2B: BLS Quarterly Census of Employment and Wages, Nebraska state + counties)
// Origin rules (BLS QCEW open data, documented at https://www.bls.gov/cew/additional-resources/open-data/):
//   * 2014 and later: the QCEW open-data API area slices https://data.bls.gov/cew/data/api/<year>/a/area/<area_fips>.csv (keyless) are the origin; the establishment size slices
//     https://data.bls.gov/cew/data/api/<year>/1/size/<size>.csv (first quarter, 2014+). The API is preferred over the bulk file wherever it exists.
//   * 2010-2013: the API has no slices (404); the ORIGINAL annual by-area files https://data.bls.gov/cew/data/files/<year>/csv/<year>_annual_by_area.zip are read in place
//     (member '<year>.annual.by_area/<year>.annual <area> <name>.csv').
//   * rows: agglvl 50 (state) / 70 (county) = total covered (own 0), 51 / 71 = by ownership (own 1 federal, 2 state, 3 local, 5 private), 54 / 74 = NAICS sector within private (own 5); size_code 0;
//     disclosure_code N = withheld by BLS (no value); a county / state average weekly wage is undefined at zero employment.
//   * served fields: annual_avg_estabs (estabs_count in the 2010-2013 files), annual_avg_emplvl, total_annual_wages, annual_avg_wkly_wage; first-quarter size slices: qtrly_estabs and
//     the mean of the three monthly employment levels (rounded).
// The generator reads the same rows through a 'slim' copy; this backend does not use it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { compareCell, STATUS } from '../compare.mjs';
import { cachedGet } from '../cache.mjs';
import { streamServed, zipIndex, zipRead, csvSplit, fingerprint } from './wave2b-common.mjs';

export const SYSTEM = 'bls-qcew';
export const QCEW_ID_RX = /^qcew_/;
export const ZIP_DIR = process.env.QCEW_ZIP_DIR || 'C:/Users/meeha/gate-scratch/source-cache/bls-qcew';
const API = 'https://data.bls.gov/cew/data/api';
const TITLES_URL = 'https://data.bls.gov/cew/doc/titles/industry/industry_titles.csv';
const OWN = { 'all ownerships': '0', 'federal government': '1', 'state government': '2', 'local government': '3', 'private sector': '5' };
const SIZE = { 'Fewer than 5 employees': '1', '5 to 9 employees': '2', '10 to 19 employees': '3', '20 to 49 employees': '4', '50 to 99 employees': '5', '100 to 249 employees': '6', '250 to 499 employees': '7', '500 to 999 employees': '8', '1,000 or more employees': '9' };
const FIELD = { qcew_establishments: ['annual_avg_estabs', 'annual_avg_estabs_count'], qcew_employment: ['annual_avg_emplvl'], qcew_total_wages: ['total_annual_wages'], qcew_avg_weekly_wage: ['annual_avg_wkly_wage'] };
const KEEP = new Set(['50', '51', '54', '70', '71', '74']);

/** area slice / zip member text -> Map(`agglvl|own|industry` -> { disc, f: {field: string} }) for the aggregation levels the site serves (size_code 0) */
export function parseArea(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const h = csvSplit(lines[0]); const ix = Object.fromEntries(h.map((c, i) => [c.trim(), i]));
  for (const c of ['area_fips', 'own_code', 'industry_code', 'agglvl_code', 'size_code', 'disclosure_code']) if (!(c in ix)) throw new Error('QCEW header lacks ' + c);
  const out = new Map();
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue; const r = csvSplit(lines[i]);
    if (r[ix.size_code] !== '0' || !KEEP.has(r[ix.agglvl_code])) continue;
    const f = {}; for (const c of Object.keys(ix)) if (c.startsWith('annual_avg') || c === 'total_annual_wages') f[c] = r[ix[c]];
    out.set(`${r[ix.agglvl_code]}|${r[ix.own_code]}|${r[ix.industry_code]}`, { disc: (r[ix.disclosure_code] || '').trim(), f });
  }
  return out;
}
/** first-quarter size slice -> the Nebraska statewide private all-industry row (agglvl 61, own 5, industry 10) or null */
export function parseSize(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/); const h = csvSplit(lines[0]); const ix = Object.fromEntries(h.map((c, i) => [c.trim(), i]));
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue; const r = csvSplit(lines[i]);
    if (r[ix.area_fips] === '31000' && r[ix.agglvl_code] === '61' && r[ix.own_code] === '5' && r[ix.industry_code] === '10') {
      const f = {}; for (const c of ['qtrly_estabs', 'month1_emplvl', 'month2_emplvl', 'month3_emplvl']) f[c] = r[ix[c]];
      return { disc: (r[ix.disclosure_code] || '').trim(), f };
    }
  }
  return null;
}

/** keep only the rows this backend can use before an API body is cached, and remember the fingerprint of the raw response (provenance) */
const scrubArea = (text) => {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/); const h = csvSplit(lines[0]); const ia = h.indexOf('agglvl_code'), is = h.indexOf('size_code');
  const keep = [lines[0]]; for (let i = 1; i < lines.length; i++) { if (!lines[i]) continue; const r = csvSplit(lines[i]); if (r[is] === '0' && KEEP.has(r[ia])) keep.push(lines[i]); }
  return { raw_sha256: crypto.createHash('sha256').update(text).digest('hex'), raw_bytes: Buffer.byteLength(text), csv: keep.join('\n') };
};
const scrubSize = (text) => {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/); const h = csvSplit(lines[0]); const ia = h.indexOf('area_fips');
  const keep = [lines[0]]; for (let i = 1; i < lines.length; i++) { if (lines[i] && csvSplit(lines[i])[ia] === '31000') keep.push(lines[i]); }
  return { raw_sha256: crypto.createHash('sha256').update(text).digest('hex'), raw_bytes: Buffer.byteLength(text), csv: keep.join('\n') };
};

export function makeSource({ rec, log }) {
  const prov = { api: new Map(), zips: new Map() };
  let titles = null;
  const areaMemo = new Map();
  async function industryTitles() {
    if (titles) return titles;
    const r = await cachedGet({ source: 'bls-qcew', vintage: 'doc', url: TITLES_URL, parse: 'text', gapMs: 500 });
    if (r.status !== 'ok') return (titles = { byTitle: new Map(), missing: r.status });
    const body = typeof r.body === 'string' ? r.body : r.body.csv;
    const lines = body.replace(/^\uFEFF/, '').split(/\r?\n/); const h = csvSplit(lines[0]); const ic = h.indexOf('industry_code'), it = h.indexOf('industry_title');
    const byTitle = new Map(); const dup = new Set();
    for (let i = 1; i < lines.length; i++) { if (!lines[i]) continue; const r2 = csvSplit(lines[i]); if (!/^\d{2}(-\d{2})?$/.test(r2[ic]) || r2[ic] === '10' || r2[ic] === '99') continue;   // NAICS sector codes only (supersector rows 10xx repeat the same titles; 10 = total, 99 = unclassified)
    const t = r2[it].replace(/^(NAICS )?[\d-]+ /, ''); if (byTitle.has(t) && byTitle.get(t) !== r2[ic]) dup.add(t); else byTitle.set(t, r2[ic]); }
    for (const d of dup) byTitle.delete(d);
    return (titles = { byTitle, missing: null });
  }
  /** the parsed rows of one (year, area): { status: 'ok'|'nf'|'missing'|'blocked', rows } */
  async function area(year, a) {
    const k = year + '|' + a; if (areaMemo.has(k)) return areaMemo.get(k);
    let out;
    if (year <= 2013) {
      const zf = path.join(ZIP_DIR, String(year), `${year}_annual_by_area.zip`);
      let z = prov.zips.get(zf);
      if (!z) { z = { idx: zipIndex(zf), byArea: null }; z.byArea = new Map(); for (const n of z.idx.entries.keys()) { const m = /\.annual (\d{5}) /.exec(n); if (m) z.byArea.set(m[1], n); } prov.zips.set(zf, z); }
      const name = z.byArea.get(a);
      out = name ? { status: 'ok', rows: parseArea(zipRead(z.idx, z.idx.entries.get(name)).toString('utf8')) } : { status: 'nf', rows: null };
    } else {
      const r = await cachedGet({ source: 'bls-qcew', vintage: String(year), url: `${API}/${year}/a/area/${a}.csv`, parse: 'text', gapMs: 500, scrub: scrubArea });
      if (r.status === 'ok') { rec.noteOrigin(SYSTEM, 'QCEW open data API area slices', String(year), r.fetched_at, r.from); prov.api.set(`${year}|${a}`, { raw_sha256: r.body.raw_sha256, raw_bytes: r.body.raw_bytes, fetched_at: r.fetched_at }); }
      out = r.status === 'ok' ? { status: 'ok', rows: parseArea(r.body.csv) } : { status: r.status, rows: null };
    }
    if (areaMemo.size > 200) areaMemo.delete(areaMemo.keys().next().value);
    areaMemo.set(k, out); return out;
  }
  const sizeMemo = new Map();
  async function size(year, s) {
    const k = year + '|' + s; if (sizeMemo.has(k)) return sizeMemo.get(k);
    const r = await cachedGet({ source: 'bls-qcew', vintage: String(year), url: `${API}/${year}/1/size/${s}.csv`, parse: 'text', gapMs: 500, scrub: scrubSize });
    if (r.status === 'ok') rec.noteOrigin(SYSTEM, 'QCEW open data API size slices', String(year), r.fetched_at, r.from);
    const out = r.status === 'ok' ? { status: 'ok', row: parseSize(r.body.csv) } : { status: r.status, row: null };
    sizeMemo.set(k, out); return out;
  }
  return { industryTitles, area, size, prov };
}

const T_ANNUAL = null;   // published value, no transform
const intOf = (x) => { const s = String(x ?? '').trim(); return s === '' ? null : Math.trunc(Number(s)); };

/** one served cell -> { origin, request, why } */
export async function deriveCell({ r, src, titles }) {
  const isSize = /^qcew_(establishments|employment)_by_size$/.test(r.id);
  if (isSize) {
    const s = SIZE[r.meas]; if (!s || r.level !== 'state') return { unver: 'no_origin_rule_for_cell' };
    const sz = await src.size(Number(r.year), s);
    if (sz.status === 'missing') return { unver: 'cache_miss_offline' };
    if (sz.status === 'blocked') return { unver: 'source_blocked' };
    if (sz.status !== 'ok') return { unver: 'origin_not_published' };
    const request = `data.bls.gov/cew/data/api/${r.year}/1/size/${s}.csv area 31000 agglvl 61 own 5 industry 10`;
    if (!sz.row) return { origin: { found: false, value: null }, request, why: 'no_row_in_size_slice' };
    if (sz.row.disc === 'N') return { origin: { found: false, value: null }, request, why: 'disclosure_N' };
    const f = sz.row.f;
    const v = r.id === 'qcew_establishments_by_size' ? intOf(f.qtrly_estabs) : Math.round((Number(f.month1_emplvl) + Number(f.month2_emplvl) + Number(f.month3_emplvl)) / 3);
    return { origin: { found: v !== null && Number.isFinite(v), value: v, directlyPublished: r.id === 'qcew_establishments_by_size', transform: r.id === 'qcew_establishments_by_size' ? null : 'mean_of_3_monthly_levels', suppressByRule: null }, request };
  }
  const fields = FIELD[r.id]; if (!fields) return { unver: 'no_origin_rule_for_cell' };
  if (r.level !== 'state' && r.level !== 'county') return { unver: 'no_origin_rule_for_cell' };
  const area = r.level === 'state' ? (r.gid === '31' ? '31000' : null) : (/^31\d{3}$/.test(r.gid) ? r.gid : null);
  if (!area) return { unver: 'no_origin_rule_for_cell' };
  // measure -> aggregation level / ownership / industry
  let own, ind, kind;
  const mO = /^All industries, (.+)$/.exec(r.meas); const mS = /^Private sector: (.+)$/.exec(r.meas);
  if (mO && OWN[mO[1]] !== undefined) { own = OWN[mO[1]]; ind = '10'; kind = own === '0' ? 'total' : 'own'; }
  else if (mS) { own = '5'; ind = titles.byTitle.get(mS[1]); kind = 'sector'; if (!ind) return { unver: 'no_origin_rule_for_cell' }; if (r.id === 'qcew_total_wages') return { unver: 'no_origin_rule_for_cell' }; }
  else return { unver: 'no_origin_rule_for_cell' };
  const agg = (r.level === 'state' ? { total: '50', own: '51', sector: '54' } : { total: '70', own: '71', sector: '74' })[kind];   // QCEW: 50/51/54 = state (area 31000), 70/71/74 = county
  const A = await src.area(Number(r.year), area);
  if (A.status === 'missing') return { unver: 'cache_miss_offline' };
  if (A.status === 'blocked') return { unver: 'source_blocked' };
  if (A.status !== 'ok') return { unver: 'origin_not_published' };
  const request = Number(r.year) <= 2013 ? `${r.year}_annual_by_area.zip member area ${area} agglvl ${agg} own ${own} industry ${ind}` : `data.bls.gov/cew/data/api/${r.year}/a/area/${area}.csv agglvl ${agg} own ${own} industry ${ind}`;
  const row = A.rows.get(`${agg}|${own}|${ind}`);
  if (!row) return { origin: { found: false, value: null }, request, why: 'no_row_in_area_slice' };
  if (row.disc === 'N') return { origin: { found: false, value: null }, request, why: 'disclosure_N' };
  const fld = fields.find((c) => c in row.f);
  const v = intOf(row.f[fld]);
  if (r.id === 'qcew_avg_weekly_wage' && (row.f.annual_avg_emplvl ?? '').trim() !== '' && Number(row.f.annual_avg_emplvl) === 0) return { origin: { found: v !== null, value: v, directlyPublished: true, transform: T_ANNUAL, suppressByRule: 'zero_employment_wage_undefined' }, request };
  return { origin: { found: v !== null, value: v, directlyPublished: true, transform: T_ANNUAL, suppressByRule: null }, request };
}

/** ctx: { manifest, levels, years, only, rec, log } */
export async function run(ctx) {
  const { manifest, levels, years, only, rec, log } = ctx;
  const ids = new Set(Object.keys(manifest).filter((id) => QCEW_ID_RX.test(id) && manifest[id].origin?.system === SYSTEM && (!only || only.includes(id))));
  if (!ids.size) { log('qcew: no series in scope'); return; }
  const src = makeSource({ rec, log }); const titles = await src.industryTitles();
  const rows = [];
  for await (const r of streamServed({ want: (id) => ids.has(id), levels })) { if (years && !years.includes(r.year)) continue; rows.push(r); }
  rows.sort((a, b) => a.year.localeCompare(b.year) || a.gid.localeCompare(b.gid));   // year-major, area-major: one area slice at a time
  let n = 0;
  for (const r of rows) {
    const served = { value: typeof r.value === 'number' ? r.value : null, suppressed: r.s > 0, reason: r.why, decimals: manifest[r.id].decimals };
    const sv = { ...served, gid: r.gid, race: r.race };
    const d = await deriveCell({ r, src, titles });
    if (d.unver) { rec.unverifiableCell({ id: r.id, level: r.level, year: r.year, served: sv, reason: d.unver }); continue; }
    // average weekly wage hidden by the documented zero-employment rule: the origin has a value, the rule hides it
    const res = compareCell({ served, origin: d.origin, backend: 'qcew' });
    rec.cell({ id: r.id, level: r.level, year: r.year, gid: r.gid, race: r.race, served: sv, res, origin: d.origin, request: d.request, diag: res.status === STATUS.MISMATCH ? { root_cause: d.why || res.sub, severity: null, note: r.meas ? `measure=${r.meas}` : '' } : null });
    if (++n % 100000 === 0) log(`qcew ${n} cells`);
  }
  ctx.qcewProvenance = { api_slices: src.prov.api.size, zips: [...src.prov.zips.keys()].map((f) => ({ file: path.basename(f), ...fingerprint(f) })) };
  log(`qcew: ${n} cells; api slices used ${src.prov.api.size}; zips ${src.prov.zips.size}`);
}
