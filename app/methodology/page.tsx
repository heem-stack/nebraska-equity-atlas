import Link from 'next/link';
import type { Metadata } from 'next';
import Breadcrumb from '@/components/breadcrumb';
import JsonLd, { breadcrumbJsonLd } from '@/components/json-ld';
import {
  SITE_URL,
  indicatorCountApprox,
  domainCount,
  subjectDomains,
  geoUnitCount,
  raceGroupCount,
  dataRowsApprox,
} from '@/lib/seo-site';
import { FAQ, MIN_UNIVERSE, MAX_CV, ZERO_PCT_MAX_MOE_PTS } from '@/lib/seo-faq';
import { RACE_BASIS_CAPTION } from '@/lib/indicator-registry';

const PAGE_URL = `${SITE_URL}/methodology`;

export const metadata: Metadata = {
  title: 'Methodology, Sources & FAQ',
  description: 'How Nebraska Equity Atlas sources its data, compares race and ethnicity groups, suppresses unreliable values, and what the numbers cannot show.',
  openGraph: {
    title: 'Nebraska Equity Atlas Methodology, Sources & FAQ',
    description:
      'Public data sources, disparity calculations (rate ratio, rate difference, attributable risk), data vintages, and limitations behind Nebraska Equity Atlas.',
    type: 'website',
    url: PAGE_URL,
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Equity Atlas Methodology, Sources & FAQ',
    description: 'How Nebraska Equity Atlas sources and calculates its race and ethnicity equity indicators.',
  },
  alternates: { canonical: PAGE_URL },
};

const breadcrumbLd = breadcrumbJsonLd([
  { name: 'Home', url: SITE_URL },
  { name: 'Methodology', url: PAGE_URL },
]);

const webPageLd = {
  '@context': 'https://schema.org',
  '@type': 'WebPage',
  '@id': `${PAGE_URL}#webpage`,
  url: PAGE_URL,
  name: 'Nebraska Equity Atlas Methodology, Sources & FAQ',
  inLanguage: 'en-US',
  isPartOf: { '@id': `${SITE_URL}/#website` },
  publisher: { '@id': `${SITE_URL}/#organization` },
  about: { '@id': `${SITE_URL}/#dataset` },
};

const faqLd = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  '@id': `${PAGE_URL}#faq`,
  mainEntity: FAQ.map((item) => ({
    '@type': 'Question',
    name: item.q,
    acceptedAnswer: { '@type': 'Answer', text: item.a },
  })),
};

