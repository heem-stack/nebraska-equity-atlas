// source-verify / lib / backends / cms2-mcd.mjs   (Wave 3B)
// Medicaid and CHIP Scorecard (nea_mcd_sc_*) and Child / Adult Core Set (nea_mcd_cs_*) of Nebraska from data.medicaid.gov (CMS open data, DKAN datastore API, keyless).
// Generator reproduced: scripts/data-pull/medicaid/pull_scorecard.py build('sc' | 'cs'): one series per measure x breakdown x value indicator; the series id is derived from the
// live rows exactly as the generator does (measure id, stratification parts, value type, a 5-character md5 of the full key), so a served id that no live row produces is reported, not guessed.
// The datasets are the production releases the generator names (Scorecard measure_value ce69c011, Core Set measure_value f3e3687a); full ids come from the live metastore listing.
// Percent values are stored as fractions at the source (x 100 here); counts are written as whole numbers, other values to 4 decimals; categorical values are not series.
// Also here: nea_prov_access_* (population-weighted straight-line distance from tract / ZIP centres to the project's geocoded hospital and ambulance points) are MODELED by the
// project from address geocoding and ACS race populations: every cell is reported UNVERIFIABLE modeled_derived (the inputs are the verifiable origin), never compared.
import crypto from 'node:crypto';
import { cachedGet } from '../cache.mjs';
import { parseNum } from './cms.mjs';

export const MCD_SOURCE = 'cms';           // same cache folder and 15 s crawl delay as the data.cms.gov requests (CMS owns both hosts)
export const MCD_GAP_MS = 15000;
export const MCD_SYSTEM = 'cms-open-data';
const HOST = 'https://data.medicaid.gov';
const LIST_URL = `${HOST}/api/1/metastore/schemas/dataset/items?show-reference-ids=false`;
const PAGE = 2000;
const SC_MEASURES = new Set(['CD.1', 'CD.4', 'CD.6', 'CD.7', 'EE.2', 'EE.6', 'EE.9', 'EX.2', 'EX.4', 'EX.5']);
const UNIT = { percent: 'percent', countInteger: 'count', countFloat: 'count', currency: 'usd', count: 'count' };
export const DATASETS = { sc: { prefix: 'ce69c011', label: 'Medicaid and CHIP Scorecard measure_value' }, cs: { prefix: 'f3e3687a', label: 'Medicaid and CHIP Core Set measure_value' } };

export const isScorecardId = (id) => /^nea_mcd_(sc|cs)_/.test(id);
export const isAccessId = (id) => /^nea_prov_access_(hospital|ambulance)_(miles_tract|mean_miles|beyond_10mi_share|beyond_30mi_share)$/.test(id);

export const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');
const partsOf = (x) => ['strat_tier1_value', 'strat_tier2_value', 'strat_tier3_value', 'group_tier1_value', 'group_tier2_value', 'cat_value'].map((k) => String(x[k] ?? '').trim()).filter((v) => v && v.toLowerCase() !== 'null');
const vtOf = (x) => String(x.value_type || x.rate_type_description || '').trim();
const nullish = (v) => v === null || v === undefined || v === '' || v === 'null';
const pyRound = (x) => { const r = Math.round(x); return Math.abs(x % 1) === 0.5 ? 2 * Math.round(x / 2) : r; };   // Python round(): half to even

let LIST = null;   // prefix -> full dataset id, filled by the 'mcd-list' plan item
export const _setListForTest = (m) => { LIST = m; };

