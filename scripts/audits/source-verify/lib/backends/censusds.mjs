// source-verify / lib / backends / censusds.mjs
// Census non-ACS datasets, one small family per API: Decennial PL 94-171 (2010, 2020), PEP charv, SAHIE, SAIPE, CBP, Nonemployer Statistics.
// The series -> (dataset, column, race code, transform) mapping is HAND-WRITTEN (manifest/hand-origins.json, each entry with a note citing the pull
// script). Same cache, same comparison, same statuses as the ACS backend; geography levels state / county (+ place and tract for Decennial).
// Wave 3A additions (ZCTA level; every other family / level behaves exactly as before):
//   * dec_pl94171_population / _share at ZCTA: PL 94-171 has no ZCTA geography, the generator (data-pull/demographics/pull_census.mjs, specs with onlyGeo 'zcta') stages the
//     NON-HISPANIC race counts of table P5 (2010: api.census.gov/data/2010/dec/sf1 P005xxx; 2020: api.census.gov/data/2020/dec/dhc P5_xxxN). One group(P5) call per year for
//     the site's ZCTA list answers every served cell; the share is 100 * race / P5 line 1.
//   * cbp_establishments / cbp_employment / cbp_annual_payroll at ZCTA (NAICS 00): ZIP Code Business Patterns up to 2018 (api.census.gov/data/<y>/zbp), CBP with the 'zip code'
//     geography from 2019 - the very requests lib/backends/business.mjs uses (requestUrl), so the cache is shared. A withheld cell is shipped by the API as 0: a served hidden
//     cell against API 0 is NULL_CONFIRMED. PAYANN is in $1,000 (mult 1000).
//   * cbp state / county 2010-2011: the API serves them, but those two vintages have no NAME variable (HTTP 400 "unknown variable 'NAME'"), which made the old request fail and
//     the cells 'origin_not_published'. Requested without NAME, with the NAICS2007=00 and EMPSZES=001 predicates, as business.mjs does.
import fs from 'node:fs';
import path from 'node:path';
import { cachedGet } from '../cache.mjs';
import { compareCell, STATUS } from '../compare.mjs';
import { ROOT } from '../paths.mjs';
import { siteZctas } from '../../../census-verify/lib/api.mjs';
import { requestUrl as cbpRequestUrl } from './business.mjs';

const API = 'https://api.census.gov/data';
const KEY = { name: 'key', env: 'CENSUS_API_KEY' };
const GEOQ = { state: 'for=state:31', county: 'for=county:*&in=state:31', place: 'for=place:*&in=state:31', tract: 'for=tract:*&in=state:31&in=county:*' };
const gidOf = (level, rec) => (level === 'state' ? '31' : level === 'county' ? '31' + rec.county : level === 'place' ? '31' + rec.place : '31' + rec.county + rec.tract);
const num = (x) => { const n = Number(x); return x === null || x === undefined || x === '' || Number.isNaN(n) || n <= -100000000 ? null : n; };
const tableOf = (rows) => { if (!rows || rows.length < 1) return []; const [h, ...d] = rows; return d.map((r) => Object.fromEntries(h.map((x, i) => [x, r[i]]))); };
const shortPlace = (n) => n.replace(/, Nebraska$/, '').replace(/ (city|village|town|CDP|borough|municipality)$/i, '');

let bridge = null;
const loadBridge = () => bridge ??= new Map(JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, '')).map((p) => [p.city_id, p]));

async function fetchTable(system, vintage, url, rec) {
  const r = await cachedGet({ source: 'census', vintage: String(vintage), url, keyParam: KEY });
  rec.noteOrigin(system, 'api', vintage, r.fetched_at, r.from);
  if (r.status === 'missing') return { missing: true };
  if (r.status !== 'ok' || !r.body) return { rows: null };
  return { rows: tableOf(r.body) };
}

const DEC = {
  2010: { all: 'P002001', hispanic: 'P002002', white: 'P002005', black: 'P002006', aian: 'P002007', asian: 'P002008', nhpi: 'P002009', other: 'P002010', multiracial: 'P002011' },
  2020: { all: 'P2_001N', hispanic: 'P2_002N', white: 'P2_005N', black: 'P2_006N', aian: 'P2_007N', asian: 'P2_008N', nhpi: 'P2_009N', other: 'P2_010N', multiracial: 'P2_011N' },
};
// ZCTA non-Hispanic race counts, table P5 (HISPANIC OR LATINO ORIGIN BY RACE): lines 1 total, 3 White alone ... 9 Two or more (not Hispanic), 10 Hispanic or Latino. verify_other.mjs maps the same lines.
const P5 = {
  2010: { ds: 'sf1', v: { all: 'P005001', white: 'P005003', black: 'P005004', aian: 'P005005', asian: 'P005006', nhpi: 'P005007', other: 'P005008', multiracial: 'P005009', hispanic: 'P005010' } },
  2020: { ds: 'dhc', v: { all: 'P5_001N', white: 'P5_003N', black: 'P5_004N', aian: 'P5_005N', asian: 'P5_006N', nhpi: 'P5_007N', other: 'P5_008N', multiracial: 'P5_009N', hispanic: 'P5_010N' } },
};
const zctaOf = (x) => x['zip code tabulation area'] ?? x['zip code'] ?? x.zipcode;

