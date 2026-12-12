import Breadcrumb from '@/components/breadcrumb';
import LegislationClient, { type Bill } from '@/components/legislation-client';
import rawBills from '@/public/data/legislation_bills_v2.json';
import JsonLd, { breadcrumbJsonLd } from '@/components/json-ld';
import type { Metadata } from 'next';

export const runtime = 'edge';

export const metadata: Metadata = {
  title: '109th Congress Equity Legislation Tracker — Nebraska Equity Atlas',
  description:
    'Track 109th U.S. Congress federal bills and Nebraska state legislation affecting racial and ethnic equity. Filter by domain, chamber, or status.',
  keywords: [
    'Nebraska racial equity legislation',
    'Nebraska equity bills tracker',
    '109th Congress equity bills',
    'Nebraska racial justice laws',
    'Nebraska health equity legislation',
    'Nebraska education equity bills',
    'Nebraska housing equity laws',
    'Nebraska racial equity policy',
    'federal racial equity legislation 2025',
    'Nebraska civil rights bills',
    'Nebraska disparity legislation tracker',
    'racial equity bills Congress',
  ],
  openGraph: {
    title: '109th Congress Equity Legislation Tracker',
    description:
      'Track federal and Nebraska state legislation affecting racial equity across health, education, economics, housing, and social justice.',
    type: 'website',
    url: 'https://neequityatlas.com/legislation',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: '109th Congress Equity Legislation Tracker',
    description: 'Track bills affecting racial equity across health, education, economics, housing, and social justice.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/legislation',
  },
};

const API_BASE = 'https://data.pprpinnovations.com/api';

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

// L6/L9: 13-domain map
const DOMAIN_MAP: Record<string, string> = {
  'Criminal Justice': 'criminal_justice',
  'Economics': 'economics',
  'Education': 'education',
  'Health': 'health',
  'Housing': 'housing',
  'Social Justice': 'social_justice',
  'Workforce': 'workforce',
  'Civil Rights': 'civil_rights',
  'Civic': 'civic',
  'Demographics': 'demographics',
  'Infrastructure': 'infrastructure',
  'Social Services': 'social_services',
  'Policy & Legislation': 'policy_legislation',
};

const VALID_DOMAINS = new Set(Object.values(DOMAIN_MAP));

// L3 fix: status code swap — '6' = Passed (1,004), '4' = Dead/Failed (626)
function mapStatus(code: string): string {
  if (code === '6') return 'Passed';
  if (code === '4') return 'Dead/Failed';
  return 'Introduced';
}

function mapDomains(equityDomains: string[] | null | undefined, equityDomain: string): string[] {
  const sources = (equityDomains?.length ?? 0) > 0 ? equityDomains! : [equityDomain];
  const mapped = sources
    .map((d) => DOMAIN_MAP[d])
    .filter((d): d is string => !!d && VALID_DOMAINS.has(d));
  return [...new Set(mapped)];
}

type EquityGapEntry = { domain: string; label: string; score: number; color: string };
type DemographicsEntry = { group: string; population_pct: number; legislature_pct: number };

// Static fallback data until API endpoints are live
const STATIC_EQUITY_GAPS: EquityGapEntry[] = [
  { domain: 'economics', label: 'Economics', score: 82, color: '#1a4480' },
  { domain: 'health', label: 'Health', score: 71, color: '#2e8540' },
  { domain: 'education', label: 'Education', score: 68, color: '#005ea2' },
  { domain: 'housing', label: 'Housing', score: 74, color: '#d83933' },
  { domain: 'criminal_justice', label: 'Criminal Justice', score: 86, color: '#8b4513' },
  { domain: 'workforce', label: 'Workforce', score: 65, color: '#4d2c91' },
  { domain: 'civic', label: 'Civic', score: 44, color: '#e5a000' },
];

const STATIC_DEMOGRAPHICS: DemographicsEntry[] = [
  { group: 'Black / African American', population_pct: 5.5, legislature_pct: 3.1 },
  { group: 'Hispanic / Latino', population_pct: 12.3, legislature_pct: 7.4 },
  { group: 'Asian American', population_pct: 2.9, legislature_pct: 2.0 },
  { group: 'White (non-Hispanic)', population_pct: 76.3, legislature_pct: 85.2 },
];