export function mcdQueryUrl(id, offset) {
  return `${HOST}/api/1/datastore/query/${id}/0?limit=${PAGE}&offset=${offset}&count=true&results=true&schema=false&keys=true&format=json&conditions[0][property]=state_abbreviation&conditions[0][value]=NE`;
}
export function scorecardPlan(levels) {
  if (!levels.includes('state')) return [];
  return [{ key: 'mcd-list', kind: 'list', dataset: 'metastore' }, ...Object.entries(DATASETS).map(([k, d]) => ({ key: `mcd|${k}`, kind: 'ds', dataset: d.prefix, label: d.label }))];
}
export async function fetchScorecardItem(item, rec) {
  if (item.kind === 'list') {
    const r = await cachedGet({ source: MCD_SOURCE, vintage: 'mcd-catalog', url: LIST_URL, gapMs: MCD_GAP_MS });
    if (r.status !== 'ok' || !Array.isArray(r.body)) return { status: r.status === 'ok' ? 'nf' : r.status, rows: [], requests: 1, fetched_at: r.fetched_at };
    rec?.noteOrigin(MCD_SYSTEM, 'data.medicaid.gov metastore dataset list', 'catalog', r.fetched_at, r.from);
    LIST = new Map(r.body.map((d) => [String(d.identifier).slice(0, 8), d.identifier]));
    return { status: 'ok', rows: [], requests: 1, fetched_at: r.fetched_at };
  }
  const id = LIST?.get(item.dataset);
  if (!id) return { status: LIST ? 'nf' : 'missing', rows: [], requests: 0, fetched_at: null };
  const rows = []; let requests = 0; let fetched_at = null;
  for (let off = 0; ; off += PAGE) {
    const r = await cachedGet({ source: MCD_SOURCE, vintage: `mcd-${item.dataset}`, url: mcdQueryUrl(id, off), gapMs: MCD_GAP_MS });
    requests++;
    if (r.status !== 'ok' || !Array.isArray(r.body?.results)) return { status: r.status === 'ok' ? 'nf' : r.status, rows: [], requests, fetched_at: r.fetched_at };
    rec?.noteOrigin(MCD_SYSTEM, item.label, item.dataset, r.fetched_at, r.from);
    if (r.fetched_at && (!fetched_at || r.fetched_at > fetched_at)) fetched_at = r.fetched_at;
    rows.push(...r.body.results);
    if (r.body.results.length < PAGE || off + PAGE >= (Number(r.body.count) || 0)) break;
  }
  return { status: 'ok', rows, requests, fetched_at };
}

/** every series cell the generator would write for one kind: Map(series -> Map(`state|31|${year}|all` -> entry)); entry = { level, value, alts, request } */
export function buildKind(kind, rowsIn, idx = new Map()) {
  const put = (series, year, e) => {
    const m = idx.get(series) ?? idx.set(series, new Map()).get(series); const k = `state|31|${year}|all`; const prev = m.get(k);
    if (!prev) m.set(k, { level: 'state', ...e, alts: [] }); else prev.alts.push(e.value);   // the generator keeps the first row of a (series, year); later ones are kept only to accept a served value that matches one of them
  };
  const key0 = (x) => `${x.measure_id}\u0001${partsOf(x).join('\u0002')}\u0001${x.value_indicator}`;
  const clash = new Set(); const seenKy = new Map();
  for (const x of rowsIn) {
    if (nullish(x.measure_value)) continue;
    const k0 = key0(x); const ky = `${k0}\u0003${String(x.data_period ?? '').trim()}`; const vt0 = vtOf(x);
    if (seenKy.has(ky) && seenKy.get(ky) !== vt0) clash.add(k0);
    seenKy.set(ky, vt0);
  }
  const latestVt = new Map();
  for (const x of [...rowsIn].sort((a, b) => (String(a.data_period) < String(b.data_period) ? -1 : String(a.data_period) > String(b.data_period) ? 1 : 0))) latestVt.set(key0(x), vtOf(x));
  for (const x of rowsIn) {
    const mid = x.measure_id;
    if (kind === 'sc' && !SC_MEASURES.has(mid) && mid !== 'DS.3') continue;
    if (nullish(x.measure_value)) continue;
    const per = String(x.data_period ?? '').trim(); const m = /^(?:July )?(\d{4})$/.exec(per); if (!m) continue;
    const yr = Number(m[1]); const parts = partsOf(x); const ind = x.value_indicator; const k0 = key0(x);
    const vt = clash.has(k0) ? vtOf(x) : (latestVt.get(k0) ?? '');
    if (mid === 'DS.3') continue;
    let unit = UNIT[ind]; let indKey = ind;
    if ((ind === 'count' || ind === 'countFloat') && unit === 'count') {
      const txt = `${x.rate_type_description || ''} ${vt}`;
      if (/per ([\d,]+)/.test(txt)) { unit = 'rate'; indKey = 'rate'; } else if (/ratio/i.test(txt)) { unit = 'ratio'; indKey = 'ratio'; }
    }
    if (!unit) continue;
    const [num] = parseNum(x.measure_value); if (num === null) continue;
    const val = ind === 'percent' ? num * 100 : num;
    if (unit === 'percent' && !(val >= -100 && val <= 100)) continue;
    const vtSlug = vt ? slug(vt).slice(0, 40) : ind;
    const fullKey = slug([mid, ...parts, vtSlug, indKey].join('_'));
    const key = `${slug(`${mid}_${parts.join('_')}`).slice(0, 58).replace(/^_+|_+$/g, '')}_${indKey}_${md5(fullKey).slice(0, 5)}`;
    const value = unit === 'count' ? pyRound(val) : Math.round(val * 1e4) / 1e4;
    put(`nea_mcd_${kind}_${key}`, yr, { value, unit, transform: ind === 'percent' ? 'fraction_x100' : null, request: `data.medicaid.gov ${DATASETS[kind].prefix} measure_id=${mid} data_period=${per} value_indicator=${ind}${parts.length ? ` ${parts.join(' / ')}` : ''}` });
  }
  return idx;
}
export function buildScorecardIndex(raw) {
  const idx = new Map();
  for (const kind of ['sc', 'cs']) if (raw.has(`mcd|${kind}`)) buildKind(kind, raw.get(`mcd|${kind}`), idx);
  idx.skipped = {};
  return idx;
}
export function scorecardLookup(idx, status) {
  return (id, level, year, row) => {
    if (level !== 'state') return { unverifiable: 'origin_not_published' };
    const kind = /^nea_mcd_(sc|cs)_/.exec(id)[1];
    const bad = ['mcd-list', `mcd|${kind}`].map((k) => status.get(k) ?? 'not_run').filter((s) => s !== 'ok');
    if (bad.includes('missing')) return { cacheMiss: true };
    if (bad.includes('blocked')) return { unverifiable: 'source_blocked' };
    if (bad.length) return { unverifiable: bad.includes('nf') ? 'origin_not_published' : 'not_run_in_scope' };
    const e = idx.get(id)?.get(`state|31|${year}|all`);
    if (!e) return { found: false, value: null, request: `${id} ${year}: no live Scorecard / Core Set row produces this series and year`, diag: 'value_without_origin_row' };
    e.seen = true;
    const alt = typeof row.value === 'number' && e.value !== row.value ? e.alts.find((a) => Math.abs(a - row.value) < 1e-9) : undefined;   // a duplicate (series, year) in the origin: accept a served value that equals one of its rows
    return { found: true, value: alt ?? e.value, transform: e.transform, directlyPublished: !e.transform, request: e.request };
  };
}
const accessLookup = () => () => ({ unverifiable: 'modeled_derived' });
export const FAMILIES = [
  { name: 'cms-mcd-scorecard', claims: isScorecardId, plan: scorecardPlan, fetchItem: fetchScorecardItem, build: (raw) => buildScorecardIndex(raw), lookup: scorecardLookup },
  { name: 'cms-access-modeled', claims: isAccessId, plan: () => [], fetchItem: async () => ({ status: 'ok', rows: [], requests: 0 }), build: () => new Map(), lookup: accessLookup },
];

