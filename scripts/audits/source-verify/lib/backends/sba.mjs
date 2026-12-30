// source-verify / lib / backends / sba.mjs   (Wave 2B: SBA FOIA loan files, series ppp_*, sba7a_*, sba504_*, eidl_covid_*)
// Re-derives every served cell from the ORIGINAL publisher files (data.sba.gov), independently of the project's staging code:
//   7(a) / 504 FOIA   https://data.sba.gov/dataset/7a-504-foia   (FOIA_7a_FY2010_FY2019, FOIA_7a_FY2020_Present, FOIA_504_FY2010_Present, as of 2026-09-30)
//   PPP FOIA          https://data.sba.gov/dataset/ppp-foia      (public_150k_plus + public_up_to_150k_1..12, as of 2024-09-30)
//   COVID-19 EIDL     https://data.sba.gov/dataset/covid-19-eidl (april-2021-delivery-of-eidl-data-through-november-2020.zip: DATA Act loan actions 2020-04-02..2020-11-14)
// Publisher has no API (the data.sba.gov portal is Drupal; /api/3/action answers 404), so the files are the origin.
// Documented rules the series follow (docs: scripts/data-pull/econ_dev/credit/README.md "Rules that matter" and the series labels):
//   * a Nebraska loan is a loan whose BORROWER (EIDL: recipient) state is NE; EIDL loans are placed by primary place of performance NE** and need net face value above 0;
//   * county = project county when the project state is NE (EIDL: county code of the place of performance); place = borrower mailing city matched exactly (normalised) to a site place
//     (bridge names lose a trailing ' CDP'); ZIP = first 5 digits of the borrower ZIP matched to a site ZCTA id; a loan that does not match stays in the state (and county) totals;
//   * 7(a)/504: approval federal fiscal year 2010..2026; gross approval, SBA guaranteed approval (7(a)), third-party dollars (504), jobs supported; the average loan needs 5 or more loans;
//   * PPP: approval year from DateApproved (2020, 2021) and pooled 2020-2021; race from the Race field (Unanswered = not_reported), hispanic from Ethnicity = Hispanic or Latino (overlaps);
//     dollars = InitialApprovalAmount; shares of ALL loans need a base of 100 or more loans, shares of REPORTED loans need 100 or more loans with race (hispanic: ethnicity) reported;
//     below county only the pooled series, and only groups with at least one loan, are served; state and county carry every group, zeros included.
// Cells the origin lists but the site does not serve are counted (not a mismatch; `ctx.sbaDetail.not_served`), a served cell with no origin loans is a mismatch.
import fs from 'node:fs';
import path from 'node:path';
import { compareCell, STATUS } from '../compare.mjs';
import { streamServed, fingerprint } from './wave2b-common.mjs';
import { scanAll } from './sba-scan.mjs';
import { PUBLIC_DATA, SCRATCH_DIR, atomicWrite } from '../paths.mjs';

export const SYSTEM = 'sba-foia';
export const SBA_ID_RX = /^(ppp_|sba7a_|sba504_|eidl_covid_)/;
export const FILES_DIR = process.env.SBA_FILES_DIR || 'C:/Users/meeha/gate-scratch/source-files/sba';
export const CACHE_DIR = process.env.SBA_CACHE_DIR || path.join(SCRATCH_DIR, 'w2b-sba');
export const CACHE_FILE = path.join(CACHE_DIR, 'ne-rows.json');
const B = 'https://data.sba.gov/sites/default/files/';
export const PUBLISHER_URL = (name) => /^FOIA_/.test(name) ? B + 'uploaded_resources/' + name : /^public_/.test(name) ? B + 'distribution/SBA-OCA-2022-07-001/' + name : B + 'distribution/SBA-ODA-2022-08-002/' + name;
const DIRS = { foia: path.join(FILES_DIR, 'foia-asof-2026-09-30'), ppp: path.join(FILES_DIR, 'ppp-asof-2024-09-30'), eidl: path.join(FILES_DIR, 'eidl-2021-04') };