// L2/L8: Fetch 109th Congress bills from API; fall back to static JSON
async function fetchBills(): Promise<Bill[]> {
  try {
    const res = await fetch(`${API_BASE}/legislation/bills?congress=109`);
    if (!res.ok) throw new Error(`API ${res.status}`);
    const data = (await res.json()) as Array<Record<string, unknown>>;
    return data.map((b) => ({
      id: String(b.bill_id ?? ''),
      number: String(b.bill_number ?? ''),
      title: String(b.title ?? ''),
      description: String(b.description ?? b.title ?? ''),
      session: b.congress ? `${b.congress}th Congress` : 'Nebraska Legislature',
      status: mapStatus(String(b.status ?? '')),
      domains: mapDomains(
        Array.isArray(b.equity_domains) ? (b.equity_domains as string[]) : null,
        String(b.equity_domain ?? '')
      ),
      summary: String(b.description ?? b.title ?? ''),
      introduced: String(b.status_date ?? ''),
      sponsor: String(b.sponsor ?? ''),
      chamber: String(b.chamber ?? b.body ?? 'Federal'),
      lastAction: String(b.last_action ?? ''),
      equity_flagged: Number(b.domain_confidence ?? 0) >= 0.8,
      equity_keyword: b.equity_keyword === 'True' || b.equity_keyword === true,
      url: String(b.url ?? ''),
    }));
  } catch {
    return (rawBills as unknown as RawBill[]).map((b) => ({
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
  }
}

// L4: Fetch equity gap index from API; fall back to static data
async function fetchEquityGaps(): Promise<EquityGapEntry[]> {
  try {
    const res = await fetch(`${API_BASE}/equity-gaps?geo=state`);
    if (!res.ok) return STATIC_EQUITY_GAPS;
    return (await res.json()) as EquityGapEntry[];
  } catch {
    return STATIC_EQUITY_GAPS;
  }
}

// L5: Fetch legislator demographics from API; fall back to static data
async function fetchDemographics(): Promise<DemographicsEntry[]> {
  try {
    const res = await fetch(`${API_BASE}/legislators/demographics`);
    if (!res.ok) return STATIC_DEMOGRAPHICS;
    return (await res.json()) as DemographicsEntry[];
  } catch {
    return STATIC_DEMOGRAPHICS;
  }
}

const legislationBreadcrumbLd = breadcrumbJsonLd([
  { name: 'Home', url: 'https://neequityatlas.com' },
  { name: 'Legislation Tracker', url: 'https://neequityatlas.com/legislation' },
]);

export default async function LegislationPage() {
  const [bills, equityGaps, demographics] = await Promise.all([
    fetchBills(),
    fetchEquityGaps(),
    fetchDemographics(),
  ]);

  return (
    <main>
      <JsonLd data={legislationBreadcrumbLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Legislation' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Nebraska Racial Equity Legislation Tracker</h1>
          <p className="page-header__lead">
            Track 109th Congress federal bills and Nebraska state legislation affecting racial and ethnic
            equity. Filter by domain, chamber, or status to find legislation relevant to your work.
          </p>
        </div>
      </header>

      {/* L1: 3-panel CSS grid — 280px | 1fr | 280px */}
      <div className="legislation-three-panel">
        {/* L4: Equity Gap Index — left panel */}
        <aside className="legislation-panel legislation-panel--left">
          <div className="leg-panel-head">
            <div className="leg-panel-label">Equity Gap Index</div>
            <div className="leg-panel-sub">Nebraska statewide · 7 domains</div>
          </div>
          <div className="leg-gap-bars">
            {equityGaps.map((g) => (
              <div key={g.domain} className="leg-gap-bar-item">
                <div className="leg-gap-bar-label">{g.label}</div>
                <div className="leg-gap-bar-track">
                  <div
                    className="leg-gap-bar-fill"
                    style={{ width: `${g.score}%`, background: g.color }}
                  />
                </div>
                <div className="leg-gap-bar-val">{g.score}</div>
              </div>
            ))}
          </div>
          <div className="leg-panel-note">Score 0–100 · higher = wider gap</div>
        </aside>

        {/* Center: bills list with filters */}
        <div className="legislation-center">
          <LegislationClient bills={bills} />
        </div>

        {/* L5: Representation Gap — right panel */}
        <aside className="legislation-panel legislation-panel--right">
          <div className="leg-panel-head">
            <div className="leg-panel-label">Representation Gap</div>
            <div className="leg-panel-sub">NE population vs. legislators</div>
          </div>
          <div className="leg-rep-table">
            <div className="leg-rep-header">
              <span className="leg-rep-group-col">Group</span>
              <span className="leg-rep-pct-col">Pop.</span>
              <span className="leg-rep-pct-col">Leg.</span>
            </div>
            {demographics.map((d) => {
              const gap = d.population_pct - d.legislature_pct;
              return (
                <div key={d.group} className="leg-rep-row">
                  <span className="leg-rep-group">{d.group}</span>
                  <span className="leg-rep-pct">{d.population_pct.toFixed(1)}%</span>
                  <span className={`leg-rep-pct${gap > 2 ? ' leg-rep-gap--under' : ''}`}>
                    {d.legislature_pct.toFixed(1)}%
                  </span>
                </div>
              );
            })}
          </div>
          <div className="leg-panel-note">Source: ACS 2023 · NE Legislature</div>
        </aside>
      </div>
    </main>
  );
}
