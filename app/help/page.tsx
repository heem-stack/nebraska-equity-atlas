import { getHomeStats } from '@/lib/data';
import Breadcrumb from '@/components/breadcrumb';
import HelpClient from '@/components/help-client';

export const metadata = {
  title: 'Help · Nebraska Equity Atlas',
  description:
    'Help center for Nebraska Equity Atlas. Learn how to search, filter, download data, analyze equity gaps, and use the Grant Builder.',
};

const stats = getHomeStats();

export default function HelpPage() {
  return (
    <main>
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Help' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Help Center</h1>
          <p className="page-header__lead">
            Learn how to use Nebraska Equity Atlas tools, understand the data, and get answers
            to common questions about methodology and sources.
          </p>
        </div>
      </header>
      <HelpClient stats={stats} />
    </main>
  );
}
