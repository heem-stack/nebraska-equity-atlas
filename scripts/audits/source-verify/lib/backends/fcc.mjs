// source-verify / lib / backends / fcc.mjs   (Wave 2C)
// FCC Form 477 "Area Table" summaries on the FCC open data portal (opendata.fcc.gov, Socrata, public domain): population by number of reporting providers (0, 1, 2, 3+)
// for each technology group x advertised speed tier x urban/rural x tribal/non-tribal, by state, county and place. Two served families:
//   fcc477_*       (6 series; state + county + place; one observation per year, December, June 2021 for 2021): % of residents with fixed broadband of a tier
//                  (econ_dev/place/05_build_fcc477_rows.py): any = 100 x (total - has_0) / total, two = 100 x (has_2 + has_3more) / total over the urban/rural x tribal/non rows;
//                  hidden (suppressed small_denominator) when the area population is under 100
//   rural_fcc_*    (21 series; county; June and December of 2016-2021): population, no-provider and 2+ provider counts / shares, whole county / rural part / urban part
//                  (rural/sources/fcc_area_table.mjs), technology 'acfow', tiers 25/3 and 100/10
// EXHAUSTIVE: one request per (dataset, type) returns every Nebraska area (state / county / place), paged by 50,000 rows. The same ten datasets serve both families.
// Origin rules are the generators' own; every served cell ends in exactly one status. Never writes public/data, never applies a fix.
import fs from 'node:fs';
import path from 'node:path';
import { PUBLIC_DATA } from '../paths.mjs';
import { smallGet, num, emit } from './small-common.mjs';

export const SYSTEM = 'fcc-open-data';
const HOST = 'https://opendata.fcc.gov/resource';
const TEXT_SPEED = new Set(['xv2f-wqqz', 'fnid-qg8r']);   // Dec 2016 and Dec 2017 V2 store the speed tier as text
// family A: year -> dataset (one December observation per year, June 2021 for 2021)
export const A_DATASETS = { 2016: 'xv2f-wqqz', 2017: 'fnid-qg8r', 2018: 'wucg-w9k9', 2019: 'ws2a-amik', 2020: 'ymd4-xaiz', 2021: 'xvwq-qtaj' };
// family B: `${year}|${month}` -> dataset
export const B_DATASETS = { '2016|December': 'xv2f-wqqz', '2017|June': 'yikn-7er3', '2017|December': 'fnid-qg8r', '2018|June': 'cekp-f8tj', '2018|December': 'wucg-w9k9', '2019|June': 'udcw-naqn', '2019|December': 'ws2a-amik', '2020|June': 'wxit-5xtm', '2020|December': 'ymd4-xaiz', '2021|June': 'xvwq-qtaj' };
const JUNE_ONLY = new Set(['yikn-7er3', 'cekp-f8tj', 'udcw-naqn', 'wxit-5xtm']);   // datasets only family B reads (the June releases)
export const ALL_DATASETS = [...new Set([...Object.values(A_DATASETS), ...Object.values(B_DATASETS)])];
const MEASURES = {
  fcc477_fixed_any_25_3: ['acfosw', 25, 'any'], fcc477_terrestrial_any_25_3: ['acfow', 25, 'any'], fcc477_terrestrial_any_100_10: ['acfow', 100, 'any'],
  fcc477_terrestrial_any_1000_100: ['acfow', 1000, 'any'], fcc477_terrestrial_2plus_25_3: ['acfow', 25, 'two'], fcc477_fiber_any_25_3: ['f', 25, 'any'],
};
const TAGS = { '25_3': '25', '100_10': '100' };
export const FCC_SERIES = [...Object.keys(MEASURES)];
for (const part of ['total', 'rural_part', 'urban_part']) { FCC_SERIES.push(`rural_fcc_pop_${part}`); for (const t of Object.keys(TAGS)) FCC_SERIES.push(`rural_fcc_no_provider_${t}_${part}`, `rural_fcc_no_provider_share_${t}_${part}`, `rural_fcc_two_plus_share_${t}_${part}`); }
export const claims = (id) => FCC_SERIES.includes(id);
const parseRural = (id) => { const m = id.match(/^rural_fcc_(pop|no_provider_share|two_plus_share|no_provider)(?:_(25_3|100_10))?_(total|rural_part|urban_part)$/); return m ? { kind: m[1], tag: m[2] || null, part: m[3] } : null; };

