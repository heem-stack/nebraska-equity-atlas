import type { IndicatorRow } from '@/lib/types';
import canonicalAllrace from '@/public/data/canonical_extended_allrace.json';
import analyzeToolsRaw from '@/public/data/analyze_tools_data.json';
import zctagapsRaw from '@/public/data/equity_gap_by_zcta.json';
import Breadcrumb from '@/components/breadcrumb';
import AnalyzeClient from '@/components/analyze-client';

export const runtime = 'edge';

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

const ALL_ROWS = canonicalAllrace as unknown as IndicatorRow[];
const TOOL_DATA = analyzeToolsRaw as unknown as ToolDataMap;
const ZCTA_GAPS = zctagapsRaw as Record<string, number>;

export default function AnalyzePage() {
  return (
    <main>
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Analyze</h1>
          <p className="page-header__lead">
            Compare race and ethnicity outcomes across domains. Select an indicator to view a
            side-by-side comparison for all racial and ethnic groups in Nebraska.
          </p>
        </div>
      </header>
      <AnalyzeClient data={ALL_ROWS} toolData={TOOL_DATA} zctaGaps={ZCTA_GAPS} />
    </main>
  );
}

