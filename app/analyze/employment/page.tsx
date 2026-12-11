import type { IndicatorRow } from '@/lib/types';
import canonicalAllrace from '@/public/data/canonical_extended_allrace.json';
import analyzeToolsRaw from '@/public/data/analyze_tools_data.json';
import zctagapsRaw from '@/public/data/equity_gap_by_zcta.json';
import Breadcrumb from '@/components/breadcrumb';
import AnalyzeClient from '@/components/analyze-client';

export const runtime = 'edge';

import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Nebraska Economic & Employment Disparities by Race',
  description:
    'Explore racial economic disparities in Nebraska: median household income, unemployment rates, poverty, business formation, and credit access gaps between Black, White, Hispanic, and other racial groups.',
  keywords: [
    'Nebraska economic disparities by race',
    'Nebraska income disparity Black White',
    'Nebraska unemployment rate by race',
    'Black Nebraska economic data',
    'Nebraska poverty rate by race',
    'Nebraska employment equity',
    'Nebraska business formation by race',
  ],
  openGraph: {
    title: 'Nebraska Economic & Employment Disparities by Race',
    description:
      'Explore racial economic disparities in Nebraska: income, unemployment, poverty, business formation, and credit access by race.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze/employment',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Economic & Employment Disparities by Race',
    description: 'Explore racial economic disparities in Nebraska: income, unemployment, and poverty by race group.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/analyze/employment',
  },
};

type AllraceItem = { indicator_id: string; race_code: string; value: number };
type CanonicalItem = { indicator_id: string; domain?: string; label?: string; black?: number | null; white?: number | null; rate_ratio?: number | null };
type ToolDataMap = Record<string, { allrace: AllraceItem[]; canonical?: CanonicalItem[] }>;

const ALL_ROWS = canonicalAllrace as unknown as IndicatorRow[];
const TOOL_DATA = analyzeToolsRaw as unknown as ToolDataMap;
const ZCTA_GAPS = zctagapsRaw as Record<string, number>;

export default function AnalyzeEmploymentPage() {
  return (
    <main>
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze', href: '/analyze' }, { label: 'Economics' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Employment & Economic Analysis</h1>
          <p className="page-header__lead">
            Explore racial equity gaps in income, unemployment, business formation, and credit access across Nebraska.
          </p>
        </div>
      </header>
      <AnalyzeClient data={ALL_ROWS} toolData={TOOL_DATA} zctaGaps={ZCTA_GAPS} defaultDomain="economics" />
    </main>
  );
}
