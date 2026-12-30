// source-verify / lib / backends / uscs.mjs   (Wave 2C)
// CDC U.S. Cancer Statistics (USCS) Data Visualizations JSON API, https://gis.cdc.gov/cancerapi/DataVizApi/GetJSON/<payload> (public, keyless). Nebraska, 476 series:
//   cancer.{incidence,mortality}_rate        state annual (TrendsMapData_*_byCancerSiteID_<site>) and county latest single year (Explore_*_By_GeoID_28_CancerSiteID_<site>)
//   cancer.{incidence,mortality}_rate_5yr / _count_5yr   state + county 5-year pools 2019-2023 (incidence) and 2020-2024 (mortality), Explore payload
//   cancer.stage_{localized,regional,distant,unstaged,regional_distant,in_situ}_pct and cancer.late_stage_pct   state, 2019-2023 (Stage_byState_Data_byCancerSiteID_<site>)
// Every served cell is looked up in the payload by (geography, race, sex, year, sub-type): one call per payload returns every geography, so the check is exhaustive; the id -> (kind, measure,
// site, sub-type, sex, age, stage) map is the generators' own id builders (cancer/build_uscs.py ids(), build_stage.py sid()), enumerated and inverted. Rules:
//   rate series = the published age-adjusted rate (value), margin = half the 95% interval (uci - lci) / 2; count series = the published count; a code above 540 is suppressed by the source
//   (the origin has no value: a served null is NULL_CONFIRMED); stage percent rows = the published value (RateTypeID 4 for localized / regional / distant, 5 for unstaged);
//   late_stage_pct = 100 x (regional + distant, or regional/distant) / (localized + regional + distant) from the published counts, only when every component is published.
// Never writes public/data, never applies a fix.
import { smallGet, emit } from './small-common.mjs';

export const SYSTEM = 'cdc-uscs';
const BASE = 'https://gis.cdc.gov/cancerapi/DataVizApi/GetJSON';
const NE = 28;
const SITE_SLUG = { 1: 'all_sites', 3: 'brain_cns', 73: 'cervix', 76: 'colorectal', 66: 'uterine_corpus', 64: 'esophagus', 5: 'female_breast', 71: 'hodgkin_lymphoma', 11: 'kaposi_sarcoma', 62: 'kidney', 63: 'larynx', 12: 'leukemia', 60: 'liver', 61: 'lung_bronchus', 58: 'melanoma', 19: 'mesothelioma', 21: 'myeloma', 40: 'non_hodgkin_lymphoma', 18: 'oral_cavity_pharynx', 52: 'ovary', 53: 'pancreas', 57: 'prostate', 28: 'stomach', 29: 'testis', 30: 'thyroid', 35: 'urinary_bladder' };
const FEMALE_ONLY = new Set([73, 66, 52, 5]), MALE_ONLY = new Set([57, 29]);
const SUBTYPE = { 1: 'hr_pos_her2_neg', 2: 'hr_neg_her2_neg', 3: 'hr_pos_her2_pos', 4: 'hr_neg_her2_pos' };
const RACE_INC = { all: [1], white: [8], black: [11], aian: [12], asian: [13], hispanic: [6] };
const RACE_MORT = { all: [1], white: [8], black: [11], aian: [12], asian: [14, 13], nhpi: [15], hispanic: [6] };   // asian: 14 from 2018, the combined group 13 before
const SEX_SUFFIX = { 1: '', 2: '_male', 3: '_female' };
const SINGLE = { inc: 1, mort: 26 }, POOLED = { inc: 2, mort: 27 };
const STAGE_SLUG = { 4: 'localized', 3: 'regional', 5: 'distant', 2: 'unstaged', 6: 'regional_distant', 1: 'in_situ' };
const AGE_SFX = { 23: '', 25: '_under65', 28: '_65plus', 24: '_under45', 26: '_45_54', 27: '_55_64', 29: '_65_74', 30: '_75plus' };
const NO_STAGE = new Set([12, 29, 1]);   // the stage payloads of leukemia (HTTP 500), testis (empty) and all sites (not requested by the generator)
export const STAGE_PERIOD = '2019-2023';

