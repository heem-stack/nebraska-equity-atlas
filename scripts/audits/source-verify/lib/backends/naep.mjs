// source-verify / lib / backends / naep.mjs   (Wave 2C)
// NCES National Assessment of Educational Progress, NAEP Data Service API (https://www.nationsreportcard.gov/DataService/GetAdhocData.aspx, public, keyless). Nebraska, state level,
// by race (SDRACE "used to report trends", SRACE10 "2011 categories", TOTAL for all students), 1990-2024.
// One call per (subject, scale, grade, year, variable) with every statistic the served rows need returns Nebraska's row for each race group, so the check is exhaustive. The generator
// (scripts/data-pull/education/naep/plan.mjs + build_naep.mjs) asked for NE and the nation; only Nebraska is read here. Sample rule: R3 (accommodations permitted) when the API has the year,
// else R2 (the only sample of 1990-1996 math, 1992-1994 reading, 1996 science), the generator's own choice.
// A served value is the published statistic rounded to 4 decimals; the margin is 1.96 x the published standard error; a statistic the API flags not displayable / reporting standards not met
// (errorFlag bit 1, value 999, isStatDisplayable 0) has no origin value. NOT reachable through an API: the participation rates (response_rate, excl_swd, excl_ell) come from the NCES Technical
// Documentation web pages (reason no_api). Never writes public/data, never applies a fix.
import { smallGet, emit } from './small-common.mjs';

export const SYSTEM = 'nces-naep';
const BASE = 'https://www.nationsreportcard.gov/DataService/GetAdhocData.aspx';
const STAT = { score: 'MN:MN', share_students: 'RP:RP', pct_below_basic: 'ALC:BB', pct_at_or_above_basic: 'ALC:AB', pct_at_or_above_proficient: 'ALC:AP', pct_advanced: 'ALC:AD', pct_at_basic: 'ALD:BA', pct_at_proficient: 'ALD:PR', score_sd: 'SD:SD', score_p10: 'PC:P1', score_p25: 'PC:P2', score_p50: 'PC:P5', score_p75: 'PC:P7', score_p90: 'PC:P9' };
const SUBJ = {   // slug -> [subject, scale]
  math: ['MAT', 'MRPCM'], math_number: ['MAT', 'MRPS1'], math_measurement: ['MAT', 'MRPS2'], math_geometry: ['MAT', 'MRPS3'], math_data: ['MAT', 'MRPS4'], math_algebra: ['MAT', 'MRPS5'],
  reading: ['RED', 'RRPCM'], reading_literary: ['RED', 'RRPS1'], reading_info: ['RED', 'RRPS2'], reading_task: ['RED', 'RRPS3'], reading_use_info: ['RED', 'RRPS4'],
  science: ['SCI', 'SRPCM'], science_physical: ['SCI', 'SRPS1'], science_earth: ['SCI', 'SRPS2'], science_life: ['SCI', 'SRPS3'], science2009: ['SCI', 'SRPUV'], writing: ['WRI', 'WRIRP'], reading_vocab: ['VOC', 'VOCRP'],
};
const RACE = { White: 'white', Black: 'black', Hispanic: 'hispanic', 'Asian/Pacific Islander': 'asian', Asian: 'asian', 'American Indian/Alaska Native': 'aian', 'Native Hawaiian/Other Pacific Islander': 'nhpi', 'Two or more races': 'multiracial', Unclassified: 'other', Other: 'other', 'All students': 'all' };
const LEGACY = { 'education.naep_grade4_math_race': ['math', 4], 'education.naep_grade8_math_race': ['math', 8], 'education.naep_grade4_reading_race': ['reading', 4], 'education.naep_grade8_reading_race': ['reading', 8] };
const MAIN_RX = /^nea_edu_naep_([a-z0-9_]+?)_g(4|8|12)_(score_p\d+|score_sd|score|share_students|pct_[a-z_]+?)(_race10)?$/;
const PART_RX = /^nea_edu_naep_(math|reading)_g(4|8)_(response_rate|excl_swd|excl_ell)$/;
export const claims = (id) => id in LEGACY || PART_RX.test(id) || (MAIN_RX.test(id) && parseId(id) !== null);

