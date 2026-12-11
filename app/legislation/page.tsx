import Breadcrumb from '@/components/breadcrumb';
import LegislationClient, { type Bill } from '@/components/legislation-client';
import rawBills from '@/public/data/legislation_bills_v2.json';

import type { Metadata } from 'next';

export const runtime = 'edge';

export const metadata: Metadata = {
  title: 'Nebraska Racial Equity Legislation Tracker — State & Federal Bills',
  description:
    'Track Nebraska state and federal legislation affecting racial and ethnic equity. Filter bills by domain (health, education, economics, housing, social justice), chamber, and status.',
  keywords: [
    'Nebraska racial equity legislation',
    'Nebraska equity bills tracker',
    'Nebraska racial justice laws',
    'Nebraska health equity legislation',
    'Nebraska education equity bills',
    'Nebraska housing equity laws',
    'Nebraska Unicameral equity bills',
  ],
  openGraph: {
    title: 'Nebraska Racial Equity Legislation Tracker',
    description:
      'Track Nebraska state and federal legislation affecting racial equity across health, education, economics, housing, and social justice.',
    type: 'website',
    url: 'https://neequityatlas.com/legislation',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Racial Equity Legislation Tracker',
    description: 'Track Nebraska bills affecting racial equity across health, education, economics, housing, and social justice.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/legislation',
  },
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
  last_action: string;
  last_action_date: string;
  equity_keyword: string;
  keywords: string;
  url: string;
  equity_domain: string;
  equity_domains: string[];
  domain_confidence: number;
};

// Map v2 equity_domain labels to internal domain keys
const DOMAIN_MAP: Record<string, string> = {
  'Criminal Justice': 'social_justice',
  'Economics': 'economics',
  'Education': 'education',
  'Health': 'health',
  'Housing': 'housing',
  'Social Justice': 'social_justice',
  'Workforce': 'economics',
};

const VALID_DOMAINS = new Set(['economics', 'education', 'health', 'housing', 'social_justice', 'population', 'civic']);

function mapStatus(code: string): string {
  if (code === '4') return 'Passed';
  if (code === '6') return 'Dead/Failed';
  return 'Introduced';
}

function mapDomains(equityDomains: string[] | null | undefined, equityDomain: string): string[] {
  const sources = (equityDomains?.length ?? 0) > 0 ? equityDomains! : [equityDomain];
  const mapped = sources
    .map((d) => DOMAIN_MAP[d])
    .filter((d): d is string => !!d && VALID_DOMAINS.has(d));
  return [...new Set(mapped)];
}

const bills: Bill[] = (rawBills as unknown as RawBill[]).map((b) => ({
  id: b.bill_id,
  number: b.bill_number,
  title: b.title,
  description: b.description || b.title,
  session: 'Nebraska Legislature',
  status: mapStatus(b.status),
  domains: mapDomains(b.equity_domains, b.equity_domain),
  summary: b.description || b.title,
  introduced: b.status_date,
  sponsor: '',
  chamber: 'Nebraska Unicameral',
  lastAction: b.last_action,
  equity_flagged: (b.domain_confidence ?? 0) >= 0.8,
  equity_keyword: b.equity_keyword === 'True',
  url: b.url || '',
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
