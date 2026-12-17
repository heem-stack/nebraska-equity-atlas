import Breadcrumb from '@/components/breadcrumb';
import LegislationClient, { type Bill, type CountySvgFeature } from '@/components/legislation-client';
import rawBills from '@/public/data/legislation_bills_v2.json';
import federalBillsJson from '@/public/data/legislation_federal_bills.json';
import stateBillsCurrentJson from '@/public/data/legislation_state_bills_current.json';
import equityGapsJson from '@/public/data/legislation_equity_gaps.json';
import demographicsJson from '@/public/data/legislation_legislator_demographics.json';
import countiesGeoJson from '@/public/data/nebraska-counties.geojson';
import countyEquityIndexJson from '@/public/data/county_equity_index.json';
import JsonLd, { breadcrumbJsonLd } from '@/components/json-ld';
import { GlossaryTerm } from '@/components/glossary-term';
import type { Metadata } from 'next';

export const runtime = 'edge';

export const metadata: Metadata = {
  title: '119th Congress Equity Legislation Tracker — Nebraska Equity Atlas',
  description:
    'Track 119th U.S. Congress federal bills and Nebraska state legislation affecting racial and ethnic equity. Filter by domain, chamber, or status.',
  keywords: [
    'Nebraska racial equity legislation',
    'Nebraska equity bills tracker',
    '119th Congress equity bills',
    'Nebraska racial justice laws',
    'Nebraska health equity legislation',
    'Nebraska education equity bills',
    'Nebraska housing equity laws',
    'Nebraska racial equity policy',
    'federal racial equity legislation 2025',
    'Nebraska civil rights bills',
    'Nebraska disparity legislation tracker',
    'racial equity bills Congress',
    'Nebraska equity legislation by county',
    'Nebraska policy impact Douglas County',
    'Nebraska policy impact Lancaster County',
    'Nebraska policy impact Omaha',
    'Nebraska policy impact Lincoln',
    'Nebraska equity bills state level',
    'Nebraska racial justice legislation 2025',
    'Nebraska community equity policy',
  ],
  openGraph: {
    title: '119th Congress Equity Legislation Tracker',
    description:
      'Track federal and Nebraska state legislation affecting racial equity across health, education, economics, housing, and social justice.',
    type: 'website',
    url: 'https://neequityatlas.com/legislation',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: '119th Congress Equity Legislation Tracker',
    description: 'Track bills affecting racial equity across health, education, economics, housing, and social justice.',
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
  'Other': 'other',
  // Federal bills' equity_domains/domain_tags already use lowercase canonical slugs directly
  // (not display names like the state-bill map above) — 'other' covers ~17.5% of federal bills
  // that would otherwise be dropped to domains: [] by the VALID_DOMAINS filter below.
  'other': 'other',
};

const VALID_DOMAINS = new Set(Object.values(DOMAIN_MAP));

type NewBillJson = {
  bill_id: string; bill_number: string; title: string; description: string;
  state: string; session: string; status: string; url: string;
  last_action: string; last_action_date: string; status_date: string;
  equity_domain: string; equity_domains: string[] | string; domain_tags: string[] | string;
  equity_keyword: boolean; domain_confidence: number;
  chamber: string; sponsor: string;
};

function toArr(val: string[] | string | null | undefined): string[] {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string' && val) return [val];
  return [];
}

// Matches both bare sentinels ("Not Available", "N/A", "None", "Unknown") and the
// "Sponsor "-prefixed form LegiScan's federal feed actually uses ("Sponsor Not Available",
// 403 of 1225 federal bills) -- a prior narrowing of this check (commit 9d9b772) dropped the
// prefix and let that literal placeholder string leak into the UI as a real sponsor name.
// Single shared helper so the two call sites below can't drift apart again the same way.
function isPlaceholderSponsor(sponsor: string): boolean {
  return /^(sponsor\s+)?(not available|n\/a|none|unknown)$/i.test(sponsor.trim());
}

function mapNewBill(b: NewBillJson): Bill {
  const rawDomains = toArr(b.equity_domains);
  const domains = (rawDomains.length ? rawDomains : toArr(b.domain_tags))
    .filter((d) => VALID_DOMAINS.has(d));
  return {
    id: b.bill_id,
    number: b.bill_number,
    title: b.title,
    description: b.description || b.title,
    session: b.session,
    status: b.status,
    domains,
    summary: b.description || b.title,
    introduced: b.status_date || b.last_action_date || '',
    sponsor: (b.sponsor && !isPlaceholderSponsor(b.sponsor)) ? b.sponsor : '',
    chamber: b.chamber || '',
    lastAction: b.last_action || '',
    equity_flagged: b.domain_confidence >= 0.8,
    equity_keyword: b.equity_keyword === true,
    url: b.url || '',
  };
}

function fetchFederalBills(): Bill[] {
  return (federalBillsJson as unknown as NewBillJson[]).map(mapNewBill);
}

const ORDINAL_SUFFIX = (n: number): string => {
  if (n % 100 >= 11 && n % 100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1: return `${n}st`;
    case 2: return `${n}nd`;
    case 3: return `${n}rd`;
    default: return `${n}th`;
  }
};

// legislation_bills_v2.json carries no session field of its own -- the only clue to which
// Nebraska Legislature a bill belongs to is the session-start year in its LegiScan URL
// (.../LB1/2025 vs .../LB1/2023). Needed once the 108th Legislature's bills were added
// alongside the 109th's: bill numbering restarts every biennium, so without this, 1,728 of
// 3,866 state bills shared a bill number with an unrelated bill from the other legislature
// (e.g. two different bills both "LB1") with no way to tell them apart in the UI.
// The 109th Legislature (2025-2026) is the anchor; each legislature spans exactly 2 years,
// so this scales to further sessions pipeline-audit may add without a lookup table to update.
function sessionLabelFromUrl(url: string): string {
  const startYear = Number(url.match(/\/(\d{4})$/)?.[1]);
  if (!startYear) return 'Nebraska Legislature';
  const ordinal = 109 - (2025 - startYear) / 2;
  return `${ORDINAL_SUFFIX(ordinal)} Legislature (${startYear}-${startYear + 1})`;
}

function fetchStateBills(): Bill[] {
  // Build sponsor lookup from enriched current file (adds sponsor to matched bills)
  const sponsorMap = new Map<string, string>();
  for (const b of stateBillsCurrentJson as unknown as NewBillJson[]) {
    if (b.sponsor && !isPlaceholderSponsor(b.sponsor)) {
      sponsorMap.set(b.bill_id, b.sponsor);
    }
  }
  // Always use rawBills (all bills across every Nebraska Legislature in the data) as the base
  return (rawBills as unknown as RawBill[]).map((b) => ({
    id: b.bill_id, number: b.bill_number, title: b.title,
    description: b.description || b.title, session: sessionLabelFromUrl(b.url || ''),
    status: mapStatus(b.status), domains: mapDomains(b.equity_domains, b.equity_domain),
    summary: b.description || b.title, introduced: b.status_date,
    sponsor: sponsorMap.get(b.bill_id) ?? '',
    chamber: 'Nebraska Unicameral', lastAction: b.last_action,
    equity_flagged: (b.domain_confidence ?? 0) >= 0.8,
    equity_keyword: b.equity_keyword === 'True', url: b.url || '',
  }));
}

// Status labels must match legislation-client.tsx's STATUS_COLORS/STATUS_DISPLAY_LABELS/
// STATUS_TABS keys exactly (word order included) or a bill's status badge/filter tab silently
// falls back to the generic default. ('6'/'Dead/Failed' previously read 'Failed/Dead' here —
// the reversed word order affected 1,004 of 1,847 state bills, the largest single status bucket.)
const STATUS_MAP: Record<string, string> = {
  '1': 'Introduced', '2': 'Engrossed', '3': 'Enrolled',
  '4': 'Passed', '5': 'Vetoed', '6': 'Dead/Failed',
  '7': 'Override', '8': 'Chaptered', '9': 'Refer',
  '10': 'Report Pass', '11': 'Report DNP', '12': 'Draft',
};
function mapStatus(code: string): string {
  return STATUS_MAP[code] ?? 'Introduced';
}

function mapDomains(equityDomains: string[] | null | undefined, equityDomain: string): string[] {
  const sources = (equityDomains?.length ?? 0) > 0 ? equityDomains! : [equityDomain];
  const mapped = sources
    .map((d) => DOMAIN_MAP[d])
    .filter((d): d is string => !!d && VALID_DOMAINS.has(d));
  return [...new Set(mapped)];
}

type EquityGapEntry = { domain: string; label: string; score: number; color: string; max_rr?: number; driving_race?: string; methodology?: string };
type DemographicsEntry = { group: string; population_pct: number; legislature_pct: number };

// --- County SVG choropleth ---
type Coord = [number, number];
type CountyGeometry = { type: string; coordinates: Coord[][] | Coord[][][] };
type CountyGeoFeature = { id: string; properties: { NAME: string }; geometry: CountyGeometry };

const LON_MIN = -104.055, LON_MAX = -95.305;
const LAT_MIN = 40.0, LAT_MAX = 43.002;
const SVG_W = 780, SVG_H = 334, SVG_PAD = 10;

function lonToX(lon: number): string {
  return (SVG_PAD + ((lon - LON_MIN) / (LON_MAX - LON_MIN)) * SVG_W).toFixed(1);
}
function latToY(lat: number): string {
  return (SVG_PAD + ((LAT_MAX - lat) / (LAT_MAX - LAT_MIN)) * SVG_H).toFixed(1);
}
function ringsToPath(rings: Coord[][]): string {
  return rings.map(ring =>
    'M' + ring.map(([lon, lat]) => `${lonToX(lon)},${latToY(lat)}`).join('L') + 'Z'
  ).join(' ');
}

function buildCountySvgData(): CountySvgFeature[] {
  return (countiesGeoJson as unknown as { features: CountyGeoFeature[] }).features.map(f => {
    const geom = f.geometry;
    const rings: Coord[][] = geom.type === 'MultiPolygon'
      ? (geom.coordinates as Coord[][][]).flat()
      : (geom.coordinates as Coord[][]);
    return { fips: f.id, name: f.properties.NAME, path: ringsToPath(rings) };
  });
}

// Pre-compute county SVG paths once at module level
const COUNTY_SVG_DATA: CountySvgFeature[] = buildCountySvgData();

// L4: Equity gap scores from geo_indicators_*_allrace JSON files (max disparity across all 7 race groups vs NE State Average)
const equityGaps = equityGapsJson as EquityGapEntry[];

// L5: Representation Gap — NCSL 2020 legislator data + ACS 2023 population estimates
const demographics = demographicsJson as DemographicsEntry[];

const legislationBreadcrumbLd = breadcrumbJsonLd([
  { name: 'Home', url: 'https://neequityatlas.com' },
  { name: 'Legislation Tracker', url: 'https://neequityatlas.com/legislation' },
]);

export default function LegislationPage() {
  const federalBills = fetchFederalBills();
  const stateBills = fetchStateBills();

  return (
    <main>
      <JsonLd data={legislationBreadcrumbLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Legislation' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Nebraska Racial Equity Legislation Tracker</h1>
          <p className="page-header__lead">
            Track 119th Congress federal bills and Nebraska state legislation affecting racial and ethnic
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
            <div className="leg-panel-sub">Nebraska statewide · 13 domains</div>
          </div>
          <div className="leg-gap-bars">
            {equityGaps.map((g) => (
              <div key={g.domain} className="leg-gap-bar-item" style={{ pointerEvents: 'none' }}>
                <div className="leg-gap-bar-label">
                  {g.label}
                  {g.methodology === 'evidence_based_estimate' && (
                    <GlossaryTerm glossaryKey="evidence-based-estimate" style={{ marginLeft: '0.3rem', pointerEvents: 'auto' }}>
                      <span style={{ fontSize: '0.72em', opacity: 0.7 }}>(est.)</span>
                    </GlossaryTerm>
                  )}
                </div>
                <div className="leg-gap-bar-track">
                  <div
                    className="leg-gap-bar-fill"
                    style={{ width: `${g.score}%`, background: g.color, pointerEvents: 'none' }}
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
          <LegislationClient
            federalBills={federalBills}
            stateBills={stateBills}
            countySvgData={COUNTY_SVG_DATA}
            domainEquityData={equityGaps}
            countyEquityData={countyEquityIndexJson as unknown as Record<string, { score: number | null; median_rr: number | null }>}
          />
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
              const isNoData = d.group === 'No Data';
              return (
                <div key={d.group} className="leg-rep-row">
                  <span className="leg-rep-group">
                    {d.group}{isNoData ? '*' : ''}
                  </span>
                  <span className="leg-rep-pct">{d.population_pct.toFixed(1)}%</span>
                  <span className={`leg-rep-pct${gap > 2 ? ' leg-rep-gap--under' : ''}`}>
                    {d.legislature_pct.toFixed(1)}%
                  </span>
                </div>
              );
            })}
          </div>
          <div className="leg-panel-note" style={{ marginTop: '0.5rem' }}>
            Source: ACS 2023 · NE Legislature
          </div>
          <div className="leg-panel-note" style={{ marginTop: '0.25rem', fontSize: '0.7rem', opacity: 0.75 }}>
            * Demographic data not publicly disclosed for some legislators.
          </div>
        </aside>
      </div>
    </main>
  );
}