export default function MethodologyPage() {
  return (
    <main id="main-content" className="tap-text" tabIndex={-1}>
      <JsonLd data={webPageLd} />
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={faqLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Methodology' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Methodology, Sources &amp; FAQ</h1>
          <p className="page-header__lead">
            How Nebraska Equity Atlas sources its data, compares race and ethnicity groups, decides when a value is too
            unreliable to show, and what the numbers can and cannot tell you.
          </p>
        </div>
      </header>

      {/* the container keeps the site frame so the header, breadcrumb and body share one left edge; the 60rem cap is the reading column inside it */}
      <div className="container" style={{ paddingTop: '2rem', paddingBottom: '4rem' }}>
      <div style={{ maxWidth: '60rem' }}>
        <section id="scope">
          <h2>What the Atlas measures</h2>
          <p>
            Nebraska Equity Atlas (neequityatlas.com) is operated by PPRP Innovations in Omaha, Nebraska. It publishes about{' '}
            {indicatorCountApprox} indicators in {domainCount} domains ({subjectDomains.map((d) => d.label).join(', ')}) for{' '}
            {geoUnitCount.toLocaleString()} geographic units: Nebraska as a whole, all 93 counties, cities and towns, and ZIP
            code tabulation areas (ZCTAs), which approximate ZIP codes but are Census Bureau statistical areas. Where a source
            supports it, each indicator is broken out by race and ethnicity ({raceGroupCount} groups in all). The{' '}
            <Link href="/downloads">Downloads</Link> catalog serves about {dataRowsApprox} data rows.
          </p>
          <p>
            Two terms are used consistently. An <strong>indicator</strong> is one distinct statistic, such as the poverty rate,
            and every count of indicators on this site counts each one once. A <strong>measure</strong> is one row in a results
            table: an indicator can be reported in more than one way, so a table can have more rows than there are indicators.
          </p>
        </section>

        <section id="sources" style={{ marginTop: '2rem' }}>
          <h2>Data sources</h2>
          <ul>
            <li>
              <strong>U.S. Census Bureau American Community Survey (ACS) 5-year estimates:</strong> most demographic, economic,
              housing, and education indicators, using the 2020–2024 release (the latest) for the main figures and earlier releases by year, plus
              annual ZIP-code-level series.
            </li>
            <li>
              <strong>CDC:</strong> Behavioral Risk Factor Surveillance System (BRFSS) and CDC WONDER for health indicators.
            </li>
            <li>
              <strong>Bureau of Labor Statistics:</strong> Current Population Survey employment data and, with ACS, QCEW-based
              workforce indicators.
            </li>
            <li>
              <strong>HUD:</strong> the Comprehensive Housing Affordability Strategy (CHAS) dataset for cost burden and overcrowding,
              and HUD&rsquo;s annual list of Qualified Census Tracts.
            </li>
            <li>
              <strong>FBI Uniform Crime Reporting:</strong> arrest and crime indicators.
            </li>
            <li>
              <strong>Education:</strong> Nebraska Department of Education State Report Cards, the NAEP, and the U.S. Department
              of Education Civil Rights Data Collection.
            </li>
            <li>
              <strong>Nebraska DHHS vital statistics</strong> for state health data, and <strong>CFPB HMDA</strong> mortgage data
              and the <strong>Census Annual Business Survey</strong> for economic data.
            </li>
            <li>
              <strong>Other public datasets</strong> credited on each indicator, including Annie E. Casey Foundation KIDS COUNT, the
              Child Opportunity Index, and ACLU Nebraska / Vera Institute criminal justice data.
            </li>
          </ul>
          <p>
            Every indicator lists its source and data vintage in the <Link href="/downloads">Downloads</Link> catalog.
          </p>
        </section>

        <section id="race-basis" style={{ marginTop: '2rem' }}>
          <h2>Race and ethnicity categories</h2>
          <p>
            Groups include Black or African American, White, Hispanic or Latino, Asian American, American Indian and Alaska
            Native (AIAN), Native Hawaiian and Pacific Islander (NHPI), Other, and Two or more races residents, where the source
            publishes them. What each label means depends on the source, so the Atlas records a race and ethnicity basis for
            every indicator and shows it with the numbers on results pages. The bases in use are:
          </p>
          <ul>
            <li>
              <strong>American Community Survey race tables.</strong> {RACE_BASIS_CAPTION.acs_iteration}
            </li>
            <li>
              <strong>Sources that publish non-Hispanic race groups.</strong> {RACE_BASIS_CAPTION.nonhispanic_all}
            </li>
            <li>
              <strong>Race alone, any origin.</strong> {RACE_BASIS_CAPTION.alone_any_origin}
            </li>
            <li>
              <strong>Mixed.</strong> {RACE_BASIS_CAPTION.mixed}
            </li>
            <li>
              <strong>Being confirmed.</strong> {RACE_BASIS_CAPTION.unverified}
            </li>
          </ul>
          <p>
            Because groups can overlap, group values should not be added together, and a comparison across groups with
            different bases carries a note on the results page.
          </p>
        </section>

        <section id="disparity" style={{ marginTop: '2rem' }}>
          <h2>How disparity is calculated</h2>
          <p>
            On a results page, each group is compared with the overall rate for that place. On the statewide page that is the
            Nebraska state average, shown as the &ldquo;NE State Avg&rdquo; row. Some composite scores, such as the Racial Equity
            Index, are described in the Help Center as using the White (non-Hispanic) population as the reference. A reference
            is a methodological choice, not a judgment about any group.
          </p>
          <ul>
            <li>
              <strong>Rate ratio (RR):</strong> a group&rsquo;s rate divided by the reference rate. An RR of 2.0 means the group
              experiences the outcome at twice the reference rate; 0.5 means half. Whether a higher or lower value is worse
              depends on the indicator, and the Atlas accounts for that direction.
            </li>
            <li>
              <strong>Rate difference (RD):</strong> the group&rsquo;s rate minus the reference rate.
            </li>
            <li>
              <strong>Population attributable risk percentage (PAR%):</strong> the share of the overall outcome associated with the
              gap between groups.
            </li>
            <li>
              <strong>Confidence interval and significance:</strong> a 95% confidence interval for the log of the rate ratio, using
              the source&rsquo;s standard error or a Poisson approximation from the sample size, with a Benjamini-Hochberg
              false discovery rate correction at q = 0.05 across the groups compared.
            </li>
          </ul>
          <p>
            Ratios and differences are computed only between comparable measures, never on counts, indices, or two different
            measures, and percentages are never averaged without weights. These methods follow Rothman and Greenland,{' '}
            <em>Modern Epidemiology</em> (3rd ed., 2008); Benjamini and Hochberg, <em>Journal of the Royal Statistical Society B</em>{' '}
            57(1):289&ndash;300 (1995); and the CDC/NCHS Data Presentation Standards for Proportions (Schiller et al., 2012).
          </p>
        </section>

        <section id="suppression" style={{ marginTop: '2rem' }}>
          <h2>Suppression and reliability</h2>
          <p>
            The Atlas suppresses a value instead of showing one that is likely to mislead. A value is suppressed when:
          </p>
          <ul>
            <li>a rate or share rests on a universe of fewer than {MIN_UNIVERSE} people or units;</li>
            <li>its coefficient of variation is above {MAX_CV.toFixed(2)} where a margin of error is published;</li>
            <li>
              an estimate of exactly zero percent has a margin of error wider than {ZERO_PCT_MAX_MOE_PTS} percentage points,
              which means the zero rests on a universe below {MIN_UNIVERSE};
            </li>
            <li>
              a race-specific rate in a small place, ZIP code area, tract, school, or district is exactly 0 or 100 with no
              denominator to check it, which is treated as a small-cell artifact;
            </li>
            <li>a median is reported only as the source&rsquo;s top or bottom code, which is a limit and not an estimate;</li>
            <li>a value is impossible for its kind, such as a negative count or rate.</li>
          </ul>
          <p>
            Suppressed values are never displayed, charted, ranked, or used in a ratio. A missing value is never treated as
            zero. Margins of error for ACS estimates are available in the source tables at data.census.gov.
          </p>
        </section>

        <section id="vintages" style={{ marginTop: '2rem' }}>
          <h2>Data vintages</h2>
          <p>
            Each indicator carries its own vintage, the reference year or survey period of the source, shown with the number
            and listed in the <Link href="/downloads">Downloads</Link> catalog. Sources release on their own schedules, so
            vintages differ across indicators and places. ACS 5-year estimates are typically published 12 to 18 months after
            the survey period ends. The dataset is updated annually, usually in the fall when new ACS releases are available.
          </p>
        </section>

        <section id="composite-scores" style={{ marginTop: '2rem' }}>
          <h2>Composite scores</h2>
          <p>
            The Racial Equity Index (REI-NE) and Equity Gap Score summarize gaps across the indicators in a domain. In the REI, each group is compared with White (the reference group) on each indicator in the same year, using the indicator&apos;s direction, and scored 100 times the smaller of the ratio and 1; 100 means parity with or better than White and 50 means twice as bad. Indicator scores are averaged into domain scores and domain scores into the REI, with equal weights. A county or place is rated only when its race-specific values come with published population counts of at least 100 people and at least two domains each have at least two such indicators; where they do not, the place is marked Not rated, no composite is shown, and the page lists the individual Black-White gaps that can be verified. The range shown with a score reflects which indicators are available, not sampling error. The scores are summary signals, not precise indices, and they are calculations of PPRP Innovations
            rather than official measures.
          </p>
        </section>

        <section id="limitations" style={{ marginTop: '2rem' }}>
          <h2>Limitations</h2>
          <ul>
            <li>
              <strong>Sampling error:</strong> most indicators come from surveys. Estimates for small populations carry larger
              margins of error.
            </li>
            <li>
              <strong>Differential privacy:</strong> the Census Bureau&rsquo;s 2020 disclosure avoidance adds statistical noise to small
              counts, which can affect small-geography and small-group estimates.
            </li>
            <li>
              <strong>Coverage:</strong> not every indicator exists for every place or group; smaller geographies have fewer
              indicators than the state as a whole.
            </li>
            <li>
              <strong>Not official statistics:</strong> the Atlas is an independent analysis and is not professional, legal, medical,
              or financial advice.
            </li>
          </ul>
        </section>

        <section id="faq" style={{ marginTop: '2rem' }}>
          <h2>Frequently asked questions</h2>
          {FAQ.map((item) => (
            <div key={item.q} style={{ marginTop: '1.25rem' }}>
              <h3>{item.q}</h3>
              <p>{item.a}</p>
            </div>
          ))}
        </section>

        <section style={{ marginTop: '2.5rem' }}>
          <h2>Use, attribution, and contact</h2>
          <p>
            Read the <Link href="/help#policies">terms of use and attribution requirements</Link> in the Help Center.
            Questions about methodology or data:{' '}
            <a href="mailto:info@pprpinnovations.com">info@pprpinnovations.com</a>.
          </p>
          <p style={{ marginTop: '0.75rem' }}>
            Explore the data: <Link href="/search">Search</Link>, <Link href="/analyze">Analyze</Link>,{' '}
            <Link href="/downloads">Downloads</Link>, <Link href="/legislation">Legislation tracker</Link>.
          </p>
        </section>
      </div>
      </div>
    </main>
  );
}
