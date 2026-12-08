import type { IndicatorRow } from '@/lib/types';
import { getGeoCrosswalk } from '@/lib/data';
import canonicalAllrace from '@/public/data/canonical_extended_allrace.json';
import Breadcrumb from '@/components/breadcrumb';
import GrantBuilderClient from '@/components/grant-builder-client';

export const metadata = {
  title: 'Grant Builder · Nebraska Equity Atlas',
  description:
    'Build data-driven grant needs statements using Nebraska equity indicators. Auto-populate supporting data for CDBG, HRSA, Title I, and other federal grant programs.',
};

const ALL_ROWS = canonicalAllrace as unknown as IndicatorRow[];
const GEO_DATA = getGeoCrosswalk();

export default function GrantBuilderPage() {
  return (
    <main>
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Grant Builder' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Grant Builder</h1>
          <p className="page-header__lead">
            Generate data-driven needs statements for federal and state grant applications.
            Select a grant program and target population — the tool auto-populates supporting
            equity indicators from Nebraska data.
          </p>
        </div>
      </header>
      <GrantBuilderClient data={ALL_ROWS} geoData={GEO_DATA} />
    </main>
  );
}

