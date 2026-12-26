/**
 * grant-builder-text.ts -- the fixed claims of the Grant Builder's needs statement that are NOT computed from a gap (stat-grant-cna).
 *
 * Every sentence here makes a claim a funder may rely on, so each one states only what its source supports:
 *  - qctStatement: a Qualified Census Tract is a CENSUS TRACT designated by HUD. The builder used to say "ZIP 68046 IS A QUALIFIED
 *    CENSUS TRACT -- 30% LIHTC basis boost applies" whenever ANY tract of the ZIP's county was designated (and its ZIP-to-county ranges
 *    put Papillion, Bellevue and Gretna in Douglas County). A ZIP is not a tract, a county is not a ZIP: the statement now names the
 *    designation year, how many tracts the COUNTY holds, and sends the reader to HUD's lookup for the site's own tract.
 *  - LEGISLATIVE_CONTEXT: the program legislation lines, with no typed bill count (the old text said "1,847 tracked bills", a number
 *    that goes stale with every bill filed).
 *  - A ZIP's county is NOT derived from a numeric ZIP range (the old ranges were wrong: 68001-68197 is not all Douglas County). The Atlas holds no
 *    ZCTA-to-county table, so for a ZIP the statement lists the counties that hold designated tracts and never says the ZIP is one.
 */

export interface QctEntryLike {
  county_fips: string;
  is_qct: boolean;
  county_name?: string;
  qct_year?: number;
}

export type QctVerdict = 'county_has_qct' | 'county_has_none' | 'unknown';

export interface QctStatement {
  verdict: QctVerdict;
  /** the sentence printed in Section B of the Word file and on the page */
  text: string;
  /** number of designated tracts in the county (null when unknown) */
  countyQctTracts: number | null;
  year: number | null;
}

/**
 * What can honestly be said about QCT status for a ZIP, from the county's designated tracts.
 * countyFips is the 3-digit county code of the ZIP (null when the county of the ZIP is not known).
 */
export function qctStatement(args: {
  zip: string;
  countyFips: string | null;
  countyName?: string | null;
  crosswalk: readonly QctEntryLike[];
}): QctStatement {
  const { zip, countyFips, crosswalk } = args;
  const designated = crosswalk.filter((e) => e.is_qct);
  const years = [...new Set(designated.map((e) => e.qct_year).filter((y): y is number => typeof y === 'number'))].sort();
  const year = years.length ? years[years.length - 1] : null;
  const yearText = year ? `HUD ${year} designation` : 'HUD designation (year not stated)';
  if (!zip) {
    return { verdict: 'unknown', countyQctTracts: null, year, text: 'QCT eligibility is determined for a census tract; build a ZIP code to see the QCT tracts of its county (verify the site\'s own tract at huduser.gov).' };
  }
  if (crosswalk.length === 0) {
    return { verdict: 'unknown', countyQctTracts: null, year, text: `QCT status for ZIP ${zip} is not available here; look up the site's census tract at huduser.gov/portal/sadda/sadda_qct.html before claiming a QCT basis boost.` };
  }
  if (countyFips == null) {
    const names = [...new Set(designated.map((e) => e.county_name).filter((n): n is string => !!n))].sort();
    return {
      verdict: 'unknown',
      countyQctTracts: null,
      year,
      text:
        `QCT status is a census-tract designation, not a ZIP-code one, so the Atlas does not state it for ZIP ${zip}. The ${yearText} lists ${designated.length} Nebraska tracts in ${names.length} counties (${names.join(', ')}). ` +
        `Confirm the site's own census tract at huduser.gov/portal/sadda/sadda_qct.html before claiming a QCT basis boost.`,
    };
  }
  const inCounty = designated.filter((e) => e.county_fips === countyFips);
  const county = args.countyName || inCounty[0]?.county_name || `county ${countyFips}`;
  if (inCounty.length > 0) {
    const n = inCounty.length;
    return {
      verdict: 'county_has_qct',
      countyQctTracts: n,
      year,
      text:
        `${county} has ${n} Qualified Census Tract${n === 1 ? '' : 's'} (${yearText}). ZIP ${zip} is not itself a census tract, so this does not show that ZIP ${zip} or the project site is in a QCT: ` +
        `confirm the site's own census tract at huduser.gov/portal/sadda/sadda_qct.html. A project in a QCT can qualify for the 30% LIHTC basis boost (130% eligible basis) under Section 42.`,
    };
  }
  return {
    verdict: 'county_has_none',
    countyQctTracts: 0,
    year,
    text: `${county} has no Qualified Census Tract in the ${yearText} used by the Atlas, so no QCT basis boost is shown for ZIP ${zip}. A Difficult Development Area or a later HUD designation may still apply (verify at huduser.gov).`,
  };
}

