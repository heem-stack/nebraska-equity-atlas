/**
 * Canonical glossary entries for the methodology terms used across the Atlas
 * (Results tables, Analyze charts, Downloads, Budget/CNA/Grant Builder/Legislation).
 * Consumed by components/glossary-term.tsx for inline popovers, and by
 * help-client.tsx's Glossary section, which appends the entries it doesn't
 * already define by hand.
 */

export interface GlossaryEntry {
  key: string;
  term: string;
  definition: string;
  related?: string[];
}

export const GLOSSARY: GlossaryEntry[] = [
  {
    key: 'rei',
    term: 'REI',
    definition:
      "Racial Equity Index (REI-NE) — the Atlas's composite 0–100 parity score. For each indicator a group's value is compared with White's in the same place and year, applying the indicator's direction, and scored 100 × the smaller of (value ÷ White value, or White value ÷ value when lower is better) and 1: 100 means at parity with or better than White, 50 means twice as bad. Indicator scores average into domain scores, and domain scores into the REI. A place without enough reliable race-by-race data is Not rated. This is the REI-NE score shown on the Results page; the Analyze page scores use the same parity rule for each component.",
    related: ['index-of-disparity', 'black-white-gap', 'analyze-parity-score'],
  },
  {
    key: 'rr',
    term: 'RR (Rate Ratio)',
    definition:
      "A group's rate divided by the reference population's rate for an indicator. An RR of 2.0 means the group's rate is twice the reference rate; an RR of 0.5 means half. RR > 1 means the group is worse off for a negative outcome (or better off for a positive one) — direction depends on the indicator.",
    related: ['rate-diff', 'par', 'ln-rr'],
  },
  {
    key: 'rate-diff',
    term: 'RD (Rate Difference)',
    definition:
      "The absolute difference between a racial/ethnic group's rate and the reference population's rate (NE State Average by default), in the same units as the indicator (percentage points, dollars, per-100,000, etc.) — each value on this page is labeled with that unit (pts, $, per 100k) so it's clear at a glance. Unlike the Rate Ratio, which measures relative disparity and is comparable across indicators, RD measures the raw size of the gap and should only be compared within the same indicator: a $68,000 income gap and a 2-point uninsured-rate gap are not on the same scale. A positive RD means the group's rate is higher than the reference; a negative RD means lower.",
    related: ['rr', 'par'],
  },
  {
    key: 'par',
    term: 'PAR% (Population Attributable Risk)',
    definition:
      "An estimate of how much of a negative outcome's STATEWIDE burden could theoretically be reduced if a group's rate matched the rate of everyone else. Levin's formula: p(RR − 1) / [1 + p(RR − 1)] × 100, where p is the group's share of the population and RR is the group's rate divided by the rate of everyone OUTSIDE the group (the Atlas derives that from the group rate, the all-population rate and p). Unlike RR it depends on how large the group is, not just how disparate its rate is. It is defined only for rate indicators (percentages, shares, rates per population) where the group is worse off; a good-outcome percentage is restated as its opposite (for example, non-graduation). It is not shown for medians, dollar amounts, counts, indexes or indicators with no better or worse direction, or where no population share is on file for that race at that geography level.",
    related: ['rr', 'rate-diff', 'par-chart'],
  },
  {
    key: 'par-chart',
    term: 'PAR% (Analyze chart)',
    definition:
      "This Analyze chart's own PAR% is calculated differently from the Results page's PAR% above: it compares the reference group's rate to the best (lowest) rate observed among the groups shown — (reference − best) ÷ reference × 100 — rather than using Levin's formula on one focal group's Rate Ratio. Both describe 'how much of the gap could be closed,' but by different arithmetic, so the two numbers aren't directly comparable across pages.",
    related: ['par', 'rr'],
  },
  {
    key: 'index-of-disparity',
    term: 'IoD (Index of Disparity)',
    definition:
      "A single summary number for how spread out outcomes are across all racial/ethnic groups for an indicator, computed as the mean absolute deviation of each group's rate from the NE State Average, expressed as a percentage of that average (AHRQ method). 0 means every group has the same rate (perfect equity); higher values mean wider disparities. Because it's a percentage of deviation rather than a 0–100 scale, IoD can exceed 100% when group rates differ greatly from the state average.",
    related: ['bgv', 'rr', 'rei', 'mapd'],
  },
  {
    key: 'mapd',
    term: 'MAPD (Mean Absolute % Deviation)',
    definition:
      "This Analyze chart's label for the same AHRQ-style calculation as the Results page's Index of Disparity (IoD): the average, across all non-reference race groups, of how far each group's rate deviates from the NE State Average, as a percentage of that average. It's computed per-chart here rather than page-wide, so its number won't exactly match the Results page's IoD for the same indicator, but the underlying formula is the same.",
    related: ['index-of-disparity'],
  },
  {
    key: 'analyze-parity-score',
    term: 'Parity Score (Equity Index page)',
    definition:
      "The score shown on the Analyze section's \"Nebraska Racial Equity Index\" page. It is the same REI-NE score the Results page shows, read from the same file (rei_scores.json): each group's value compared with White's on every indicator in the same place and year, direction applied, scored 100 × the smaller of the ratio and 1, then averaged by domain and into the composite. 100 means at parity with or better than White; 50 means twice as bad. A place without enough reliable race-by-race data is Not rated and has no score.",
    related: ['rei', 'rr'],
  },
  {
    key: 'bgv',
    term: 'BGV (Between-Group Variance)',
    definition:
      "The statistical variance of an indicator's rate across all racial/ethnic groups with available data. Unlike the Index of Disparity, which is anchored to the NE State Average, BGV measures how spread out the group rates are from each other, in the indicator's own squared units. Higher BGV means the groups are more different from one another.",
    related: ['index-of-disparity'],
  },
  {
    key: 'ln-rr',
    term: 'ln(RR)',
    definition:
      "The natural log of the Rate Ratio, used to build a symmetric 95% confidence interval around it: ln(RR) ± 1.96 × SE. The SE comes from the published 90% margins of error of the two figures (SE = margin of error ÷ 1.645, then the delta method: SE of ln(RR) = square root of (SE of the group ÷ its rate)² + (SE of the average ÷ its rate)²). Where a margin of error is not published for a figure, the Atlas shows no interval and no significance star for that comparison ('not tested') instead of assuming a standard error. The group and the state average are treated as independent, so the interval is somewhat wide for a group that is a large share of the state.",
    related: ['rr', 'bh-fdr'],
  },
  {
    key: 'bh-fdr',
    term: 'BH-FDR',
    definition:
      "Benjamini-Hochberg False Discovery Rate correction — a statistical adjustment applied when testing many racial/ethnic group comparisons at once, to control how many of the differences flagged as 'statistically significant' are false positives. The Atlas applies the BH step-up procedure at a false discovery rate of q = 0.05 across the comparisons that could be tested on the list you are looking at (a comparison needs published margins of error to be tested). A disparity marked significant has survived this correction, making it a more conservative signal than an uncorrected p-value.",
    related: ['ln-rr'],
  },
  {
    key: 'aian',
    term: 'AIAN',
    definition:
      'American Indian and Alaska Native — a U.S. Census Bureau race category encompassing people who have origins in any of the original peoples of North and South America (including Central America) and who maintain tribal affiliation or community attachment. The Atlas includes AIAN as a focal population for rate-ratio and REI calculations; the largest AIAN concentrations in Nebraska are in Thurston County (Omaha Nation) and Douglas County.',
  },
  {
    key: 'nhpi',
    term: 'NHPI',
    definition:
      'Native Hawaiian and Other Pacific Islander — a U.S. Census Bureau race category for people who have origins in Hawaii, Guam, Samoa, or other Pacific Islands. The Atlas includes NHPI as a focal population where sample sizes permit reliable estimation; due to small population counts, many NHPI estimates are suppressed or carry wide margins of error at the county level.',
    related: ['suppressed', 'moe'],
  },
  {
    key: 'black-white-gap',
    term: 'Black-White Gap',
    definition:
      "A Rate Difference or Rate Ratio calculated specifically between Black or African American residents and the White (non-Hispanic) reference population for a given indicator. It's one specific instance of the Atlas's general Rate Difference/Rate Ratio methodology, not a separately defined statistic.",
    related: ['rate-diff', 'rr'],
  },
  {
    key: 'zcta',
    term: 'ZCTA',
    definition:
      "ZIP Code Tabulation Area — a Census Bureau geographic unit that approximates a U.S. Postal Service ZIP code boundary for statistical reporting. The Atlas uses ZCTAs (rather than postal ZIP codes directly) wherever ZIP-level data is shown, since ZCTAs are the unit the underlying Census and ACS data are published for; a ZCTA's area and population can differ slightly from the ZIP code of the same number.",
  },
  {
    key: 'sobn',
    term: 'SOBN',
    definition:
      "State of Black Nebraska — the organization (operating with PPRP Innovations) credited as a data source and co-author in the Atlas's citation guidance. The 'sobn.duckdb' file offered on the Downloads page is State of Black Nebraska's full analytical database snapshot.",
  },
  {
    key: 'suppressed',
    term: 'Suppressed',
    definition:
      "A data value withheld because the underlying sample size was too small to produce a reliable estimate, or to protect the privacy of the few individuals the estimate would represent (a Census disclosure-avoidance rule). A suppressed value should not be read as 'no disparity' or 'zero' — it means the real value is unknown, not that it was measured to be nothing.",
    related: ['moe'],
  },
  {
    key: 'moe',
    term: 'MOE (Margin of Error)',
    definition:
      'The range above and below a survey-based estimate (such as an ACS 5-year estimate) within which the true value is likely to fall, reflecting sampling uncertainty. A wider margin of error means less confidence in the precise number; indicators for smaller populations or smaller geographies typically carry wider margins of error.',
    related: ['suppressed'],
  },
  {
    key: 'evidence-based-estimate',
    term: 'Evidence-Based Estimate',
    definition:
      "Some Equity Gap Index scores on the Legislation page are not computed directly from the Atlas's own indicator data (unlike scores marked as computed, which use the same Rate Ratio methodology as the Results page). These are documented estimates drawn from published research and reporting on Nebraska-specific disparities in that domain. They use the same 0–100 scale for comparability, but are a different kind of evidence than a directly computed score.",
    related: ['rr'],
  },
  {
    key: 'equity-gap-ratio',
    term: 'Equity Gap Ratio',
    definition:
      "Budget's own measure of dispersion: the highest per-capita spending among all 9 racial groups divided by the lowest, for one domain in one fiscal year. Unlike the Rate Ratio, it always compares the widest-apart pair of groups rather than a chosen focal/reference pair, and it is always 1.0 or greater. It is not the same scale as REI or the Rate Ratio — a larger Equity Gap Ratio means a wider spread across groups, not a worse outcome for any one group in particular. These figures are a model, not direct program-by-race expenditure records: the domain's real FY2024 total budget (Nebraska Legislature Biennial Budget / NASBO State Expenditure Report) is split across races using the real 2020 Decennial Census population shares and an internally modeled relative multiplier per race and domain — that multiplier is not derived from a specific published report, though real Nebraska disparity research exists for related outcomes (see the DHHS Office of Health Disparities and Health Equity's reports for health, and UNO's Nebraska criminal-justice disparity report), measuring system contact and outcomes rather than government per-capita spending, which no Nebraska agency tracks by recipient race.",
    related: ['rr', 'least-served-county'],
  },
  {
    key: 'contracting-disparity',
    term: 'Contracting Disparity Ratio',
    definition:
      "The focal race's share of state contract dollars in a domain divided by the reference race's share, for vendor-owner race rather than program-recipient race. Like the Rate Ratio, a ratio below 1.0 means the focal group's businesses received a smaller share of contract dollars than the reference group's; above 1.0 means a larger share. It measures contracting/procurement equity, a different concept from the Rate Ratio's per-capita program-spending equity, even though both use the same focal÷reference orientation and severity thresholds.",
    related: ['rr', 'mbe'],
  },
  {
    key: 'mbe',
    term: 'MBE (Minority Business Enterprise)',
    definition:
      "This page's label for a state contract vendor whose business is majority-owned by someone who isn't white, drawn from the real NDAS system's self-reported MBE/WBE vendor certifications. It classifies who owns the business receiving the contract, not who the contracted work served or benefited. See Contracting Disparity Ratio for the same ownership-race breakdown by individual race rather than one combined non-white total.",
    related: ['contracting-disparity'],
  },
  {
    key: 'least-served-county',
    term: 'Least-Served County',
    definition:
      "The Nebraska county with the lowest total federal awards divided by its 2020 Census population — lowest per-capita federal spending, not lowest total spending, and not \"underserved\" in a programmatic or needs-based sense. A small-population county can rank at either extreme (highest or lowest per-capita) based on a single large award, so this stat is sensitive to population size, not just dollars received.",
    related: ['equity-gap-ratio'],
  },
  {
    key: 'qct',
    term: 'QCT (Qualified Census Tract)',
    definition:
      'A census tract HUD designates because at least 50% of its households earn less than 60% of the area median income, or because it has a poverty rate of 25% or higher. Properties built or rehabilitated in a QCT qualify for a 30% basis boost under the Low-Income Housing Tax Credit program, and QCT status can also support CDBG/HOME "presumed benefit" low-income-area determinations.',
    related: ['lihtc', 'cdbg', 'lmi'],
  },
  {
    key: 'lihtc',
    term: 'LIHTC (Low-Income Housing Tax Credit)',
    definition:
      "A federal tax-credit program (IRC Section 42) that subsidizes the construction and rehabilitation of affordable rental housing. A property in a Qualified Census Tract or Difficult Development Area receives a 30% increase (\"basis boost\") to the credit amount it can claim.",
    related: ['qct'],
  },
  {
    key: 'sdoh',
    term: 'SDOH (Social Determinants of Health)',
    definition:
      'The non-medical conditions — housing, income, education, neighborhood environment, access to food and transportation — that shape health outcomes alongside clinical care. Many of the Atlas\'s indicators outside the Health domain (housing, economics, education) double as SDOH measures for health-equity grant applications and needs assessments.',
  },
  {
    key: 'cdbg',
    term: 'CDBG (Community Development Block Grant)',
    definition:
      'A HUD formula grant program that funds local community-development activities — housing rehabilitation, infrastructure, public services — that primarily benefit low- and moderate-income (LMI) residents or areas.',
    related: ['lmi', 'qct'],
  },
  {
    key: 'lmi',
    term: 'LMI (Low- and Moderate-Income)',
    definition:
      "HUD's standard income threshold for many housing and community-development programs: a household or area counts as LMI if its income is at or below 80% of the area median income (AMI). \"LMI%\" on a map or table usually means the share of an area's households that meet this threshold.",
    related: ['cdbg'],
  },
  {
    key: 'voca',
    term: 'VOCA (Victims of Crime Act)',
    definition:
      'A 1984 federal law that funds state crime-victim compensation and services through the Crime Victims Fund, built from criminal fines and penalties rather than general tax revenue. VOCA funding supports the victim-services grants referenced in some Nebraska criminal-justice legislation.',
  },
  {
    key: 'wioa',
    term: 'WIOA (Workforce Innovation and Opportunity Act)',
    definition:
      "The federal law governing most publicly funded job-training and employment programs, administered in Nebraska partly through the Department of Labor. A workforce-development program's eligibility or funding stream often depends on WIOA.",
  },
  {
    key: 'bprs',
    term: 'BPRS (Basic Priority Rating System)',
    definition:
      'A public-health needs-prioritization method: each candidate issue is scored on two 1–10 scales — Magnitude (how large or widespread the problem is) and Community Concern (how much the community cares about it) — then the two scores are multiplied for a 1–100 priority score. Higher BPRS scores mark higher-priority issues to address first, before the PEARL feasibility screen.',
    related: ['pearl'],
  },
  {
    key: 'pearl',
    term: 'PEARL',
    definition:
      "A five-criterion feasibility screen — Propriety, Economics, Acceptability, Resources, Legality — applied to a community's top BPRS-scored priorities to check whether addressing one is actually feasible for the organization before committing to it in a plan. All five criteria must be met (\"Yes\") to proceed without further review.",
    related: ['bprs'],
  },
  {
    key: 'equity-flagged',
    term: 'Equity Flagged',
    definition:
      "A bill the Atlas's classifier marked as higher-confidence for equity relevance. For Nebraska state bills, this means the domain-classification confidence score was 0.8 or higher. The federal bill feed uses a different underlying calculation, so treat \"Equity Flagged\" as a signal to review a bill's domain classification yourself rather than a score that's directly comparable between the state and federal tabs.",
    related: ['equity-keyword'],
  },
  {
    key: 'equity-keyword',
    term: 'Equity Keyword',
    definition:
      "This badge means different things depending on the bill's source. For Nebraska state bills, it means the bill's text literally matched one of a fixed list of 9 equity-related keywords — independent of the classification confidence score used for \"Equity Flagged.\" For federal bills, the relationship is reversed: \"Equity Keyword\" is itself derived from that same confidence score (0.7 or higher) rather than an independent keyword match. A bill can show either badge, both, or neither.",
    related: ['equity-flagged'],
  },
  {
    key: 'hp2030',
    term: 'HP2030 (Healthy People 2030)',
    definition:
      "The U.S. Department of Health and Human Services' decade-long set of national health objectives and numeric targets (2020–2030). The Atlas cross-references some indicators against their matching HP2030 target where one exists, shown as a reference line or benchmark value — it's a national goal, not a Nebraska-specific one.",
  },
  {
    key: 'linguistic-isolation',
    term: 'Linguistic Isolation',
    definition:
      "A Census Bureau term for households where no member age 14 or older speaks English \"very well.\" The Bureau now favors \"limited English-speaking household\" for the same concept, dropping the word \"isolation.\" The Atlas reports this as a county-level rate by race/ethnicity, drawn from ACS data.",
  },
  {
    key: 'brfss',
    term: 'BRFSS',
    definition:
      "The Behavioral Risk Factor Surveillance System — an ongoing phone survey of a sample of adults, run by the CDC with state health departments (including Nebraska DHHS). It is the source for the Atlas's self-reported health measures (chronic conditions, insurance/access barriers, health behaviors, and more). Unlike a census count or an administrative record (like a birth certificate or Medicaid claim), BRFSS estimates come from a sample, so they carry margins of error and can shift year to year from sampling noise alone. Because any single state's sample of a smaller racial/ethnic group is often too small to report on its own, the Atlas sometimes pools several years of BRFSS responses together to get a reliable race-specific estimate — if an indicator's name or vintage mentions \"pooled\" or a multi-year range, that's why.",
  },
  // 2026-12-17: the 3 entries below close a gap interpretability-audit flagged -- several
  // domains had real, cited sources ("ACLU Nebraska / Vera Institute", "Eviction Lab") but no
  // glossary explanation of what those sources' underlying data actually measures. Researched
  // each organization's own published methodology rather than guessing; the third entry is
  // instead an honest disclosure for the one indicator pair where no public methodology exists
  // to cite, so the gap is explained rather than silently left blank.
  {
    key: 'ne-traffic-stop-data',
    term: 'Nebraska Traffic Stop Data (ACLU Nebraska / Vera Institute)',
    definition:
      "Nebraska has required every law enforcement agency to record the race/ethnicity, stop reason, and outcome (warning, citation, search, arrest) of every traffic stop since 2002, compiled annually by the Nebraska Crime Commission and reported to the Governor and Legislature. \"Arrests,\" \"Arrest Share,\" and \"Arrest Rate Given Stop\" use this same stop-level data: Arrest Rate Given Stop is a conditional rate (arrests ÷ stops) for a race group, not a rate against that group's population — it answers \"of this group's stops, what share end in arrest,\" not \"what share of this group gets arrested.\" ACLU Nebraska has published its own analyses of this state data since at least 2014; the Vera Institute of Justice is a national criminal-justice research organization. The Atlas did not independently audit either organization's analysis; it reports the race-disaggregated stop/arrest figures as published.",
  },
  {
    key: 'eviction-lab',
    term: 'Eviction Lab',
    definition:
      "A Princeton University research project (evictionlab.org) that compiles eviction-case filing records from county and state courts nationwide. Its eviction-filing rate divides the number of eviction-court filings in an area by its renter-occupied households — it counts filings, not unique households evicted, so a renter filed against twice in a year is counted twice, and a filing is not the same as an actual eviction (many filings are withdrawn, settled, or not enforced). Where court records are incomplete for a county, Eviction Lab supplements with a statistical model built from other counties' socioeconomic and housing data rather than leaving the county blank — the Atlas's Douglas County and statewide filing-rate indicators both carry Eviction Lab's single published 2018 estimate for each geography.",
  },
  {
    key: 'eviction-risk-tier',
    term: 'Eviction Risk, Elevated/High',
    definition:
      "An internal Nebraska Equity Atlas classification, not a published external model. Unlike the Eviction Lab filing-rate indicators above, these two indicators' only source citation is an internal pipeline identifier, not a named methodology or organization — the Atlas could not confirm what inputs or threshold produced an \"Elevated\" vs. \"High\" classification for a given geography, and is disclosing that gap here rather than describing a methodology it can't verify. Treat these two indicators as a relative internal signal, not a cited, reproducible risk score.",
  },
];

export function getGlossaryEntry(key: string): GlossaryEntry | undefined {
  return GLOSSARY.find((e) => e.key === key);
}