/** dec_pl94171_population(_share) at ZCTA: one group(P5) request for the site's ZCTA list (the same URL decennial.mjs uses, so the cache is shared) */
async function decZcta({ year, rec }) {
  const P = P5[year]; if (!P) return { unsupported: true };
  const r = await fetchTable('census-decennial', year, `${API}/${year}/dec/${P.ds}?get=NAME,group(P5)&for=zip%20code%20tabulation%20area:${siteZctas().join(',')}`, rec);
  if (r.missing) return { missing: true };
  if (!r.rows) return { notPublished: true };
  const m = new Map();
  for (const x of r.rows) { const v = {}; for (const [k, col] of Object.entries(P.v)) v[k] = num(x[col]); m.set(zctaOf(x), v); }
  return {
    lookup(spec, row) {
      if (spec.dec !== 'pop' && spec.dec !== 'share') return { skip: true };   // the 2010-2020 change series has no ZCTA rows
      const v = m.get(row.gid);
      if (spec.dec === 'pop') return { found: !!v && v[row.race] != null, value: v ? v[row.race] ?? null : null, directlyPublished: true };
      const ok = v && row.race !== 'all' && v.all > 0 && v[row.race] != null;
      return { found: !!ok, value: ok ? (100 * v[row.race]) / v.all : null, transform: 'share_pct_race_over_total', directlyPublished: false, suppressByRule: ok && v.all < 100 ? 'low_n' : null };   // pull_census.mjs hides a rate whose denominator is under 100 (low_n)
    },
  };
}

/** cbp_* at ZCTA (NAICS 00, all sizes): ZBP / CBP 'zip code' through business.mjs's requestUrl (same cache entries as the econdev_cbp_* ZIP series) */
async function cbpZcta({ year, rec }) {
  const y = Number(year);
  if (y < 2010 || y > 2023) return { unsupported: true };
  const r = await fetchTable('census-cbp', y, cbpRequestUrl({ fam: 'cbp', naics: '00' }, '001', 'zcta', y, siteZctas()), rec);
  if (r.missing) return { missing: true };
  if (!r.rows) return { notPublished: true };
  const m = new Map(); for (const x of r.rows) m.set(zctaOf(x), x);
  return {
    lookup(sp, row) {
      const x = m.get(row.gid); const n = x ? num(x[sp.col]) : null; const api = n === null ? null : n * sp.mult;
      const hidden = row.s > 0 || row.value === null;
      if (hidden && (api === null || api === 0)) return { found: false, value: null };   // the API ships a withheld (D / S) cell as 0: a served hidden cell against API 0 is confirmed absent
      return { found: api !== null, value: api, directlyPublished: sp.mult === 1, transform: sp.mult === 1 ? null : `unit_x${sp.mult}` };
    },
  };
}

const PEP = { all: ['001', '0'], white: ['002', '1'], black: ['004', '0'], aian: ['006', '0'], asian: ['012', '0'], nhpi: ['050', '0'], multiracial: ['102', '0'], hispanic: ['001', '2'] };
const SAHIE_RACE = { 0: 'all', 1: 'white', 2: 'black', 3: 'hispanic', 4: 'aian', 5: 'asian', 6: 'nhpi', 7: 'multiracial' };

