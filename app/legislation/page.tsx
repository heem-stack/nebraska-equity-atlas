import Breadcrumb from '@/components/breadcrumb';
import LegislationClient, { type Bill } from '@/components/legislation-client';
import rawBills from '@/public/data/legislation_bills.json';

export const metadata = {
  title: 'Legislation · Nebraska Equity Atlas',
  description:
    'Track state and federal legislation affecting racial and ethnic equity in Nebraska across economics, education, health, housing, and social justice.',
};

type RawBill = {
  id: string;
  number: string;
  bill_type: string;
  chamber: string;
  session: string;
  title: string;
  summary: string;
  status: string;
  status_code: string;
  status_date: string;
  introduced: string;
  sponsor: string;
  equity_flag: boolean;
  keywords_raw: string;
  domains: string[];
  last_action: string;
  last_action_date: string;
  url: string;
};

const VALID_DOMAINS = new Set(['economics', 'education', 'health', 'housing', 'social_justice', 'population', 'civic']);

function inferDomains(keywordsRaw: string, existing: string[]): string[] {
  const validExisting = (existing || []).filter(d => VALID_DOMAINS.has(d));
  if (validExisting.length > 0) return validExisting;
  const kw = (keywordsRaw ?? '').toLowerCase();
  const domains: string[] = [];
  if (/educat|school|teacher|student|curriculum/.test(kw)) domains.push('education');
  if (/health|medic|hospital|mental|substance|maternal/.test(kw)) domains.push('health');
  if (/hous|rent|homeown|mortgage|shelter/.test(kw)) domains.push('housing');
  if (/crimin|prison|justice|police|incarcerat|juvenile|court/.test(kw)) domains.push('social_justice');
  if (/econom|income|wage|employ|job|business|tax|labor|workforce/.test(kw)) domains.push('economics');
  return domains.length > 0 ? domains : ['social_justice'];
}

const bills: Bill[] = (rawBills as unknown as RawBill[])
  .map((b) => ({
    id: b.id,
    number: b.number,
    title: b.title,
    session: b.session || 'Nebraska Legislature',
    status: b.status,
    domains: inferDomains(b.keywords_raw, b.domains),
    summary: b.summary || b.title,
    introduced: b.introduced || b.status_date,
    sponsor: b.sponsor || '',
    chamber: b.chamber === 'Legislature' ? 'Nebraska Unicameral' : b.chamber,
    lastAction: b.last_action,
  }));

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
      <LegislationClient bills={bills} />
    </main>
  );
}