export function recipeFor(id) {
  if (isScorecardId(id)) {
    const kind = /^nea_mcd_(sc|cs)_/.exec(id)[1];
    return { kind: `cms2-${kind === 'sc' ? 'scorecard' : 'coreset'}`, recipe: {
      source: { system: MCD_SYSTEM, api: 'data.medicaid.gov/api/1/datastore/query/<dataset>/0', dataset: kind === 'sc' ? 'Medicaid and CHIP Scorecard measure_value (production release v3.9.169, ce69c011)' : 'Medicaid and CHIP Child and Adult Core Set measure_value (production release v3.9.97, f3e3687a)' },
      request: { template: `${HOST}/api/1/datastore/query/{dataset}/0?limit=2000&offset={page}&count=true&results=true&schema=false&keys=true&format=json&conditions[0][property]=state_abbreviation&conditions[0][value]=NE`, note: 'keyless; the full dataset id is resolved by its 8-character prefix in the metastore listing; one request per 15 s' },
      vintage: { rule: 'served year = the 4-digit year of data_period (a leading "July " is dropped); annual periods only' },
      geography: { levels: ['state'] },
      selection: { filter: 'state_abbreviation = NE; measure_value not null', series: 'one per measure_id x stratification parts x value indicator (id includes a 5-character md5 of the full key, derived from the live rows exactly as pull_scorecard.py does)', measures: kind === 'sc' ? 'CD.1, CD.4, CD.6, CD.7, EE.2, EE.6, EE.9, EX.2, EX.4, EX.5' : 'every Core Set measure with a Nebraska value' },
      transform: { id: 'published_value', formula: 'measure_value as published; percent indicators are published as fractions and multiplied by 100; counts written as whole numbers, other values to 4 decimals' },
      rounding: { decimals: 4, tolerance: 'half a unit of the larger of the registry decimals and the decimals the served value is written with' },
      precision: { basis: 'published_margin_or_none', fields: [], note: 'the Scorecard and Core Set publish no margin' },
      generator: ['scripts/data-pull/medicaid/pull_scorecard.py'],
    } };
  }
  return null;   // nea_prov_access_*: modeled by the project, an exemption (modeled_derived) rather than a recipe
}