/** { slug, subject, scale, grade, stat, code, race10 } or null */
export function parseId(id) {
  if (id in LEGACY) { const [slug, grade] = LEGACY[id]; return { slug, subject: SUBJ[slug][0], scale: SUBJ[slug][1], grade, stat: 'score', code: STAT.score, race10: false, legacy: true }; }
  const m = id.match(MAIN_RX); if (!m || !SUBJ[m[1]] || !STAT[m[3]]) return null;
  return { slug: m[1], subject: SUBJ[m[1]][0], scale: SUBJ[m[1]][1], grade: Number(m[2]), stat: m[3], code: STAT[m[3]], race10: !!m[4], legacy: false };
}
const reqUrl = (subject, grade, scale, ys, variable, stats) => `${BASE}?type=data&subject=${subject}&grade=${grade}&subscale=${scale}&variable=${variable}&jurisdiction=NE&stattype=${stats}&Year=${ys}&QCData=true`;

export function makeGetter({ rec } = {}) {
  const memo = new Map();
  const one = async (subject, grade, scale, ys, variable, stats) => {
    const r = await smallGet({ source: 'naep', vintage: 'GetAdhocData', url: reqUrl(subject, grade, scale, ys, variable, stats), gapMs: 650 });
    rec?.noteOrigin(SYSTEM, 'DataService/GetAdhocData', 'GetAdhocData', r.fetched_at, r.from);
    if (r.status === 'missing') return { missing: true }; if (r.status === 'blocked') return { blocked: true };
    if (r.status !== 'ok' || !r.body || !Array.isArray(r.body.result)) return { nf: true };
    return { result: r.body.result };
  };
  /** -> { result: [...records of NE], sample } | { nf } | { missing } | { blocked }. Tries R3 then R2; a combined call that fails as a whole falls back to one call per statistic */
  return async (subject, grade, scale, year, variable, stats) => {
    const k = [subject, grade, scale, year, variable, stats.join(',')].join('|');
    if (memo.has(k)) return memo.get(k);
    const p = (async () => {
      for (const sample of ['R3', 'R2']) {
        const ys = `${year}${sample}`;
        let t = await one(subject, grade, scale, ys, variable, stats.join(','));
        if (t.missing || t.blocked) return t;
        if (t.nf && stats.length > 1) {
          const parts = []; for (const st of stats) { const q = await one(subject, grade, scale, ys, variable, st); if (q.missing || q.blocked) return q; if (q.result) parts.push(...q.result); }
          t = parts.length ? { result: parts } : { nf: true };
        }
        if (t.result && t.result.length) return { result: t.result, sample };
      }
      return { nf: true };
    })();
    memo.set(k, p);
    return p;
  };
}

/** the origin value of one NE record: { found, value, moe, why } following build_naep.mjs mkRow */
export function fromRecord(x) {
  if (!x) return { found: false, why: 'record_not_in_origin' };
  const structural = !x.isStatDisplayable && (x.errorFlag & (32 | 64));
  if (structural) return { found: false, why: 'not_published_structural_flag_' + x.errorFlag };
  const has = x.isStatDisplayable === 1 && x.value !== 999 && !(x.errorFlag & 1) && typeof x.value === 'number';
  if (!has) return { found: false, why: 'not_displayable_errorFlag_' + x.errorFlag };
  const se = typeof x.stdError === 'number' && x.stdError >= 0 ? x.stdError : null;
  return { found: true, value: x.value, moe: se === null ? null : 1.96 * se };
}