const SELECT = 'type,id,tech,urban_rural,tribal_non,speed,has_0,has_1,has_2,has_3more';
/** credential-free request URL: one page of one (dataset, type) */
export function requestUrl(ds, ptype, offset = 0) {
  const speeds = [25, 100, 1000].map((s) => (TEXT_SPEED.has(ds) ? `'${s}'` : String(s))).join(',');
  const tech = ['acfosw', 'acfow', 'f'].map((t) => `'${t}'`).join(',');
  // the June releases (family B only) take no speed filter: the portal answers 400 for the typed filter on yikn-7er3, and the generator (fcc_area_table.mjs) never filtered on speed either
  const sp = JUNE_ONLY.has(ds) ? '' : ` AND speed in (${speeds})`;
  const where = ptype === 'state' ? `type='state' AND id='31' AND tech in (${tech})${sp}` : `type='${ptype}' AND id like '31%' AND tech in (${tech})${sp}`;
  const q = new URLSearchParams({ $where: where, $select: SELECT, $order: 'id,tech,speed,urban_rural,tribal_non', $limit: '50000', $offset: String(offset) });
  return `${HOST}/${ds}.json?${q.toString()}`;
}

/** { rows } | { missing } | { blocked } | { nf }: every page of one (dataset, type), concatenated */
export function makeGetter({ rec } = {}) {
  const memo = new Map();
  return async (ds, ptype) => {
    const k = `${ds}|${ptype}`;
    if (memo.has(k)) return memo.get(k);
    const all = [];
    let out = null;
    for (let off = 0; ; off += 50000) {
      const r = await smallGet({ source: 'fcc', vintage: ds, url: requestUrl(ds, ptype, off), gapMs: 500 });
      rec?.noteOrigin(SYSTEM, `opendata.fcc.gov/${ds}`, ds, r.fetched_at, r.from);
      if (r.status !== 'ok' || !Array.isArray(r.body)) { out = r.status === 'missing' ? { missing: true } : r.status === 'blocked' ? { blocked: true } : { nf: true }; break; }
      all.push(...r.body);
      if (r.body.length < 50000) break;
    }
    const res = out || { rows: all };
    memo.set(k, res);
    return res;
  };
}

/** rows -> Map(areaId -> Map(`${tech}|${speed}|${U|R}` -> [h0, h1, h2, h3])): tribal and non-tribal rows are summed */
export function aggregate(rows) {
  const m = new Map();
  for (const r of rows) {
    const spd = Math.round(num(r.speed)); const key = `${r.tech}|${spd}|${r.urban_rural}`;
    const a = m.get(r.id) ?? m.set(r.id, new Map()).get(r.id);
    const t = a.get(key) ?? a.set(key, [0, 0, 0, 0]).get(key);
    ['has_0', 'has_1', 'has_2', 'has_3more'].forEach((f, i) => { t[i] += Math.round(num(r[f]) ?? 0); });
  }
  return m;
}
const sum4 = (acc, t) => { for (let i = 0; i < 4; i++) acc[i] += t[i]; return acc; };

