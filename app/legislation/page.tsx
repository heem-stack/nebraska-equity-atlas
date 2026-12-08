import Breadcrumb from '@/components/breadcrumb';
import LegislationClient, { type Bill } from '@/components/legislation-client';
import rawBills from '@/public/data/legislation_bills.json';

export const metadata = {
  title: 'Legislation · Nebraska Equity Atlas',
  description:
    'Track state and federal legislation affecting racial and ethnic equity in Nebraska across economics, education, health, housing, and social justice.',
};

type RawBill = {
  bill_id: string;
  bill_number: string;
  bill_type: string;
  body: string;
  title: string;
  description: string;
  status: string;
  status_date: string;
  last_action_date: string;
  last_action: string;
  equity_keyword: string;
  keywords: string;
  url: string;
};

function mapStatus(code: string): string {
  switch (code) {
    case '1': return 'Introduced';
    case '2': return 'In Committee';
    case '3': return 'Advanced';
    case '4': return 'Signed';
    case '5': return 'Failed';
    case '6': return 'Failed';
    case '7': return 'Advanced';
    case '8': return 'Signed';
    default:  return 'Introduced';
  }
}

function mapDomains(keywords: string): string[] {
  const kw = (keywords ?? '').toLowerCase();
  const domains: string[] = [];
  if (/educat|school|teacher|student|curriculum/.test(kw)) domains.push('education');
  if (/health|medic|hospital|mental|substance|maternal/.test(kw)) domains.push('health');
  if (/hous|rent|homeown|mortgage|shelter/.test(kw)) domains.push('housing');
  if (/crimin|prison|justice|police|incarcerat|juvenile|court/.test(kw)) domains.push('social_justice');
  if (/econom|income|wage|employ|job|business|tax|labor|workforce/.test(kw)) domains.push('economics');
  return domains.length > 0 ? domains : ['social_justice'];
}

function mapChamber(body: string): string {
  if (body === 'L') return 'Nebraska Unicameral';
  if (body === 'S') return 'U.S. Senate';
  if (body === 'H') return 'U.S. House';
  return 'Nebraska Unicameral';
}

const bills: Bill[] = (rawBills as RawBill[])
  .filter((b) => b.equity_keyword === 'True' || b.equity_keyword === 'true')
  .map((b) => ({
    id: b.bill_id,
    number: b.bill_number,
    title: b.title,
    session: '109th NE Legislature',
    status: mapStatus(b.status),
    domains: mapDomains(b.keywords),
    summary: b.description || b.title,
    introduced: b.status_date,
    sponsor: '',
    chamber: mapChamber(b.body),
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