/** family loaders: return { missing } | { lookup(spec, row) -> { found, value, transform, directlyPublished, suppressByRule } } */
const FAMILY = {
  async dec({ level, year, rec }) {
    if (level === 'zcta') return decZcta({ year, rec });
    if (!DEC[year] || !GEOQ[level]) return { unsupported: true };
    const get = async (y) => {
      const r = await fetchTable('census-decennial', y, `${API}/${y}/dec/pl?get=NAME,${Object.values(DEC[y]).join(',')}&${GEOQ[level]}`, rec);
      if (r.missing) return { missing: true };
      const m = new Map(); const names = new Map();
      for (const x of r.rows || []) { const v = {}; for (const [k, col] of Object.entries(DEC[y])) v[k] = num(x[col]); const gid = gidOf(level, x); m.set(gid, v); if (level === 'place') { const k = shortPlace(x.NAME); (names.get(k) ?? names.set(k, []).get(k)).push(gid); } }
      return { m, names };
    };
    const t = await get(Number(year));
    if (t.missing) return { missing: true };
    const t10 = Number(year) === 2020 ? await get(2010) : null;
    if (t10 && t10.missing) return { missing: true };
    const idOf = (T, gid) => { if (level !== 'place') return gid; const b = loadBridge().get(gid); if (!b) return null; if (T.m.has(b.place_fips)) return b.place_fips; const alt = T.names.get(b.name); return alt && alt.length === 1 ? alt[0] : b.place_fips; };
    return {
      lookup(spec, r) {
        const aid = idOf(t, r.gid); if (!aid) return { skip: true };
        const v = t.m.get(aid);
        if (spec.dec === 'pop') return { found: !!v && v[r.race] != null, value: v ? v[r.race] ?? null : null, directlyPublished: true };
        if (spec.dec === 'share') { const ok = v && r.race !== 'all' && v.all > 0 && v[r.race] != null; return { found: !!ok, value: ok ? (100 * v[r.race]) / v.all : null, transform: 'share_pct_race_over_total', directlyPublished: false }; }
        const a = t10 && t10.m.get(idOf(t10, r.gid));
        const ok = v && a && v[r.race] != null && a[r.race] != null && a[r.race] > 0;
        return { found: !!ok, value: ok ? (100 * (v[r.race] - a[r.race])) / a[r.race] : null, transform: 'pct_change_2010_to_2020', directlyPublished: false, suppressByRule: ok && a[r.race] < 50 ? 'low_n' : null };
      },
    };
  },
  async pep({ level, year, rec, memo }) {
    if (!['state', 'county'].includes(level) || Number(year) < 2020) return { unsupported: true };
    const k = 'pep|' + level;
    if (!memo.has(k)) {
      const r = await fetchTable('census-pep', 2025, `${API}/2025/pep/charv?get=NAME,POP,YEAR,MONTH,POPGROUP,HISP,SEX,AGE&${GEOQ[level]}&MONTH=7&SEX=0&AGE=0000&UNIVERSE=R`, rec);
      if (r.missing) memo.set(k, { missing: true });
      else { const idx = new Map(); for (const x of r.rows || []) idx.set(`${gidOf(level, x)}|${x.YEAR}|${x.POPGROUP}|${x.HISP}`, num(x.POP)); memo.set(k, { idx }); }
    }
    const M = memo.get(k); if (M.missing) return { missing: true };
    return {
      lookup(spec, r) {
        const p = PEP[r.race]; const n = p ? M.idx.get(`${r.gid}|${year}|${p[0]}|${p[1]}`) ?? null : null;
        if (spec.pep === 'pop') return { found: n !== null, value: n, directlyPublished: true };
        const tot = M.idx.get(`${r.gid}|${year}|001|0`);
        const ok = n !== null && tot > 0 && r.race !== 'all';
        return { found: ok, value: ok ? (100 * n) / tot : null, transform: 'share_pct_race_over_total', directlyPublished: false };
      },
    };
  },
  async sahie({ level, year, rec, spec }) {
    if (!['state', 'county'].includes(level) || !/^\d{4}$/.test(String(year))) return { unsupported: true };
    const r = await fetchTable('census-sahie', year, `${API}/timeseries/healthins/sahie?get=NAME,PCTUI_PT,PCTUI_MOE,RACECAT&${GEOQ[level]}&time=${year}&AGECAT=${spec.age}&SEXCAT=0&IPRCAT=0`, rec);
    if (r.missing) return { missing: true };
    if (!r.rows) return { notPublished: true };
    const m = new Map(); for (const x of r.rows || []) m.set(`${level === 'state' ? '31' : '31' + x.county}|${SAHIE_RACE[x.RACECAT]}`, { v: num(x.PCTUI_PT), moe: num(x.PCTUI_MOE) });
    return { lookup(sp, row) { const c = m.get(`${row.gid}|${row.race}`); return { found: !!c && c.v !== null, value: c ? c.v : null, moe: c ? c.moe : null, directlyPublished: true }; } };
  },
  async saipe({ level, year, rec }) {
    if (!['state', 'county'].includes(level) || !/^\d{4}$/.test(String(year))) return { unsupported: true };
    const r = await fetchTable('census-saipe', year, `${API}/timeseries/poverty/saipe?get=NAME,SAEPOVALL_PT,SAEPOVRTALL_PT,SAEPOVRT0_17_PT,SAEMHI_PT&${GEOQ[level]}&time=${year}`, rec);
    if (r.missing) return { missing: true };
    if (!r.rows) return { notPublished: true };
    const m = new Map(); for (const x of r.rows || []) m.set(level === 'state' ? '31' : '31' + x.county, x);
    return { lookup(sp, row) { const x = m.get(row.gid); const v = x ? num(x[sp.col]) : null; return { found: v !== null, value: v, directlyPublished: true }; } };
  },
  async business({ level, year, rec, fam, spec }) {
    if (level === 'zcta' && fam === 'cbp' && /^\d{4}$/.test(String(year))) return cbpZcta({ year, rec });
    if (!['state', 'county'].includes(level) || !/^\d{4}$/.test(String(year))) return { unsupported: true };
    const Y = Number(year);
    // the NAICS vintage variable changes with the survey year (2008-2011 NAICS2007, 2012-2016 NAICS2012, 2017-2021 NAICS2017, 2022+ NAICS2022)
    const nv = Y <= 2011 ? ['NAICS2007', 'NAICS2012'] : Y <= 2016 ? ['NAICS2012'] : Y <= 2021 ? ['NAICS2017'] : ['NAICS2022', 'NAICS2017'];
    const D = fam === 'cbp' ? { vars: 'NAME,ESTAB,EMP,PAYANN', naics: nv } : { vars: 'NAME,NESTAB,NRCPTOT', naics: nv };
    let rows = null;
    // CBP 2010-2011 has no NAME variable (HTTP 400 "unknown variable 'NAME'"): the same request business.mjs makes, without NAME and with the all-sizes class
    if (fam === 'cbp' && Y <= 2011) { const r = await fetchTable('census-cbp', year, cbpRequestUrl({ fam: 'cbp', naics: '00' }, '001', level, Y), rec); if (r.missing) return { missing: true }; if (r.rows) rows = r.rows; }
    else for (const nv of D.naics) { const r = await fetchTable('census-' + fam, year, `${API}/${year}/${fam}?get=${D.vars}&${GEOQ[level]}&${nv}=00`, rec); if (r.missing) return { missing: true }; if (r.rows) { rows = r.rows; break; } }
    if (!rows) return { notPublished: true };
    const m = new Map(); for (const x of rows || []) m.set(level === 'state' ? '31' : '31' + x.county, x);
    return { lookup(sp, row) { const x = m.get(row.gid); const n = x ? num(x[sp.col]) : null; const v = n === null ? null : n * sp.mult; return { found: v !== null, value: v, directlyPublished: sp.mult === 1, transform: sp.mult === 1 ? null : `unit_x${sp.mult}` }; } };
  },
};