/** id -> spec, built by enumerating the generators' id builders */
export function buildIdMap() {
  const m = new Map();
  const slugOf = (site, sub) => SITE_SLUG[site] + (sub ? '_' + SUBTYPE[sub] : '');
  // a sex-specific site carries only its own sex under the base id (the generator drops the both-sexes row, which equals it): female-only sites sex 3, male-only sites sex 2
  const sexOk = (site, sx) => (FEMALE_ONLY.has(site) ? sx === 3 : MALE_ONLY.has(site) ? sx === 2 : true);
  const sfxOf = (site, sx) => (FEMALE_ONLY.has(site) || MALE_ONLY.has(site) ? '' : SEX_SUFFIX[sx]);
  for (const kind of ['inc', 'mort']) for (const measure of ['rate', 'rate_5yr', 'count_5yr']) for (const site of Object.keys(SITE_SLUG).map(Number)) for (const sub of site === 5 ? [null, 1, 2, 3, 4] : [null]) for (const sx of [1, 2, 3]) {
    if (!sexOk(site, sx)) continue;
    const id = `cancer.${kind === 'inc' ? 'incidence' : 'mortality'}_${measure}.${slugOf(site, sub)}${sfxOf(site, sx)}`;
    m.set(id, { fam: 'explore', kind, measure, site, sub, sx });
  }
  for (const site of Object.keys(SITE_SLUG).map(Number)) { if (NO_STAGE.has(site)) continue; for (const sub of site === 5 ? [null, 1, 2, 3, 4] : [null]) for (const sx of [1, 2, 3]) {
    if (!sexOk(site, sx)) continue;
    for (const age of Object.keys(AGE_SFX).map(Number)) for (const stage of [null, 1, 2, 3, 4, 5, 6]) {
      const id = stage === null ? `cancer.late_stage_pct.${slugOf(site, sub)}${sfxOf(site, sx)}${AGE_SFX[age]}` : `cancer.stage_${STAGE_SLUG[stage]}_pct.${slugOf(site, sub)}${sfxOf(site, sx)}${AGE_SFX[age]}`;
      m.set(id, { fam: 'stage', site, sub, sx, age, stage });
    }
  } }
  return m;
}
let ID_MAP = null;
export const specOf = (id) => (ID_MAP ??= buildIdMap()).get(id) || null;
export const claims = (id) => /^cancer\.(incidence|mortality|stage|late_stage)_/.test(id) && specOf(id) !== null;

// ---------------------------------------------------------------- origin access
const unwrap = (body) => { let d = body; if (typeof d === 'string') d = JSON.parse(d); const out = {}; for (const e of Array.isArray(d) ? d : [d]) Object.assign(out, e); return out; };
export function makeGetter({ rec } = {}) {
  const memo = new Map();
  return async (name) => {
    if (memo.has(name)) return memo.get(name);
    const r = await smallGet({ source: 'uscs', vintage: 'GetJSON', url: `${BASE}/${name}`, gapMs: 500, nfStatuses: [204, 400, 404, 500] });
    rec?.noteOrigin(SYSTEM, 'cancerapi/DataVizApi/GetJSON', 'GetJSON', r.fetched_at, r.from);
    let out;
    if (r.status === 'missing') out = { missing: true }; else if (r.status === 'blocked') out = { blocked: true };
    else if (r.status !== 'ok' || r.body === null) out = { nf: true };
    else { try { const o = unwrap(r.body); out = { rows: o[name] ?? Object.values(o)[0] ?? [] }; } catch { out = { nf: true }; } }
    memo.set(name, out);
    return out;
  };
}