// ---------- geography references (public/data, read as references only) ----------
const readJson = (f) => JSON.parse(fs.readFileSync(path.join(PUBLIC_DATA, f), 'utf8').replace(/^\uFEFF/, ''));
export const normCity = (s) => String(s ?? '').toUpperCase().replace(/SAINT/g, 'ST').replace(/FORT/g, 'FT').replace(/MOUNT/g, 'MT').replace(/[^A-Z0-9]/g, '');
export function loadGeo({ crosswalk = readJson('geo_crosswalk.json'), bridge = readJson('geo_place_bridge.json') } = {}) {
  const county = new Map(), countyName = new Map(), zcta = new Set(), place = new Map(), placeName = new Map();
  for (const e of crosswalk) {
    if (e.geography_type === 'county') { county.set(e.name.replace(/ County, NE$/, '').toUpperCase(), e.geography_id); countyName.set(e.geography_id, e.name); }
    else if (e.geography_type === 'zcta') zcta.add(e.geography_id);
  }
  const collisions = [];
  for (const b of bridge) { const k = normCity(String(b.name).replace(/\s+CDP$/i, '')); if (place.has(k)) collisions.push(k); place.set(k, b.city_id); placeName.set(b.city_id, b.name); }
  return { county, countyName, zcta, place, collisions };
}
const geoOf = (G, { city, zip, county, pstate, countyFromPlaceOfPerformance = null, withLocal = true }) => {
  const out = [['state', '31']];
  const cid = countyFromPlaceOfPerformance ?? (pstate === 'NE' ? G.county.get(String(county ?? '').trim().toUpperCase()) : null);
  if (cid) out.push(['county', cid]);
  if (withLocal) {
    const p = G.place.get(normCity(city)); if (p) out.push(['place', p]);
    const z = String(zip ?? '').trim().slice(0, 5); if (G.zcta.has(z)) out.push(['zcta', z]);
  }
  return out;
};

// ---------- the scan cache (fingerprints of the originals inside) ----------
export function loadCache({ log = () => {}, build = true } = {}) {
  if (fs.existsSync(CACHE_FILE)) return JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
  return null;
}
export async function buildCache({ log = () => {} } = {}) {
  for (const d of Object.values(DIRS)) if (!fs.existsSync(d)) throw new Error('SBA originals folder missing: ' + d);
  const scan = await scanAll({ dirs: DIRS, fp: fingerprint, log });
  atomicWrite(CACHE_FILE, JSON.stringify(scan));
  return scan;
}

// ---------- aggregation of the origin rows ----------
const YEARS_SBA = Array.from({ length: 17 }, (_, i) => 2010 + i);
const RACE_MAP = { 'Black or African American': 'black', White: 'white', Asian: 'asian', 'American Indian or Alaska Native': 'aian', 'Eskimo & Aleut': 'aian', 'Native Hawaiian or Other Pacific Islander': 'nhpi', Unanswered: 'not_reported' };
export const GROUPS = ['all', 'black', 'white', 'asian', 'aian', 'nhpi', 'hispanic', 'not_reported'];
const z4 = () => ({ n: 0, gross: 0, guar: 0, third: 0, jobs: 0 });

/** FOIA rows -> Map(`prog|level|gid|fy` -> sums) ; also the audit counters */
export function aggFoia(rows, G) {
  const agg = new Map(); const audit = { loans: 0, fy_out_of_range: 0, other_program: 0, no_place: 0, no_zcta: 0, no_county: 0 };
  for (const r of rows) {
    const prog = r.prog === '504' ? '504' : r.prog === '7A' ? '7A' : null;
    if (!prog) { audit.other_program++; continue; }
    const fy = Number(r.fy); if (!Number.isInteger(fy) || fy < 2010 || fy > 2026) { audit.fy_out_of_range++; continue; }
    audit.loans++;
    const geos = geoOf(G, { city: r.city, zip: r.zip, county: r.county, pstate: r.pstate });
    const lv = new Set(geos.map((g) => g[0])); if (!lv.has('place')) audit.no_place++; if (!lv.has('zcta')) audit.no_zcta++; if (!lv.has('county')) audit.no_county++;
    for (const [level, gid] of geos) {
      const k = `${prog}|${level}|${gid}|${fy}`; let a = agg.get(k); if (!a) agg.set(k, a = z4());
      a.n++; a.gross += r.gross; a.guar += r.guar; a.third += r.third; a.jobs += r.jobs;
    }
  }
  return { agg, audit };
}

