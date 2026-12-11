import type { IndicatorRow } from '@/lib/types';
import canonicalAllrace from '@/public/data/canonical_extended_allrace.json';
import analyzeToolsRaw from '@/public/data/analyze_tools_data.json';
import zctagapsRaw from '@/public/data/equity_gap_by_zcta.json';
import Breadcrumb from '@/components/breadcrumb';
import AnalyzeClient from '@/components/analyze-client';

export const runtime = 'edge';

import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Nebraska Health Disparities by Race — Public Health Equity Analysis',
  description:
    'Explore racial health disparities in Nebraska: mortality rates, uninsured rates, mental health outcomes, and environmental burden by race. Data from CDC, state health sources, and ACS.',
  keywords: [
    'Nebraska health disparities by race',
    'Black Nebraska health data',
    'Nebraska public health equity',
    'racial health disparities Nebraska',
    'Nebraska mortality race comparison',
    'Nebraska uninsured rate by race',
    'health equity Nebraska',
    'Nebraska mental health disparities',
  ],
  openGraph: {
    title: 'Nebraska Health Disparities by Race',
    description:
      'Explore racial health disparities in Nebraska: mortality, uninsurance, mental health, and environmental burden by race group.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze/health',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Health Disparities by Race',
    description: 'Explore racial health disparities in Nebraska: mortality, uninsurance, mental health, and more.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/analyze/health',
  },
};

type AllraceItem = { indicator_id: string; race_code: string; value: number };
type CanonicalItem = { indicator_id: string; domain?: string; label?: string; black?: number | null; white?: number | null; rate_ratio?: number | null };
type ToolDataMap = Record<string, { allrace: AllraceItem[]; canonical?: CanonicalItem[] }>;

const ALL_ROWS = canonicalAllrace as unknown as IndicatorRow[];
const TOOL_DATA = analyzeToolsRaw as unknown as ToolDataMap;
const ZCTA_GAPS = zctagapsRaw as Record<string, number>;

export default function AnalyzeHealthPage() {
  return (
    <main>
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze', href: '/analyze' }, { label: 'Public Health' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Public Health Analysis</h1>
          <p className="page-header__lead">
            Explore racial equity gaps in health outcomes across Nebraska — mortality, uninsurance, mental health, and environmental burden.
          </p>
        </div>
      </header>
      <AnalyzeClient data={ALL_ROWS} toolData={TOOL_DATA} zctaGaps={ZCTA_GAPS} defaultDomain="health" />
    </main>
  );
}