// ---------------------------------------------------------------- derivation
const nonNeg = (x) => (typeof x === 'number' && x >= 0 ? x : null);
/** rows of an Explore payload -> Map(`${geo}|${race}|${sex}|${year}|${sub}` -> row) */
export function indexExplore(rows) { const m = new Map(); for (const x of rows) m.set(`${x.GeoLocationID}|${x.RaceID}|${x.SexID}|${x.YearID}|${x.CancerSubTypeID ?? 0}`, x); return m; }
/** rows of a trends payload -> Map(`${race}|${sex}|${year}` -> row), Nebraska only */
export function indexTrends(rows, site) { const m = new Map(); for (const x of rows) if (x.GeoLocationID === NE && (x.CancerSiteID ?? site) === site) m.set(`${x.RaceID}|${x.SexID}|${x.YearID}`, x); return m; }
/** Stage payload -> Map(`${sub}|${sex}|${age}|${race}|${rateType}` -> Map(stage -> row)), Nebraska only */
export function indexStage(rows) { const m = new Map(); for (const x of rows) { if (x.GeoLocationID !== NE) continue; const k = `${x.CancerSubTypeID ?? 0}|${x.SexID}|${x.AgeID}|${x.RaceID}|${x.RateTypeID}`; (m.get(k) ?? m.set(k, new Map()).get(k)).set(x.StageID, x); } return m; }

const fromRow = (x, measure) => {
  if (!x) return { found: false, why: 'row_not_in_origin' };
  if (x.Suppression > 540) return { found: false, why: 'suppressed_by_source_code_' + x.Suppression };
  if (measure.startsWith('count')) return { found: nonNeg(x.count) !== null, value: nonNeg(x.count) };
  return { found: typeof x.value === 'number' && x.value >= 0, value: x.value, moe: typeof x.uci === 'number' && typeof x.lci === 'number' ? (x.uci - x.lci) / 2 : null };
};