/** PPP rows -> Map(`level|gid|period|group` -> { n, usd, jobs }), totals Map(`level|gid|period` -> { race_n, race_usd, eth_n, eth_usd }) */
export function aggPpp(rows, G) {
  const agg = new Map(), tot = new Map(); const audit = { loans: 0, year_out_of_range: 0, no_place: 0, no_zcta: 0, no_county: 0 }; const unknownRace = {};
  for (const r of rows) {
    const yr = r.date.slice(-4); if (yr !== '2020' && yr !== '2021') { audit.year_out_of_range++; continue; }
    let race = RACE_MAP[r.race]; if (race === undefined) { unknownRace[r.race] = (unknownRace[r.race] || 0) + 1; race = 'other'; }
    const hisp = r.eth === 'Hispanic or Latino', ethRep = r.eth !== 'Unknown/NotStated';
    audit.loans++;
    const geos = geoOf(G, { city: r.city, zip: r.zip, county: r.county, pstate: r.pstate });
    const lv = new Set(geos.map((g) => g[0])); if (!lv.has('place')) audit.no_place++; if (!lv.has('zcta')) audit.no_zcta++; if (!lv.has('county')) audit.no_county++;
    const groups = ['all', race, ...(hisp ? ['hispanic'] : [])];
    for (const [level, gid] of geos) {
      for (const per of [yr, 'pooled']) {
        for (const g of groups) { const k = `${level}|${gid}|${per}|${g}`; let a = agg.get(k); if (!a) agg.set(k, a = { n: 0, usd: 0, jobs: 0 }); a.n++; a.usd += r.amt; a.jobs += r.jobs; }
        const tk = `${level}|${gid}|${per}`; let t = tot.get(tk); if (!t) tot.set(tk, t = { race_n: 0, race_usd: 0, eth_n: 0, eth_usd: 0 });
        if (race !== 'not_reported') { t.race_n++; t.race_usd += r.amt; }
        if (ethRep) { t.eth_n++; t.eth_usd += r.amt; }
      }
    }
  }
  return { agg, tot, audit, unknownRace };
}

/** EIDL action rows -> Map(`level|gid` -> { n, usd }) following the documented rule: net per loan (FAIN) = sum of face value over its actions, loan counts when the net is above 0 */
export function aggEidl(rows, G) {
  const byFain = new Map();
  for (const r of rows) { let L = byFain.get(r.fain); if (!L) byFain.set(r.fain, L = { net: 0, first: r, n: 0, addr: new Set() }); L.net += r.face; L.n++; L.addr.add(`${r.city}|${r.zip5}|${r.pop}`); }
  const agg = new Map(); const audit = { fains: byFain.size, net_not_positive: 0, pop_not_ne_county: 0, loans: 0, no_county: 0, recipient_not_ne: 0, no_place: 0, no_zcta: 0, fains_with_changing_address: 0 };
  for (const L of byFain.values()) {
    if (L.addr.size > 1) audit.fains_with_changing_address++;
    if (!(L.net > 0)) { audit.net_not_positive++; continue; }
    const r = L.first;
    if (!r.pop.startsWith('NE**')) { audit.pop_not_ne_county++; continue; }
    audit.loans++;
    const cid = '31' + r.pop.slice(4, 7); const county = G.countyName.has(cid) ? cid : null; if (!county) audit.no_county++;
    const local = r.st === 'NE'; if (!local) audit.recipient_not_ne++;
    const geos = geoOf(G, { city: r.city, zip: r.zip5, countyFromPlaceOfPerformance: county, withLocal: local });
    const lv = new Set(geos.map((g) => g[0])); if (local && !lv.has('place')) audit.no_place++; if (local && !lv.has('zcta')) audit.no_zcta++;
    for (const [level, gid] of geos) { const k = `${level}|${gid}`; let a = agg.get(k); if (!a) agg.set(k, a = { n: 0, usd: 0 }); a.n++; a.usd += L.net; }
  }
  return { agg, audit };
}