/** verify the served rows of the censusds series at one (level, year) */
export async function verifyLevelYear({ level, year, served, entries, meta, rec, memo }) {
  for (const [id, rows] of served) {
    const h = entries.get(id); if (!h) continue;
    const decimals = meta.get(id)?.decimals ?? null;
    const fam = h.family;
    const loader = fam === 'cbp' || fam === 'nonemp' ? (a) => FAMILY.business({ ...a, fam }) : FAMILY[fam];
    const key = `${fam}|${level}|${year}|${h.age ?? ''}`;
    let L = memo.get(key);
    if (!L) { L = await loader({ level, year, rec, memo, spec: h }); memo.set(key, L); }
    for (const r of rows) {
      if (L.missing) { rec.unverifiableCell({ id, level, year, served: r, reason: 'cache_miss_offline' }); continue; }
      if (L.unsupported) { rec.unverifiableCell({ id, level, year, served: r, reason: 'no_origin_rule_for_cell' }); continue; }
      if (L.notPublished) { rec.unverifiableCell({ id, level, year, served: r, reason: 'origin_not_published' }); continue; }   // the API answered no data for the whole request
      const o = L.lookup(h, r);
      if (o.skip) { rec.unverifiableCell({ id, level, year, served: r, reason: 'no_origin_rule_for_cell' }); continue; }
      const origin = { found: !!o.found, value: o.value, moe: o.moe ?? null, directlyPublished: o.directlyPublished !== false, transform: o.transform || null, suppressByRule: o.suppressByRule || null };
      const res = compareCell({ served: { value: r.value, suppressed: r.s > 0, reason: r.why, moe: r.moe, decimals }, origin });
      rec.cell({ id, level, year, gid: r.gid, race: r.race, served: r, res, origin, request: `api.census.gov ${fam} ${year} level=${level} geo=${r.gid} race=${r.race}`, diag: res.status === STATUS.MISMATCH ? { root_cause: res.sub, severity: null, note: '' } : null });
    }
  }
}