/** family A origin: % of residents with the tier. -> { found, value, why, suppressByRule } */
export function originA(agg, areaId, id) {
  const [tech, spd, mode] = MEASURES[id];
  const a = agg.get(areaId); if (!a) return { found: false, why: 'area_not_in_origin' };
  const acc = [0, 0, 0, 0]; let n = 0;
  for (const [k, t] of a) { const [te, sp] = k.split('|'); if (te === tech && Number(sp) === spd) { sum4(acc, t); n++; } }
  if (!n) return { found: false, why: 'tier_not_in_origin' };
  const total = acc[0] + acc[1] + acc[2] + acc[3];
  const served = mode === 'any' ? total - acc[0] : acc[2] + acc[3];
  if (total === 0) return { found: false, why: 'zero_population' };
  return { found: true, value: (100 * served) / total, transform: `share_pct_${mode === 'any' ? 'any_provider' : 'two_or_more_providers'}`, suppressByRule: total < 100 ? 'small_denominator' : null };
}
/** family B origin for one county, one period. parts: Map(`${tech}|${speed}|${U|R}`) of the county */
export function originB(a, spec) {
  if (!a) return { found: false, why: 'county_not_in_origin' };
  const part = (ur, sp) => { const t = a.get(`acfow|${sp}|${ur}`); return t ? { no: t[0], one: t[1], two: t[2] + t[3], pop: t[0] + t[1] + t[2] + t[3] } : null; };
  const of = (sp) => {
    const r = part('R', sp), u = part('U', sp);
    if (spec.part === 'rural_part') return r; if (spec.part === 'urban_part') return u;
    if (!r && !u) return null;
    return { no: (r?.no || 0) + (u?.no || 0), one: (r?.one || 0) + (u?.one || 0), two: (r?.two || 0) + (u?.two || 0), pop: (r?.pop || 0) + (u?.pop || 0) };
  };
  if (spec.kind === 'pop') { const o = of(25) || of(100); return o ? { found: true, value: o.pop, transform: 'sum_of_provider_count_bins' } : { found: false, why: 'part_not_in_origin' }; }
  const o = of(Number(TAGS[spec.tag])); if (!o) return { found: false, why: 'part_not_in_origin' };
  if (spec.kind === 'no_provider') return { found: true, value: o.no, transform: 'sum_of_tribal_and_non_tribal_rows' };
  if (!(o.pop > 0)) return { found: false, why: 'no_population_in_part' };
  return { found: true, value: (100 * (spec.kind === 'no_provider_share' ? o.no : o.two)) / o.pop, transform: 'share_pct' };
}

