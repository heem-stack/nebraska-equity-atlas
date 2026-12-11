import type { IndicatorRow } from '@/lib/types';
import canonicalAllrace from '@/public/data/canonical_extended_allrace.json';
import analyzeToolsRaw from '@/public/data/analyze_tools_data.json';
import zctagapsRaw from '@/public/data/equity_gap_by_zcta.json';
import Breadcrumb from '@/components/breadcrumb';
import AnalyzeClient from '@/components/analyze-client';

export const runtime = 'edge';

import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Nebraska Education Equity by Race — Graduation & Achievement Analysis',
  description:
    'Analyze education equity gaps in Nebraska by race: graduation rates, educational attainment, achievement disparities. Build data-driven grant needs statements for education programs.',
  keywords: [
    'Nebraska education equity by race',
    'Nebraska graduation rate by race',
    'Black Nebraska education data',
    'Nebraska educational attainment disparities',
    'education equity Nebraska',
    'Nebraska achievement gap by race',
    'Nebraska education grant writing data',
  ],
  openGraph: {
    title: 'Nebraska Education Equity by Race',
    description:
      'Analyze education equity gaps in Nebraska by race: graduation rates, attainment, achievement disparities, and grant writing resources.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze/education',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Education Equity by Race',
    description: 'Analyze education equity gaps in Nebraska: graduation rates, attainment, and achievement disparities by race.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/analyze/education',
  },
};

type AllraceItem = { indicator_id: string; race_code: string; value: number };
type CanonicalItem = { indicator_id: string; domain?: string; label?: string; black?: number | null; white?: number | null; rate_ratio?: number | null };
type ToolDataMap = Record<string, { allrace: AllraceItem[]; canonical?: CanonicalItem[] }>;

const ALL_ROWS = canonicalAllrace as unknown as IndicatorRow[];
const TOOL_DATA = analyzeToolsRaw as unknown as ToolDataMap;
const ZCTA_GAPS = zctagapsRaw as Record<string, number>;

export default function AnalyzeEducationPage() {
  return (
    <main>
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze', href: '/analyze' }, { label: 'Grant Writing' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Education & Grant Writing Analysis</h1>
          <p className="page-header__lead">
            Generate data-driven needs statements, target population profiles, and outcome benchmarks for education and community programs in Nebraska.
          </p>
        </div>
      </header>
      <AnalyzeClient data={ALL_ROWS} toolData={TOOL_DATA} zctaGaps={ZCTA_GAPS} defaultDomain="grants" />
    </main>
  );
}
