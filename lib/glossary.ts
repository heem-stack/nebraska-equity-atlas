// Single glossary content registry, shared by the /help page's full accordion
// (components/help-client.tsx) and the inline <GlossaryTerm>/<GlossaryIcon> popovers used
// wherever an abbreviation or domain term appears in a table header, legend or export column
// (results table, disparity table, downloads catalog, map legends, search sidebar).
//
// `related` cross-references other entries by `key`, so a reader who opens "Equity Gap" is
// pointed at "Rate Ratio" / "Disparity" / "REI" instead of needing to already know those are
// the same family of concept under different names across pages.

export interface GlossaryEntry {
  key: string;
  term: string;
  definition: string;
  related?: string[];
}

export const GLOSSARY: GlossaryEntry[] = [
  {
    key: 'rei',
    term: 'REI (Racial Equity Index)',
    definition:
      'A 0–100 composite score measuring how closely a racial/ethnic group’s outcomes match the White (non-Hispanic) benchmark across every indicator in a domain. 100 = perfect parity; lower scores mean greater disparity. See the full methodology on the Help page.',
    related: ['rate-ratio', 'equity-gap', 'index-of-disparity'],
  },
  {
    key: 'rate-ratio',
    term: 'Rate Ratio (RR)',
    definition:
      'A group’s rate divided by the reference group’s rate (NE State Average or White, non-Hispanic). RR = 2.0× means the group experiences the outcome at twice the reference rate. RR > 1 is worse for a lower-is-better indicator; below 1 is better.',
    related: ['rate-diff', 'par', 'equity-gap'],
  },
  {
    key: 'rate-diff',
    term: 'Rate Difference (RD)',
    definition:
      'The absolute difference between a group’s rate and the reference rate, in the indicator’s own unit (percentage points, dollars, etc.) rather than as a multiplier. A Rate Ratio of 2.0× on a small base rate can correspond to a small Rate Difference.',
    related: ['rate-ratio'],
  },
  {
    key: 'par',
    term: 'PAR% (Population Attributable Risk)',
    definition:
      'The share of a group’s burden that would be eliminated if that group’s rate matched the reference rate, expressed as a percent. Calculated from the Rate Ratio via Levin’s formula. Higher PAR% means more of the observed burden is attributable to the disparity itself.',
    related: ['rate-ratio', 'index-of-disparity'],
  },
  {
    key: 'index-of-disparity',
    term: 'Index of Disparity (IoD)',
    definition:
      'An AHRQ measure of how spread out outcomes are across all racial/ethnic groups for one indicator: the average absolute deviation of each group’s rate from the reference rate, divided by the reference rate, ×100. 0 = every group has the same rate; higher = more disparity overall.',
    related: ['bgv', 'rei'],
  },
  {
    key: 'bgv',
    term: 'BGV (Between-Group Variance)',
    definition:
      'The statistical variance of rates across all race/ethnicity groups available for one indicator. Unlike the Index of Disparity, BGV is in squared units of the original measure, so it is best used to compare the spread of the same indicator across geographies, not across different indicators.',
    related: ['index-of-disparity'],
  },
  {
    key: 'ln-rr',
    term: 'ln(RR) — natural log of Rate Ratio',
    definition:
      'The Rate Ratio on a logarithmic scale, used because ratios are skewed (a 2× increase and a 2× decrease are not symmetric on the raw scale, but are symmetric as ln(2) and −ln(2)). A value of 0 means parity; positive values mean the group’s rate is higher.',
    related: ['rate-ratio', 'bh-fdr'],
  },
  {
    key: 'bh-fdr',
    term: 'BH-FDR (Benjamini-Hochberg False Discovery Rate)',
    definition:
      'A statistical correction applied when testing many indicators at once, to control how many "significant" results are likely false positives purely from running so many tests. A result marked significant after BH-FDR correction (q = 0.05) is unlikely to be due to chance alone, even after testing hundreds of indicators.',
    related: ['ln-rr'],
  },
  {
    key: 'equity-gap',
    term: 'Equity Gap',
    definition:
      'General term used on this site for a racial/ethnic disparity in an outcome — the same underlying concept as a Rate Ratio or Rate Difference above 1.0× / above zero, described in plain language. "Equity Gap," "disparity," and "Rate Ratio" refer to the same thing at different levels of technical detail.',
    related: ['rate-ratio', 'rate-diff', 'black-white-gap'],
  },
  {
    key: 'black-white-gap',
    term: 'Black–White Gap',
    definition:
      'A summary statistic specifically comparing Black/African American outcomes to White (non-Hispanic) outcomes, shown as one headline number on the Results page. It is a special case of the general Equity Gap / Rate Ratio concept, restricted to those two groups.',
    related: ['equity-gap', 'rate-ratio'],
  },
  {
    key: 'zcta',
    term: 'ZCTA (ZIP Code Tabulation Area)',
    definition:
      'The Census Bureau’s approximation of a ZIP code as a geographic area, used because ZIP codes themselves are mail-delivery routes, not areas with fixed boundaries. Most "ZIP code" data on this site is really ZCTA-level data, which is why ZCTA and ZIP are used interchangeably here.',
  },
  {
    key: 'sobn',
    term: 'SOBN (State of Black Nebraska)',
    definition:
      'The internal project name for the full underlying database this site is built from (seen in the filename sobn.duckdb on the Downloads page). It refers to the whole analytical dataset, not a Black-specific subset — the database itself covers all race/ethnicity groups.',
  },
  {
    key: 'suppressed',
    term: 'Suppressed value',
    definition:
      'A value withheld, not because it is zero, but because the underlying sample was too small (fewer than 10 observations, under Census disclosure-avoidance rules) to produce a reliable or privacy-safe estimate. Shown as "—†" (suppressed) rather than "N/A" (not collected) or "0" (an actual zero), so the three cannot be confused.',
  },
  {
    key: 'moe',
    term: 'MOE (Margin of Error)',
    definition:
      'The range around a survey-based estimate (such as ACS data) within which the true value is likely to fall, at a stated confidence level (typically 90%). A wide margin of error means the estimate is less precise — common for small race/ethnicity subgroups in small geographies.',
  },
];

const BY_KEY: Record<string, GlossaryEntry> = Object.fromEntries(GLOSSARY.map((e) => [e.key, e]));

export function getGlossaryEntry(key: string): GlossaryEntry | undefined {
  return BY_KEY[key];
}