export async function verifyServed({ byLevel, idIn, meta, levels, years, rec, getter }) {
  const L = byLevel.get('state'); if (!L || !levels.includes('state')) return;
  // the statistics each (subject, scale, grade, year, variable) call has to carry: the union over the served rows
  const need = new Map();
  const varOf = (sp, race) => (race === 'all' ? 'TOTAL' : sp.race10 ? 'SRACE10' : 'SDRACE');
  for (const year of L.keys()) for (const [id, rows] of L.get(year)) {
    if (!idIn.has(id)) continue; const sp = parseId(id); if (!sp) continue;
    for (const r of rows) { const k = [sp.subject, sp.grade, sp.scale, year, varOf(sp, r.race)].join('|'); (need.get(k) ?? need.set(k, new Set()).get(k)).add(sp.code); }
  }
  // prefetch the calls (a few in flight; the cross-process throttle caps the live rate)
  { const jobs = [...need.entries()].map(([k, set]) => { const [subject, grade, scale, year, variable] = k.split('|'); return [subject, Number(grade), scale, Number(year), variable, [...set].sort()]; }); let i = 0;
    await Promise.all(Array.from({ length: 2 }, async () => { for (;;) { const j = jobs[i++]; if (!j) return; await getter(...j); } })); }
  for (const year of [...L.keys()].sort()) {
    if (years && !years.includes(String(year))) continue;
    for (const [id, rows] of L.get(year)) {
      if (!idIn.has(id)) continue;
      const decimals = meta.get(id)?.decimals ?? null; const yr = String(year);
      if (PART_RX.test(id)) { for (const r of rows) rec.unverifiableCell({ id, level: 'state', year: yr, served: r, reason: 'no_api' }); continue; }
      const sp = parseId(id);
      for (const r of rows) {
        if (!sp) { rec.unverifiableCell({ id, level: 'state', year: yr, served: r, reason: 'no_origin_rule_for_cell' }); continue; }
        const variable = varOf(sp, r.race);
        const t = await getter(sp.subject, sp.grade, sp.scale, Number(year), variable, [...need.get([sp.subject, sp.grade, sp.scale, year, variable].join('|'))].sort());
        if (!t.result) { emit({ rec, id, level: 'state', year: yr, r, decimals, origin: null, blocked: t.missing ? 'cache_miss_offline' : t.blocked ? 'source_blocked' : 'origin_not_published' }); continue; }
        const x = t.result.find((q) => q.stattype === sp.code && q.jurisdiction === 'NE' && q.variable === variable && RACE[q.varValueLabel] === r.race);
        const o = fromRecord(x);
        emit({ rec, id, level: 'state', year: yr, r, decimals, origin: { found: o.found, value: o.value ?? null, moe: o.moe ?? null, directlyPublished: true, transform: null, suppressByRule: null }, moe: typeof r.moe === 'number' ? r.moe : null, originMoe: o.moe ?? null, root: o.why,
          request: `nationsreportcard.gov GetAdhocData subject=${sp.subject} grade=${sp.grade} subscale=${sp.scale} variable=${variable} jurisdiction=NE stattype=${sp.code} Year=${year}${t.sample} race=${r.race}` });
      }
    }
  }
}

export async function runBackend({ idIn, meta, byLevel, levels, years, rec, log }) {
  const getter = makeGetter({ rec });
  await verifyServed({ byLevel, idIn, meta, levels, years, rec, getter });
  log('naep: done');
}

// ---------------------------------------------------------------- breadcrumb recipes
export function recipeFor(id, entry) {
  if (!claims(id)) return null;
  const dec = Number.isInteger(entry.decimals) ? entry.decimals : 0;
  const base = {
    source: { system: SYSTEM, api: 'nationsreportcard.gov/DataService/GetAdhocData.aspx', dataset: 'NAEP Data Service' },
    vintage: { rule: 'served year = the NAEP assessment year; sample R3 (accommodations permitted) when published, else R2' },
    geography: { levels: ['state'] },
    rounding: { decimals: dec, tolerance: 'half a unit of the larger of the registry decimals and the decimals the served value is written with (4 decimals)' },
    precision: { basis: 'published_margin_or_none', fields: ['moe', 'se'], note: 'NAEP publishes a standard error per statistic; the served margin is 1.96 x the standard error' },
  };
  if (PART_RX.test(id)) return { ...base, source: { system: SYSTEM, api: 'nces.ed.gov/nationsreportcard/tdw/sample_design (web pages, not an API)', dataset: 'NAEP Technical Documentation' }, request: { template: 'https://nces.ed.gov/nationsreportcard/tdw/sample_design/{year}/...', note: 'HTML tables of the NCES Technical Documentation: no API; reported no_api by the verifier' }, selection: { statistic: PART_RX.exec(id)[3], rows: 'Nebraska' }, transform: { id: 'published_value', formula: 'the published weighted rate' }, generator: ['scripts/data-pull/education/naep/fetch_participation.mjs', 'scripts/data-pull/education/naep/build_naep.mjs'] };
  const sp = parseId(id);
  return { ...base, request: { template: `${BASE}?type=data&subject={subject}&grade={grade}&subscale={scale}&variable={TOTAL|SDRACE|SRACE10}&jurisdiction=NE&stattype={statistic}&Year={year}{R3|R2}&QCData=true`, note: 'keyless; one call per (subject, scale, grade, year, variable) carries every needed statistic' },
    selection: { subject: sp.subject, scale: sp.scale, grade: sp.grade, statistic: sp.code, variable: 'TOTAL for all students, SDRACE (SRACE10 for the _race10 ids) for the race groups' },
    transform: { id: 'published_value', formula: 'the published NAEP statistic (value), margin 1.96 x stdError; no origin value when the record is not displayable (errorFlag bit 1, value 999)' },
    generator: sp.legacy ? ['(legacy fold series, no generator in the repo; same API)'] : ['scripts/data-pull/education/naep/plan.mjs', 'scripts/data-pull/education/naep/build_naep.mjs'] };
}
