import type { IndicatorRow } from '@/lib/types';
import canonicalAllrace from '@/public/data/canonical_extended_allrace.json';
import analyzeToolsRaw from '@/public/data/analyze_tools_data.json';
import zctagapsRaw from '@/public/data/equity_gap_by_zcta.json';
import Breadcrumb from '@/components/breadcrumb';
import AnalyzeClient from '@/components/analyze-client';

export const runtime = 'edge';

export const metadata = {
  title: 'Analyze · Nebraska Equity Atlas',
  description:
    'Explore race and ethnicity equity gaps across economics, education, health, housing, and more for Nebraska.',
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

