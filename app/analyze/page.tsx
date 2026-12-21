import homeStats from '@/public/data/home_stats.json';
import Breadcrumb from '@/components/breadcrumb';
import AnalyzeDataLoader from '@/components/analyze-data-loader';
import JsonLd, { breadcrumbJsonLd, datasetJsonLd } from '@/components/json-ld';
import Link from 'next/link';


import type { Metadata } from 'next';

// live total from public/data/home_stats.json (the registry's indicator count), never a hardcoded claim
const INDICATOR_TOTAL = homeStats.totalIndicators.toLocaleString('en-US');

export const metadata: Metadata = {
  title: 'Analyze Race & Equity Gaps Across Nebraska',
  description:
    `Compare racial equity outcomes across Nebraska. Analyze health, economic, education, housing, and social justice gaps by race group using ${INDICATOR_TOTAL} equity indicators from ACS, BLS, CDC, HUD, and FBI UCR.`,
  keywords: [
    'analyze Nebraska racial equity',
    'Nebraska equity gap analysis',
    'race comparison Nebraska',
    'racial disparity analysis Nebraska',
    'Nebraska equity indicators by race',
    'Nebraska race outcome comparison',
    'Nebraska racial disparity analysis',
    'Nebraska equity data by county',
    'Nebraska equity data by city',
    'Nebraska equity data by ZIP code',
    'Nebraska equity analysis Douglas County',
    'Nebraska equity analysis Lancaster County',
    'Nebraska race data Omaha',
    'Nebraska race data Lincoln',
    'Nebraska equity data Grand Island',
    'Nebraska equity data Kearney',
    'Nebraska racial equity by geography',
    'Nebraska equity indicators state county city ZIP',
  ],
  openGraph: {
    title: 'Analyze Nebraska Race & Equity Gaps',
    description:
      'Compare racial equity outcomes across Nebraska across health, economics, education, housing, and social justice.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Analyze Nebraska Race & Equity Gaps',
    description: 'Compare racial equity outcomes across Nebraska by domain and race group.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/analyze',
  },
};

const ANALYZE_DOMAINS: { slug: string; label: string; desc: string }[] = [
  { slug: 'health',            label: 'Health',                desc: 'Health outcomes, insurance, and mortality disparities' },
  { slug: 'education',         label: 'Education',             desc: 'Academic attainment, graduation, and achievement gaps' },
  { slug: 'employment',        label: 'Employment',            desc: 'Employment, wages, and labor market disparities' },
  { slug: 'housing',           label: 'Housing',               desc: 'Homeownership, mortgage denial, and housing instability' },
  { slug: 'justice',           label: 'Justice',               desc: 'Incarceration, juvenile justice, and policing disparities' },
  { slug: 'economics',         label: 'Economics',             desc: 'Income inequality, poverty, and economic mobility' },
  { slug: 'social-services',   label: 'Social Services',       desc: 'Public assistance, SNAP enrollment, and food security' },
  { slug: 'civic',             label: 'Civic Engagement',      desc: 'Voter registration, turnout, and political representation' },
  { slug: 'demographics',      label: 'Demographics',          desc: 'Population composition and community characteristics' },
  { slug: 'infrastructure',    label: 'Infrastructure',        desc: 'Broadband access, internet connectivity, and transportation' },
  { slug: 'environmental-health',  label: 'Environmental Health',   desc: 'Environmental hazards, food access, and community health burdens by race' },
  { slug: 'health-insurance',      label: 'Health Insurance',       desc: 'Uninsured rates and healthcare access disparities by race' },
  { slug: 'workforce-development', label: 'Workforce Development',  desc: 'Job training outcomes, wages, and employment programs by race' },
  { slug: 'child-family-welfare',  label: 'Child & Family Welfare', desc: 'Child wellbeing, family support, poverty, and welfare access by race' },
  { slug: 'forecasting',           label: 'Forecasting',            desc: 'Predictive equity analysis and trend modeling' },
  { slug: 'civic-expansion',       label: 'Civic Expansion',        desc: 'Community organizing and civic capacity building' },
  { slug: 'geographic-spatial',    label: 'Geographic & Spatial',   desc: 'Spatial analysis and mapping of equity indicators' },
  { slug: 'policy-legislation',    label: 'Policy & Legislation',   desc: 'Policy impact analysis and legislative tracking' },
];

const analyzeDatasetLd = datasetJsonLd({
  name: 'Nebraska Racial Equity Analysis Data',
  description:
    `Race-disaggregated equity indicators for Nebraska: compare health, economic, education, housing, and social justice outcomes across racial and ethnic groups using ${INDICATOR_TOTAL} equity indicators.`,
  url: 'https://neequityatlas.com/analyze',
  keywords: [
    'Nebraska racial equity analysis',
    'Nebraska equity gap data',
    'racial disparity analysis Nebraska',
    'Black White disparity Nebraska',
    'Nebraska race outcome comparison',
    'Nebraska equity indicators by race',
  ],
});

const analyzeBreadcrumbLd = breadcrumbJsonLd([
  { name: 'Home', url: 'https://neequityatlas.com' },
  { name: 'Analyze Nebraska Equity Data', url: 'https://neequityatlas.com/analyze' },
]);

export default function AnalyzePage() {
  return (
    <main id="main-content" tabIndex={-1}>
      <JsonLd data={analyzeDatasetLd} />
      <JsonLd data={analyzeBreadcrumbLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Analyze Nebraska Racial Equity Data</h1>
          <p className="page-header__lead">
            Compare race and ethnicity outcomes across domains. Select an indicator to view a
            side-by-side comparison for all racial and ethnic groups in Nebraska.
          </p>
        </div>
      </header>
      <section style={{ padding: '2rem 0', borderBottom: '1px solid var(--g-border)' }}>
        <div className="container">
          <h2 style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--g-primary-darker)', marginBottom: '0.5rem' }}>
            Browse by Domain
          </h2>
          <p style={{ color: 'var(--g-ink-light)', marginBottom: '1.5rem', fontSize: '0.95rem' }}>
            Select a domain to explore racial equity indicators and analysis tools.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '1rem' }}>
            {ANALYZE_DOMAINS.map((d) => (
              <Link key={d.slug} href={`/analyze/${d.slug}`} style={{ textDecoration: 'none' }}>
                <div
                  style={{
                    background: 'var(--g-surface-2)',
                    border: '1px solid var(--g-border)',
                    borderRadius: '6px',
                    padding: '1rem 1.25rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.4rem',
                    cursor: 'pointer',
                    textDecoration: 'none',
                    color: 'inherit',
                  }}
                >
                  <span style={{ fontWeight: 700, fontSize: '1rem', color: 'var(--g-primary-darker)' }}>
                    {d.label}
                  </span>
                  <p style={{ fontSize: '0.85rem', color: 'var(--g-ink-light)', margin: 0, lineHeight: 1.4 }}>
                    {d.desc}
                  </p>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>
      <AnalyzeDataLoader includeCities />
    </main>
  );
}

