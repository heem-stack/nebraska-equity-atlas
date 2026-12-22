import type { IndicatorRow } from '@/lib/types';
import { publishedValue, safeRateRatio, type GuardRow } from '@/lib/data-guards';
import { isImplausibleZero } from '@/lib/analyze-display';

export type CanSummary = {
  indicatorId: string; domain: string; black: number | null; white?: number | null; rr?: number | null; year?: number;
  hispanic?: number | null; asian?: number | null; aian?: number | null; nhpi?: number | null;
  multiracial?: number | null; other?: number | null; ne_state_avg?: number | null; poc?: number | null;
};

export function buildCanMap(rows: IndicatorRow[]): Map<string, CanSummary> {
  const groups = new Map<string, IndicatorRow[]>();
  for (const r of rows) {
    if (!groups.has(r.indicator_id)) groups.set(r.indicator_id, []);
    groups.get(r.indicator_id)!.push(r);
  }
  const map = new Map<string, CanSummary>();
  for (const [id, rawGrp] of groups) {
    // suppressed rows keep their raw value in the data; only published values may be shown or compared
    // a share stored as exactly 0 for a group (NSCAS Math AIAN, Howard County Multiracial poverty) is not a published value (R4-7)
    const grp = rawGrp.filter(r => { const pv = publishedValue(r as unknown as GuardRow); return pv != null && !isImplausibleZero(id, pv); });
    if (grp.length === 0) continue;
    const getCode = (r: IndicatorRow): string | undefined =>
      (r as unknown as { race_code?: string }).race_code ?? r.race_group;
    const b = grp.find(r => { const c = getCode(r); return c === 'B' || c === 'BLA' || c === 'Black or African American' || c === 'black' || c === 'Black' || c === 'Black alone' || c === 'Black or African American alone'; });
    const w = grp.find(r => { const c = getCode(r); return c === 'W' || c === 'WNH' || c === 'WHI' || c === 'W_NH' || c === 'white' || (typeof c === 'string' && c.startsWith('White') && !c.includes('Not')); });
    const h = grp.find(r => { const c = getCode(r); return c === 'H' || c === 'HIS' || c === 'Hispanic or Latino' || c === 'hispanic' || c === 'Hispanic (any race)' || c === 'Hispanic/Latino' || c === 'Hispanic' || c === 'Hispanic or Latino (any race)' || c === 'Latino'; });
    const a = grp.find(r => { const c = getCode(r); return c === 'A' || c === 'ASI' || c === 'asian' || c === 'Asian alone' || c === 'Asian'; });
    const n = grp.find(r => { const c = getCode(r); return c === 'AIA' || c === 'AIAN' || c === 'American Indian or Alaska Native' || c === 'aian' || c === 'American Indian and Alaska Native alone' || c === 'American Indian and Alaska Native' || c === 'American Indian/Alaska Native alone' || c === 'American Indian / Alaska Native alone' || c === 'American Indian / Alaska Native' || c === 'Native American' || c === 'American Indian'; });
    const p = grp.find(r => { const c = getCode(r); return c === 'NHP' || c === 'NHPI' || c === 'nhpi' || c === 'Native Hawaiian and Other Pacific Islander alone' || c === 'Native Hawaiian and Other Pacific Islander' || c === 'Native Hawaiian / Pacific Islander alone' || c === 'Native Hawaiian/Pacific Islander'; });
    const m = grp.find(r => { const c = getCode(r); return c === 'MUL' || c === 'TOM' || c === 'Two or more races' || c === 'Two or More Races' || c === 'multiracial' || c === 'Multiracial' || c === 'Two or more races alone' || c === 'Other/Two+ races'; });
    const oth = grp.find(r => { const c = getCode(r); return c === 'O' || c === 'OTH' || c === 'OTHER' || c === 'other' || c === 'Other' || c === 'Some other race alone' || c === 'Other race'; });
    const tot = grp.find(r => { const c = getCode(r); return c === 'TOT' || c === 'total' || c === 'Total' || c === 'Nebraska State Average' || c === 'NE State Average' || c === 'All' || c === 'All races'; });
    // 2026-12-17: 'People of color'/poc is a real, distinct race_group in the newer
    // "_r1_allrace" source files (confirmed via geo_indicators_social_justice_r1_allrace.json
    // and geo_indicators_education_r1_allrace.json, which both carry a 9-code schema where
    // raceth=06 is 'Mixed/other' (multiracial) and raceth=07 is a SEPARATE 'People of color'
    // aggregate with its own real values). Deliberately NOT matching on raw strings that could
    // also appear in the older/legacy "_allrace"/"_allrace_v2" files, where raceth=07 carries
    // CONFLICTING labels on the same row (race_label says 'Multiracial', raceth_label says
    // 'People of color') -- those legacy files are not currently imported by any Analyze page
    // (confirmed via grep across app/analyze/*/page.tsx), so this matcher only ever sees the
    // clean, unambiguous r1-style rows in practice; if a legacy file is ever wired in later,
    // re-check for the same race_label/raceth_label conflict before trusting this match.
    const poc = grp.find(r => { const c = getCode(r); return c === 'POC' || c === 'poc' || c === 'People of color' || c === 'People of Color'; });
    const yr = (grp[0] as unknown as { vintage_year?: number }).vintage_year ?? grp[0].vintage_year ?? undefined;
    const anyRacePresent = [b, w, h, a, n, p, m, oth, tot, poc].some(x => x?.value != null);
    if (anyRacePresent) {
      map.set(id, {
        indicatorId: id, domain: grp[0].domain,
        black: b?.value ?? null, white: w?.value ?? null,
        year: yr as number | undefined,
        hispanic: h?.value ?? null, asian: a?.value ?? null, aian: n?.value ?? null,
        nhpi: p?.value ?? null, multiracial: m?.value ?? null, other: oth?.value ?? null, ne_state_avg: tot?.value ?? null,
        poc: poc?.value ?? null,
      });
    }
  }
  return map;
}


/** One race group's value from a summary-like object (CanSummary, CvResult, ...); null when absent. */
export function groupValue(c: Record<string, number | null | undefined> | null, race: string): number | null {
  return c ? (c[race] ?? null) : null;
}

/** focus / compare rate ratio of two groups; null when either is missing or the reference is zero (never Infinity/NaN). */
export function dynRateRatio(c: Record<string, number | null | undefined> | null, focus: string, compare: string): number | null {
  return safeRateRatio({ value: groupValue(c, focus) }, { value: groupValue(c, compare) });
}
