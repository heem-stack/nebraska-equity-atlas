import type { IndicatorRow } from '@/lib/types';
import canonicalAllrace from '@/public/data/canonical_extended_allrace.json';
import analyzeToolsRaw from '@/public/data/analyze_tools_data.json';
import zctagapsRaw from '@/public/data/equity_gap_by_zcta.json';
import countyAllraceRaw from '@/public/data/geo_indicators_acs_allrace_county.json';
import countyEducationRaw from '@/public/data/geo_indicators_education_allrace_county.json';
import countyHealthRaw from '@/public/data/geo_indicators_health_allrace_county.json';
import geoCityRaw from '@/public/data/geo_city_data.json';
import Breadcrumb from '@/components/breadcrumb';
import AnalyzeClient from '@/components/analyze-client';
import JsonLd, { breadcrumbJsonLd, datasetJsonLd } from '@/components/json-ld';
import Link from 'next/link';


import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Analyze Race & Equity Gaps Across Nebraska',
  description:
    'Compare racial equity outcomes across Nebraska. Analyze health, economic, education, housing, and social justice gaps by race group using 100+ equity indicators from ACS, BLS, CDC, HUD, and FBI UCR.',
  keywords: [
    'analyze Nebraska racial equity',
    'Nebraska equity gap analysis',
    'race comparison Nebraska',
    'racial disparity analysis Nebraska',
    'Nebraska equity indicators by race',
    'Nebraska race outcome comparison',
    'Black White disparity Nebraska',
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

type AllraceItem = { indicator_id: string; race_code: string; value: number };
type CanonicalItem = { indicator_id: string; domain?: string; label?: string; black?: number | null; white?: number | null; rate_ratio?: number | null };
type ToolDataMap = Record<string, { allrace: AllraceItem[]; canonical?: CanonicalItem[] }>;
type CityRaw = { geo_id: string; geography_name: string; indicator_id: string; domain: string; year: number; raceth: string; value: number; source: string; suppressed?: boolean };

type DomainStatus = 'active' | 'partial' | 'coming_soon';

const ANALYZE_DOMAINS: { slug: string; label: string; desc: string; status: DomainStatus }[] = [
  { slug: 'health',            label: 'Health',                desc: 'Health outcomes, insurance, and mortality disparities',       status: 'active' },
  { slug: 'education',         label: 'Education',             desc: 'Academic attainment, graduation, and achievement gaps',       status: 'active' },
  { slug: 'employment',        label: 'Workforce',             desc: 'Employment, wages, and labor market disparities',             status: 'active' },
  { slug: 'housing',           label: 'Housing',               desc: 'Homeownership, mortgage denial, and housing instability',     status: 'active' },
  { slug: 'justice',           label: 'Criminal Justice',      desc: 'Incarceration, juvenile justice, and policing disparities',   status: 'active' },
  { slug: 'economics',         label: 'Economics',             desc: 'Income inequality, poverty, and economic mobility',           status: 'active' },
  { slug: 'social-services',   label: 'Social Services',       desc: 'Public assistance, SNAP enrollment, and food security',      status: 'active' },
  { slug: 'civic',             label: 'Civic Engagement',      desc: 'Voter registration, turnout, and political representation',   status: 'active' },
  { slug: 'demographics',      label: 'Demographics',          desc: 'Population composition and community characteristics',        status: 'partial' },
  { slug: 'infrastructure',    label: 'Infrastructure',        desc: 'Broadband access, internet connectivity, and transportation', status: 'active' },
  { slug: 'environmental-health',  label: 'Environmental Health',   desc: 'Environmental hazards, food access, and community health burdens by race', status: 'partial' },
  { slug: 'health-insurance',      label: 'Health Insurance',       desc: 'Uninsured rates and healthcare access disparities by race',               status: 'partial' },
  { slug: 'workforce-development', label: 'Workforce Development',  desc: 'Job training outcomes, wages, and employment programs by race',           status: 'partial' },
  { slug: 'child-family-welfare',  label: 'Child & Family Welfare', desc: 'Child wellbeing, family support, poverty, and welfare access by race',    status: 'partial' },
  { slug: 'forecasting',           label: 'Forecasting',            desc: 'Predictive equity analysis and trend modeling',                            status: 'coming_soon' },
  { slug: 'civic-expansion',       label: 'Civic Expansion',        desc: 'Community organizing and civic capacity building',                         status: 'coming_soon' },
  { slug: 'geographic-spatial',    label: 'Geographic & Spatial',   desc: 'Spatial analysis and mapping of equity indicators',                        status: 'coming_soon' },
  { slug: 'policy-legislation',    label: 'Policy & Legislation',   desc: 'Policy impact analysis and legislative tracking',                          status: 'coming_soon' },
];

const RACETH_MAP: Record<string, string> = { '00': 'ne_state_avg', '01': 'white', '02': 'black', '03': 'hispanic', '04': 'asian', '05': 'aian', '06': 'nhpi', '07': 'multiracial' };

const ALL_ROWS = canonicalAllrace as unknown as IndicatorRow[];
const TOOL_DATA = analyzeToolsRaw as unknown as ToolDataMap;
const ZCTA_GAPS = zctagapsRaw as Record<string, number>;
const CITY_DATA: IndicatorRow[] = (geoCityRaw as unknown as CityRaw[])
  .filter(r => !r.suppressed)
  .map(r => ({
    indicator_id: r.indicator_id,
    domain: r.domain,
    geography_id: r.geo_id,
    race_group: RACETH_MAP[r.raceth] ?? r.raceth,
    value: r.value,
    year: r.year,
    geography_level: 'city',
  } as IndicatorRow));
const COUNTY_DATA = [
  ...(countyAllraceRaw as unknown as IndicatorRow[]),
  ...(countyEducationRaw as unknown as IndicatorRow[]),
  ...(countyHealthRaw as unknown as IndicatorRow[]),
  ...CITY_DATA,
].filter((r) => r.geography_id !== 'NE');

const analyzeDatasetLd = datasetJsonLd({
  name: 'Nebraska Racial Equity Analysis Data',
  description:
    'Race-disaggregated equity indicators for Nebraska: compare health, economic, education, housing, and social justice outcomes across racial and ethnic groups using 100+ equity indicators.',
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
    <main>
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
            {ANALYZE_DOMAINS.map((d) => {
              const isComingSoon = d.status === 'coming_soon';
              const card = (
                <div
                  key={d.slug}
                  style={{
                    background: 'var(--g-surface-2)',
                    border: '1px solid var(--g-border)',
                    borderRadius: '6px',
                    padding: '1rem 1.25rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.4rem',
                    opacity: isComingSoon ? 0.7 : 1,
                    cursor: isComingSoon ? 'default' : 'pointer',
                    textDecoration: 'none',
                    color: 'inherit',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontWeight: 700, fontSize: '1rem', color: 'var(--g-primary-darker)' }}>
                      {d.label}
                    </span>
                    {isComingSoon && (
                      <span
                        style={{
                          fontSize: '0.65rem',
                          fontWeight: 700,
                          textTransform: 'uppercase',
                          letterSpacing: '0.05em',
                          background: 'var(--g-primary-darker)',
                          color: '#fff',
                          borderRadius: '3px',
                          padding: '2px 6px',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        Coming Soon
                      </span>
                    )}
                  </div>
                  <p style={{ fontSize: '0.85rem', color: 'var(--g-ink-light)', margin: 0, lineHeight: 1.4 }}>
                    {d.desc}
                  </p>
                </div>
              );
              return isComingSoon ? (
                <div key={d.slug}>{card}</div>
              ) : (
                <Link key={d.slug} href={`/analyze/${d.slug}`} style={{ textDecoration: 'none' }}>
                  {card}
                </Link>
              );
            })}
          </div>
        </div>
      </section>
      <AnalyzeClient data={ALL_ROWS} countyData={COUNTY_DATA} toolData={TOOL_DATA} zctaGaps={ZCTA_GAPS} />
    </main>
  );
}

