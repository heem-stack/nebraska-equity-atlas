import { indicatorCountApprox, domainCount } from '@/lib/seo-site';
import standardConstants from '@/lib/data-standard-constants.json';

/** Reliability thresholds quoted in copy. The zero-percent margin of error is imported from the one shared constants file;
 *  the other two are STATS.MIN_DENOMINATOR and the CV limit in scripts/data-quality/standard.mjs (docs/data-standard.md
 *  section 6), and __tests__/seo-site-counts.test.ts fails if the standard stops saying so. */
export const MIN_UNIVERSE = 100;
export const MAX_CV = 0.4;
export const ZERO_PCT_MAX_MOE_PTS: number = standardConstants.ZERO_PCT_MAX_MOE_PTS;

// Every fact below is taken from the app's own code and copy: lib/disparity-metrics.ts (metrics), docs/data-standard.md
// (suppression, race basis), components/help-client.tsx (sources, vintage, terms), public/data/downloads_meta.json (source
// names) and lib/seo-site.ts (counts derived from the data at build time). Do not add claims that are not backed there.
export const FAQ: Array<{ q: string; a: string }> = [
  {
    q: 'What is Nebraska Equity Atlas?',
    a: `Nebraska Equity Atlas is a free, public data tool from PPRP Innovations in Omaha, Nebraska. It brings together about ${indicatorCountApprox} indicators in ${domainCount} domains from public sources and shows how outcomes differ by race and ethnicity for Nebraska, its 93 counties, cities and towns, and ZIP codes.`,
  },
  {
    q: 'Where does the data come from?',
    a: 'All indicators come from public sources, mainly the U.S. Census Bureau American Community Survey (ACS), the CDC (BRFSS and WONDER), the Bureau of Labor Statistics, HUD (CHAS and Qualified Census Tracts), the FBI Uniform Crime Reporting program, the U.S. Department of Education Civil Rights Data Collection, the Nebraska Department of Education, Nebraska DHHS vital statistics, and other public datasets. Each indicator lists its source and data vintage.',
  },
  {
    q: 'What is each group compared with?',
    a: 'On a results page, each race and ethnicity group is compared with the overall rate for that place. On the statewide page that is the Nebraska state average, shown as the "NE State Avg" row. Some composite scores, such as the Racial Equity Index, are described in the Help Center as using the White (non-Hispanic) population as the reference. A reference is a methodological choice, not a judgment about any group.',
  },
  {
    q: 'How is a disparity calculated?',
    a: 'For each indicator, the Atlas divides a group’s rate by the reference rate (the place’s overall rate, or on the statewide page the Nebraska state average) to get a rate ratio (RR), and subtracts the two to get a rate difference (RD). A rate ratio of 2.0 means the group experiences the outcome at twice the reference rate. The Atlas also reports a population attributable risk percentage (PAR%), a 95% confidence interval for the log rate ratio, and flags statistical significance after a Benjamini-Hochberg false discovery rate correction at q = 0.05.',
  },
  {
    q: 'What is the difference between an indicator and a measure?',
    a: 'An indicator is one distinct statistic, such as the poverty rate. A measure is one row in a results table. An indicator can be reported in more than one way, so a table can have more rows than there are indicators. Counts of indicators on this site count each distinct indicator once.',
  },
  {
    q: 'Why is a value missing or suppressed?',
    a: `The Atlas suppresses a value rather than show an unreliable one. A value is suppressed when a rate or share rests on fewer than ${MIN_UNIVERSE} people or units, when its coefficient of variation is above ${MAX_CV.toFixed(2)}, when an estimate of exactly zero percent has a margin of error wider than ${ZERO_PCT_MAX_MOE_PTS} percentage points, when a median is reported only as the source's upper or lower limit, or when a value is impossible, such as a negative count. Suppressed values are never displayed, charted, ranked, or used in a ratio.`,
  },
  {
    q: 'How current is the data?',
    a: 'Most indicators use the most recent public release. ACS 5-year estimates are typically published 12 to 18 months after the survey period ends, and the dataset year is shown with every indicator. The dataset is updated annually, typically in the fall when new ACS releases are available.',
  },
  {
    q: 'Are these official government statistics?',
    a: 'No. Nebraska Equity Atlas is an independent analysis and is not produced, endorsed, or affiliated with the Census Bureau, BLS, HUD, the CDC, or any other agency. Composite scores such as the Racial Equity Index and Equity Gap Score are calculations of PPRP Innovations.',
  },
  {
    q: 'How do I cite or reuse the data?',
    a: 'The terms of use allow non-commercial public-interest use, such as research, advocacy, journalism, grant writing, and education, with attribution: Nebraska Equity Atlas, PPRP Innovations (neequityatlas.com), plus the source agency and vintage. The full terms are in the Help Center.',
  },
];