let bridgeRev = null;
function placeFipsOf(cityId) {
  if (!bridgeRev) { const b = JSON.parse(fs.readFileSync(path.join(PUBLIC_DATA, 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, '')); bridgeRev = new Map(b.map((x) => [x.city_id, x.place_fips])); }
  return bridgeRev.get(cityId) ?? null;
}

/** served: Map(level -> Map(year -> Map(id -> rows[]))) (the shared extract); getter(ds, ptype) as above */
export async function verifyServed({ byLevel, idIn, meta, levels, years, rec, getter }) {
  const aggMemo = new Map();
  const aggOf = async (ds, ptype) => { const k = `${ds}|${ptype}`; if (!aggMemo.has(k)) { const t = await getter(ds, ptype); aggMemo.set(k, t.rows ? { agg: aggregate(t.rows) } : { t }); } return aggMemo.get(k); };
  for (const level of levels.filter((l) => ['state', 'county', 'place'].includes(l))) {
    const L = byLevel.get(level); if (!L) continue;
    const ptype = level;
    for (const year of [...L.keys()].sort()) {
      if (years && !years.includes(String(year))) continue;
      for (const [id, rows] of L.get(year)) {
        if (!idIn.has(id)) continue;
        const decimals = meta.get(id)?.decimals ?? null;
        const isA = id in MEASURES; const spec = isA ? null : parseRural(id);
        for (const r of rows) {
          const ds = isA ? A_DATASETS[year] : B_DATASETS[`${year}|${r.meas}`];
          if (!ds) { rec.unverifiableCell({ id, level, year: String(year), served: r, reason: 'no_origin_rule_for_cell' }); continue; }
          if (!isA && level !== 'county') { rec.unverifiableCell({ id, level, year: String(year), served: r, reason: 'no_origin_rule_for_cell' }); continue; }
          const got = await aggOf(ds, ptype);
          if (!got.agg) { emit({ rec, id, level, year: String(year), r, decimals, origin: null, blocked: got.t.missing ? 'cache_miss_offline' : got.t.blocked ? 'source_blocked' : 'origin_not_published' }); continue; }
          const areaId = level === 'state' ? '31' : level === 'county' ? r.gid : placeFipsOf(r.gid);
          const o = areaId ? (isA ? originA(got.agg, areaId, id) : originB(got.agg.get(areaId), spec)) : { found: false, why: 'place_not_in_bridge' };
          const origin = { found: o.found, value: o.value ?? null, moe: null, directlyPublished: false, transform: o.found ? o.transform : null, suppressByRule: o.suppressByRule || null };
          emit({ rec, id, level, year: String(year), r, decimals, origin, root: o.why, request: `opendata.fcc.gov/resource/${ds} type=${ptype} id=${areaId}${r.meas ? ' ' + r.meas : ''}` });
        }
      }
    }
  }
}

export async function runBackend({ idIn, meta, byLevel, levels, years, rec, log }) {
  const getter = makeGetter({ rec });
  await verifyServed({ byLevel, idIn, meta, levels, years, rec, getter });
  log(`fcc: ${ALL_DATASETS.length} datasets read`);
}

// ---------------------------------------------------------------- breadcrumb recipes
export function recipeFor(id, entry) {
  if (!claims(id)) return null;
  const dec = Number.isInteger(entry.decimals) ? entry.decimals : 0;
  const a = id in MEASURES;
  const base = {
    source: { system: SYSTEM, api: 'opendata.fcc.gov/resource/{dataset}.json', dataset: 'Form 477 Area Table' },
    request: { template: "https://opendata.fcc.gov/resource/{dataset}.json?$where=type='{state|county|place}' AND id like '31%' AND tech in ('acfosw','acfow','f') AND speed in (25,100,1000)&$select=type,id,tech,urban_rural,tribal_non,speed,has_0,has_1,has_2,has_3more&$limit=50000", note: 'no credential is needed; one request per (dataset, area type) returns every Nebraska area' },
    vintage: { rule: 'served year = the year of the Form 477 release: December of the year (June 2021 for 2021)' + (a ? '' : '; both the June and the December release are served, the month is the measure') },
    geography: { levels: a ? ['state', 'county', 'place'] : ['county'] },
    rounding: { decimals: dec, tolerance: 'half a unit of the larger of the registry decimals and the decimals the served value is written with (4 decimals for shares)' },
    precision: { basis: 'published_margin_or_none', fields: [], note: 'the Area Table publishes provider-reported availability with no margin of error' },
  };
  if (a) {
    const [tech, spd, mode] = MEASURES[id];
    return { ...base, selection: { datasets: A_DATASETS, tech, speed_mbps_down: spd, mode }, transform: { id: 'share_pct', formula: mode === 'any' ? '100 x (population - has_0) / population over the urban/rural x tribal/non-tribal rows of the technology group and speed tier; hidden (small_denominator) when the area population is under 100' : '100 x (has_2 + has_3more) / population, same rows' }, generator: ['scripts/data-pull/econ_dev/place/05_build_fcc477_rows.py'] };
  }
  const s = parseRural(id);
  return { ...base, selection: { datasets: B_DATASETS, tech: 'acfow', speed_mbps_down: s.tag ? TAGS[s.tag] : 'any', part: s.part, measure: s.kind }, transform: s.kind === 'pop' || s.kind === 'no_provider' ? { id: 'sum_of_lines', formula: s.kind === 'pop' ? 'population = has_0 + has_1 + has_2 + has_3more summed over the rows of the part (whole county = rural part + urban part)' : 'has_0 summed over the rows of the part' } : { id: 'share_pct', formula: s.kind === 'no_provider_share' ? '100 x has_0 / population of the part' : '100 x (has_2 + has_3more) / population of the part' }, generator: ['scripts/data-pull/rural/sources/fcc_area_table.mjs'] };
}