// ---------- expected served cells (what the origin says each series should carry) ----------
// the origin value is kept UNROUNDED: compareCell's half-unit tolerance (0.005 for the two decimals the files are written with) then accepts a tie such as x.125 served as x.12 (the generator
// rounds the binary float half to even), where rounding the origin half up would flag a 0.01 difference that is only a tie-break convention
const rnd2 = (x) => x;
const FOIA_FIELDS = { loans: ['n', 'count'], gross_approval_usd: ['gross', 'sum'], guaranteed_usd: ['guar', 'sum'], third_party_usd: ['third', 'sum'], jobs_supported: ['jobs', 'sum'] };

/** `key -> { value, transform }` for every cell the documented rules serve (key = id|level|year|gid|race) */
export function expectedFoia(agg, G) {
  const out = new Map();
  const geoList = [['state', '31'], ...[...G.countyName.keys()].sort().map((c) => ['county', c])];
  const placed = new Set(); for (const k of agg.keys()) { const [, level, gid] = k.split('|'); if (level === 'place' || level === 'zcta') placed.add(`${level}|${gid}`); }
  for (const prog of ['7A', '504']) {
    const pre = prog === '7A' ? 'sba7a_' : 'sba504_';
    for (const g of [...geoList.map((x) => x.join('|')), ...[...placed].sort()]) {
      const [level, gid] = g.split('|');
      for (const fy of YEARS_SBA) {
        const a = agg.get(`${prog}|${level}|${gid}|${fy}`) ?? z4(); if (a.n === 0 && (level === 'place' || level === 'zcta')) continue;
        const put = (suffix, value, transform) => out.set(`${pre}${suffix}|${level}|${fy}|${gid}|all`, { value, transform });
        put('loans', a.n, 'count_of_loan_records'); put('gross_approval_usd', rnd2(a.gross), 'sum_of_loan_records');
        if (prog === '7A') put('guaranteed_usd', rnd2(a.guar), 'sum_of_loan_records'); else put('third_party_usd', rnd2(a.third), 'sum_of_loan_records');
        put('jobs_supported', a.jobs, 'sum_of_loan_records');
        if (a.n >= 5) put('avg_loan_usd', rnd2(a.gross / a.n), 'mean_of_loan_records');
      }
    }
  }
  return out;
}

