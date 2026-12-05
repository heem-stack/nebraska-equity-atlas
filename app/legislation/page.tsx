export const runtime = 'edge';

import Breadcrumb from '@/components/breadcrumb';
import LegislationClient from '@/components/legislation-client';

export const metadata = {
  title: 'Legislation · Nebraska Equity Atlas',
  description:
    'Track state and federal legislation affecting racial and ethnic equity in Nebraska across economics, education, health, housing, and social justice.',
};

export default function LegislationPage() {
  return (
    <main>
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Legislation' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Legislation</h1>
          <p className="page-header__lead">
            Track state and federal bills that affect racial and ethnic equity in Nebraska.
            Filter by domain, chamber, or status to find legislation relevant to your work.
          </p>
        </div>
      </header>
      <LegislationClient />
    </main>
  );
}