/** Program legislation lines for Section D. No bill counts: the Atlas Legislation tab holds the live list. */
export const LEGISLATIVE_CONTEXT: Record<'hud' | 'cdc' | 'doj' | 'doe' | 'dol', string> = {
  hud: 'Relevant 109th Legislature legislation: Affordable housing bills, QCT designation updates, CDBG appropriations, and Community Development amendments. Use the Nebraska Equity Atlas Legislation tab to find the bills related to housing equity and displacement.',
  cdc: 'Relevant 109th Legislature legislation: Medicaid expansion, community health center funding, HRSA Health Center Fund reauthorization, and health equity categorical grants. Cross-reference with Nebraska uninsured rate and health disparity data in the Atlas.',
  doj: 'Relevant 109th Legislature legislation: Juvenile justice reform, sentencing disparity reduction, reentry program funding, and VOCA reauthorization. Cross-reference with Nebraska incarceration rates and arrest disparity data in the Atlas (see Criminal Justice domain).',
  doe: 'Relevant 109th Legislature legislation: Title I funding formula updates, early childhood education expansion, school funding equity bills, and 21st Century Community Learning Centers. Use Atlas education domain data — graduation rate gaps, ACT scores by race — to contextualize need.',
  dol: 'Relevant 109th Legislature legislation: WIOA reauthorization, workforce development funding, registered apprenticeship expansion, and wage equity bills. Nebraska workforce disparity data for the selected population is available in the Economics domain of the Atlas.',
};

/**
 * The LMI percentage the applicant types (HUD CHAS). parseFloat("abc") is NaN and used to be printed as "NaN% (HUD CHAS ...)"; a value
 * outside 0-100 is not a percentage. null = nothing usable was entered (the narrative then asks for the figure instead of printing one).
 */
export function parseLmiPercent(raw: string | null | undefined): number | null {
  const t = (raw ?? '').trim().replace(/%$/, '').trim();
  if (!/^\d{1,3}(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
}

export interface BenchmarkEntryLike {
  target: number;
  year: number | null;
  direction: 'increase' | 'decrease' | string;
  benchmark_type?: string;
  objective_id: string;
  description: string;
}

/** "HP2030 target (2030): <= 8.0%" for a Healthy People 2030 objective; "Benchmark, not an HP2030 objective: >= 65.0%" for any other. */
export function benchmarkTargetText(entry: BenchmarkEntryLike, formattedTarget: string): string {
  const cmp = entry.direction === 'decrease' ? '≤' : '≥';
  if (entry.benchmark_type === 'hp2030') return `HP2030 target${entry.year != null ? ` (${entry.year})` : ''}: ${cmp} ${formattedTarget}`;
  return `Benchmark, not an HP2030 objective: ${cmp} ${formattedTarget}`;
}

/** The first whole sentence of a benchmark description (never cut mid-number at a character count, as the 90-character cut used to do). */
export function firstSentence(description: string): string {
  const t = (description ?? '').trim();
  return t.split(/(?<=[.!?])\s+(?=[A-Z(])/)[0] ?? t;
}