export function expectedPpp(agg, tot, G) {
  const out = new Map();
  const geos = new Set(); for (const k of agg.keys()) { const [level, gid] = k.split('|'); geos.add(`${level}|${gid}`); }
  const geoList = [['state', '31'].join('|'), ...[...G.countyName.keys()].sort().map((c) => 'county|' + c), ...[...geos].filter((g) => g.startsWith('place|') || g.startsWith('zcta|')).sort()];
  for (const g of geoList) {
    const [level, gid] = g.split('|');
    for (const [per, year] of [['2020', 2020], ['2021', 2021], ['pooled', 2021]]) {
      const pooled = per === 'pooled'; if ((level === 'place' || level === 'zcta') && !pooled) continue;
      const sfx = pooled ? '_2020_2021' : '';
      const allg = agg.get(`${level}|${gid}|${per}|all`) ?? { n: 0, usd: 0, jobs: 0 };
      const T = tot.get(`${level}|${gid}|${per}`) ?? { race_n: 0, race_usd: 0, eth_n: 0, eth_usd: 0 };
      if (allg.n === 0 && (level === 'place' || level === 'zcta')) continue;
      for (const grp of GROUPS) {
        const a = agg.get(`${level}|${gid}|${per}|${grp}`) ?? { n: 0, usd: 0, jobs: 0 }; const n = a.n;
        if (n === 0 && (level === 'place' || level === 'zcta')) continue;
        const put = (id, value, transform) => out.set(`${id}${sfx}|${level}|${year}|${gid}|${grp}`, { value, transform });
        put('ppp_loans', n, 'count_of_loan_records'); put('ppp_amount_usd', rnd2(a.usd), 'sum_of_loan_records'); put('ppp_jobs_reported', a.jobs, 'sum_of_loan_records');
        if (n >= 5) put('ppp_avg_loan_usd', rnd2(a.usd / n), 'mean_of_loan_records');
        if (grp === 'all') continue;
        const N = allg.n;
        if (N >= 100) { put('ppp_loan_share_of_all', rnd2(100 * n / N), 'share_pct_of_loan_records'); if (allg.usd) put('ppp_dollar_share_of_all', rnd2(100 * a.usd / allg.usd), 'share_pct_of_loan_records'); }
        if (grp === 'not_reported') continue;
        const baseN = grp === 'hispanic' ? T.eth_n : T.race_n, baseUsd = grp === 'hispanic' ? T.eth_usd : T.race_usd;
        if (baseN >= 100) { put('ppp_loan_share_of_reported', rnd2(100 * n / baseN), 'share_pct_of_loan_records'); if (baseUsd) put('ppp_dollar_share_of_reported', rnd2(100 * a.usd / baseUsd), 'share_pct_of_loan_records'); }
      }
    }
  }
  return out;
}

export function expectedEidl(agg, G) {
  const out = new Map();
  const geos = new Set(); for (const k of agg.keys()) geos.add(k);
  const geoList = ['state|31', ...[...G.countyName.keys()].sort().map((c) => 'county|' + c), ...[...geos].filter((g) => g.startsWith('place|') || g.startsWith('zcta|')).sort()];
  for (const g of geoList) {
    const [level, gid] = g.split('|'); const a = agg.get(g) ?? { n: 0, usd: 0 }; if (a.n === 0 && (level === 'place' || level === 'zcta')) continue;
    out.set(`eidl_covid_loans|${level}|2020|${gid}|all`, { value: a.n, transform: 'count_of_loan_records' });
    out.set(`eidl_covid_amount_usd|${level}|2020|${gid}|all`, { value: rnd2(a.usd), transform: 'sum_of_loan_records' });
    if (a.n >= 5) out.set(`eidl_covid_avg_loan_usd|${level}|2020|${gid}|all`, { value: rnd2(a.usd / a.n), transform: 'mean_of_loan_records' });
  }
  return out;
}

/** the cache -> every expected cell + audits */
export function deriveAll(cache, G) {
  const foiaRows = cache.foia.flatMap((f) => f.rows), pppRows = cache.ppp.flatMap((f) => f.rows), eidlRows = cache.eidl ? cache.eidl.members.flatMap((m) => m.rows) : [];
  const f = aggFoia(foiaRows, G), p = aggPpp(pppRows, G), e = aggEidl(eidlRows, G);
  const expected = new Map([...expectedFoia(f.agg, G), ...expectedPpp(p.agg, p.tot, G), ...expectedEidl(e.agg, G)]);
  return { expected, audit: { foia: f.audit, ppp: p.audit, eidl: e.audit, unknownRace: p.unknownRace } };
}

const COUNT_LIKE = /^(ppp_loans|ppp_amount_usd|ppp_jobs_reported|sba(7a|504)_(loans|gross_approval_usd|guaranteed_usd|third_party_usd|jobs_supported)|eidl_covid_(loans|amount_usd))/;