export async function verifyServed({ byLevel, idIn, meta, levels, years, rec, getter }) {
  const sel = {};
  const loadSel = async () => {
    if (sel.done) return sel;
    const [yr, cs, ct] = await Promise.all([getter('Selectors_Year'), getter('Selectors_CancerSites'), getter('Selectors_GeoLocation_County')]);
    sel.fail = [yr, cs, ct].find((t) => !t.rows) || null;
    if (!sel.fail) { sel.yearId = new Map(yr.rows.map((x) => [String(x.text), x.val])); sel.yearText = new Map(yr.rows.map((x) => [x.val, String(x.text)])); sel.countyId = new Map(ct.rows.filter((x) => x.ParentGeoLocationID === NE).map((x) => [x.FIPS, x.GeoLocationID])); }
    sel.done = true; return sel;
  };
  const idx = new Map();
  const index = async (name, kind, site) => {
    if (idx.has(name)) return idx.get(name);
    const t = await getter(name);
    const v = t.rows ? { m: kind === 'explore' ? indexExplore(t.rows) : kind === 'trends' ? indexTrends(t.rows, site) : indexStage(t.rows) } : { t };
    idx.set(name, v); return v;
  };
  for (const level of levels.filter((l) => l === 'state' || l === 'county')) {
    const L = byLevel.get(level); if (!L) continue;
    for (const year of [...L.keys()].sort()) {
      if (years && !years.includes(String(year))) continue;
      for (const [id, rows] of L.get(year)) {
        if (!idIn.has(id)) continue;
        const spec = specOf(id); const decimals = meta.get(id)?.decimals ?? null; const yr = String(year);
        for (const r of rows) {
          const unv = (reason) => rec.unverifiableCell({ id, level, year: yr, served: r, reason });
          const S = await loadSel();
          const fail = (t) => emit({ rec, id, level, year: yr, r, decimals, origin: null, blocked: t.missing ? 'cache_miss_offline' : t.blocked ? 'source_blocked' : 'origin_not_published' });
          if (S.fail) { fail(S.fail); continue; }
          if (!spec) { unv('no_origin_rule_for_cell'); continue; }
          let o, request;
          if (spec.fam === 'explore') {
            const nm = spec.kind === 'inc' ? 'Inci' : 'Mort'; const races = (spec.kind === 'inc' ? RACE_INC : RACE_MORT)[r.race];
            if (!races) { unv('no_origin_rule_for_cell'); continue; }
            const geo = level === 'state' ? NE : S.countyId.get(r.gid);
            const pooled = spec.measure !== 'rate';
            let row = null, yearId;
            if (pooled) { yearId = POOLED[spec.kind]; if (S.yearText.get(yearId) !== yr) { unv('no_origin_rule_for_cell'); continue; } }
            else if (level === 'county') { yearId = SINGLE[spec.kind]; if (S.yearText.get(yearId) !== yr) { unv('no_origin_rule_for_cell'); continue; } }
            else yearId = S.yearId.get(yr);
            if (yearId === undefined) { unv('no_origin_rule_for_cell'); continue; }
            if (!pooled && level === 'state') {
              const t = await index(`TrendsMapData_${nm}_byCancerSiteID_${spec.site}`, 'trends', spec.site); if (!t.m) { fail(t.t); continue; }
              for (const rc of races) { if (spec.kind === 'mort' && rc === 13 && Number(yr) >= 2018) continue; if (spec.kind === 'mort' && rc === 14 && Number(yr) < 2018) continue; row = t.m.get(`${rc}|${spec.sx}|${yearId}`) ?? row; if (row) break; }
              request = `gis.cdc.gov cancerapi TrendsMapData_${nm}_byCancerSiteID_${spec.site} NE race=${races} sex=${spec.sx} YearID=${yearId}`;
            } else {
              const t = await index(`Explore_${nm}_By_GeoID_28_CancerSiteID_${spec.site}`, 'explore', spec.site); if (!t.m) { fail(t.t); continue; }
              if (geo === undefined) { unv('no_origin_rule_for_cell'); continue; }
              for (const rc of races) { row = t.m.get(`${geo}|${rc}|${spec.sx}|${yearId}|${spec.sub ?? 0}`) ?? row; if (row) break; }
              request = `gis.cdc.gov cancerapi Explore_${nm}_By_GeoID_28_CancerSiteID_${spec.site} geo=${geo} race=${races} sex=${spec.sx} YearID=${yearId} sub=${spec.sub ?? 0}`;
            }
            o = fromRow(row, spec.measure);
            const origin = { found: o.found, value: o.value ?? null, moe: o.moe ?? null, directlyPublished: true, transform: null, suppressByRule: null };
            emit({ rec, id, level, year: yr, r, decimals, origin, moe: typeof r.moe === 'number' && spec.measure !== 'count_5yr' ? r.moe : null, originMoe: o.moe ?? null, root: o.why, request });
          } else {
            if (level !== 'state' || yr !== STAGE_PERIOD) { unv('no_origin_rule_for_cell'); continue; }
            const races = RACE_INC[r.race]; if (!races) { unv('no_origin_rule_for_cell'); continue; }
            const t = await index(`Stage_byState_Data_byCancerSiteID_${spec.site}`, 'stage'); if (!t.m) { fail(t.t); continue; }
            const g = (rt) => t.m.get(`${spec.sub ?? 0}|${spec.sx}|${spec.age}|${races[0]}|${rt}`);
            if (spec.stage === null) {
              const stages = g(4);
              const late = stages ? [...stages.keys()].filter((k) => [3, 5, 6].includes(k)) : [], loc = stages?.get(4);
              if (!stages || !late.length || !loc) o = { found: false, why: 'stage_group_not_in_origin' };
              else {
                const comps = [...late.map((k) => stages.get(k)), loc];
                if (comps.every((c) => c.Suppression === 540)) { const n = late.reduce((a, k) => a + stages.get(k).count, 0); o = { found: true, value: (100 * n) / (n + loc.count), transform: 'share_pct_late_stage_over_staged' }; }
                else o = { found: false, why: 'a_stage_count_suppressed_by_source' };
              }
            } else {
              const stages = g(spec.stage === 2 ? 5 : 4); const x = stages?.get(spec.stage);
              o = !x ? { found: false, why: 'stage_row_not_in_origin' } : x.Suppression === 540 && typeof x.value === 'number' ? { found: true, value: x.value } : { found: false, why: 'suppressed_by_source_code_' + x.Suppression };
            }
            request = `gis.cdc.gov cancerapi Stage_byState_Data_byCancerSiteID_${spec.site} NE race=${races} sex=${spec.sx} age=${spec.age} stage=${spec.stage ?? 'late'}`;
            emit({ rec, id, level, year: yr, r, decimals, origin: { found: o.found, value: o.value ?? null, moe: null, directlyPublished: !o.transform, transform: o.transform || null, suppressByRule: null }, root: o.why, request });
          }
        }
      }
    }
  }
}