/** one served cell against the expected map -> { origin, request } */
export function originOf(r, expected) {
  const key = `${r.id}|${r.level}|${r.year}|${r.gid}|${r.race}`;
  const hit = expected.get(key);
  const request = `data.sba.gov FOIA files: ${r.id} ${r.level} ${r.gid} ${r.year} ${r.race}`;
  if (hit) return { origin: { found: true, value: hit.value, directlyPublished: false, transform: hit.transform, suppressByRule: null }, request, listed: true };
  // no loan of this geography / group in the files: the count-like measures are 0, a mean or share has no origin value
  if (COUNT_LIKE.test(r.id)) return { origin: { found: true, value: 0, directlyPublished: false, transform: 'count_of_loan_records', suppressByRule: null }, request, listed: false };
  return { origin: { found: false, value: null }, request, listed: false, why: 'no_origin_value_for_cell' };
}

/** ctx: { manifest, levels, years, only, rec, log, outDir } */
export async function run(ctx) {
  const { manifest, levels, years, only, rec, log } = ctx;
  const ids = new Set(Object.keys(manifest).filter((id) => SBA_ID_RX.test(id) && manifest[id].origin?.system === SYSTEM && (!only || only.includes(id))));
  if (!ids.size) { log('sba: no series in scope'); return; }
  let cache = loadCache({ log });
  if (!cache) { log('sba: scan cache missing, scanning the originals (heavy: run under heavy.lock)'); try { cache = await buildCache({ log }); } catch (e) { log('sba: ' + e.message); } }
  if (!cache) {
    for await (const r of streamServed({ want: (id) => ids.has(id), levels })) { if (years && !years.includes(r.year)) continue; rec.unverifiableCell({ id: r.id, level: r.level, year: r.year, served: { value: typeof r.value === 'number' ? r.value : null, gid: r.gid, race: r.race }, reason: 'cache_miss_offline' }); }
    return;
  }
  const G = loadGeo(); const { expected, audit } = deriveAll(cache, G);
  const used = new Set(); let n = 0;
  for await (const r of streamServed({ want: (id) => ids.has(id), levels })) {
    if (years && !years.includes(r.year)) continue;
    const served = { value: typeof r.value === 'number' ? r.value : null, suppressed: r.s > 0, reason: r.why, decimals: manifest[r.id].decimals };
    const sv = { ...served, gid: r.gid, race: r.race };
    const o = originOf(r, expected); used.add(`${r.id}|${r.level}|${r.year}|${r.gid}|${r.race}`);
    const res = compareCell({ served, origin: o.origin, backend: 'sba' });
    rec.cell({ id: r.id, level: r.level, year: r.year, gid: r.gid, race: r.race, served: sv, res, origin: o.origin, request: o.request, diag: res.status === STATUS.MISMATCH ? { root_cause: o.listed ? 'value_differs_from_loan_aggregate' : (o.why || 'served_value_with_no_loans_in_origin_geography'), severity: null, note: '' } : null });
    n++;
  }
  // origin cells that the documented rules serve but the site does not (information only; by series)
  const notServed = {}; const idScope = (k) => k.slice(0, k.indexOf('|'));
  for (const k of expected.keys()) { if (used.has(k)) continue; const id = idScope(k); if (!ids.has(id)) continue; const lv = k.split('|')[1]; if (levels && !levels.includes(lv)) continue; notServed[id] = (notServed[id] || 0) + 1; }
  rec.noteOrigin(SYSTEM, 'SBA FOIA loan files (7(a), 504, PPP, COVID-19 EIDL)', 'files as of 2026-09-30 / 2024-09-30 / 2021-04 delivery', null, 'file');
  const files = [...cache.foia, ...cache.ppp, ...(cache.eidl ? [cache.eidl] : [])].map((f) => ({ name: f.name, size: f.size, sha256: f.sha256, publisher_url: PUBLISHER_URL(f.name) }));
  ctx.sbaDetail = { files, audit, not_served: notServed, collisions: G.collisions };
  if (ctx.outDir) { try { atomicWrite(path.join(ctx.outDir, 'sba-detail.json'), JSON.stringify(ctx.sbaDetail, null, 1)); } catch { /* report folder optional */ } }
  log(`sba: ${n} served cells compared; ${files.length} original files in the cache`);
}