export async function runBackend({ idIn, meta, byLevel, levels, years, rec, log }) {
  const getter = makeGetter({ rec });
  await verifyServed({ byLevel, idIn, meta, levels, years, rec, getter });
  log('uscs: done');
}

// ---------------------------------------------------------------- breadcrumb recipes
export function recipeFor(id, entry) {
  const s = specOf(id); if (!s || !claims(id)) return null;
  const dec = Number.isInteger(entry.decimals) ? entry.decimals : 0;
  const ex = s.fam === 'explore';
  return {
    source: { system: SYSTEM, api: 'gis.cdc.gov/cancerapi/DataVizApi/GetJSON/{payload}', dataset: 'U.S. Cancer Statistics Data Visualizations' },
    request: { template: ex ? `${BASE}/{Explore_{Inci|Mort}_By_GeoID_28_CancerSiteID_${s.site}|TrendsMapData_{Inci|Mort}_byCancerSiteID_${s.site}}` : `${BASE}/Stage_byState_Data_byCancerSiteID_${s.site}`, note: 'keyless public JSON (JSON-in-JSON); one call per payload returns every geography, race, sex and year' },
    vintage: { rule: ex ? 'served year = calendar year (state annual, county latest single year 2023 incidence / 2024 mortality) or the 5-year pool label (2019-2023 incidence, 2020-2024 mortality)' : 'stage distribution of diagnoses 2019-2023 (period confirmed from the CDC chart title, year_basis source_chart_title)' },
    geography: { levels: ex ? ['state', 'county'] : ['state'] },
    selection: ex ? { site: s.site, kind: s.kind === 'inc' ? 'incidence' : 'mortality', measure: s.measure, sex: s.sx, subtype: s.sub, race: 'RaceID per served race group (incidence asian = Asian and Pacific Islander combined)' } : { site: s.site, sex: s.sx, age: s.age, stage: s.stage === null ? 'late (regional + distant)' : s.stage, rate_type: s.stage === 2 ? 5 : 4 },
    transform: ex ? { id: 'published_value', formula: s.measure.startsWith('count') ? 'the published count (a code above 540 is suppressed by the source)' : 'the published age-adjusted rate per 100,000 (2000 US standard population); margin = half the 95% interval' } : s.stage === null ? { id: 'share_pct', formula: '100 x (regional + distant) / (localized + regional + distant) from the published counts, only when every component is published' } : { id: 'published_value', formula: 'the published percent of staged cases (RateTypeID 4; unstaged: RateTypeID 5)' },
    rounding: { decimals: dec, tolerance: 'half a unit of the larger of the registry decimals and the decimals the served value is written with' },
    precision: { basis: 'published_margin_or_none', fields: ex && !s.measure.startsWith('count') ? ['moe', 'ci_low', 'ci_high'] : [], note: 'rate rows carry the 95% interval (lci, uci)' },
    generator: ex ? ['scripts/data-pull/cancer/build_uscs.py'] : ['scripts/data-pull/cancer/build_stage.py'],
  };
}
