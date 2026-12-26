import Breadcrumb from '@/components/breadcrumb';
import LegislationClient, { type CountySvgFeature } from '@/components/legislation-client';
import equityGapsJson from '@/public/data/legislation_equity_gaps.json';
import demographicsJson from '@/public/data/legislation_legislator_demographics.json';
import countiesGeoJson from '@/public/data/nebraska-counties.geojson';
import countyEquityIndexJson from '@/public/data/county_equity_index.json';
import JsonLd, { breadcrumbJsonLd } from '@/components/json-ld';
import { GlossaryTerm } from '@/components/glossary-term';
import LegislationRaceBasis from '@/components/legislation-race-basis';
import { CANONICAL_DOMAINS } from '@/lib/data-guards';
import { gapCovers, gapPanelSubtitle } from '@/lib/legislation-domains';
import type { Metadata } from 'next';
import type { CSSProperties } from 'react';

// 2026-12-18: this page used to statically import legislation_bills_v2.json (7.9 MB),
// legislation_federal_bills.json (4.5 MB) and legislation_state_bills_current.json (8.0 MB) --
// ~20.4 MB of raw JSON parsed and mapped at *module load* for every edge-function invocation,
// confirmed (via the Cloudflare Pages API) to be the dominant contributor to this route's
// 18.5 MB bundled Worker function. Under concurrent request load this intermittently exceeded
// Cloudflare's per-request resource limit (HTTP 503 / Cloudflare error 1102, "Worker exceeded
// resource limits") -- confirmed reproducible directly: 1 of 8 simultaneous requests to
// neequityatlas.com/legislation 503'd. Moved all three files, and the mapping logic that used
// to live here (RawBill/NewBillJson types, DOMAIN_MAP, fetchFederalBills/fetchStateBills,
// mapStatus/mapDomains/isPlaceholderSponsor/toArr, sessionLabelFromUrl), into
// legislation-client.tsx as a client-side fetch -- the same pattern every other heavy-data page
// in this app (results, analyze, grant-builder, downloads) already uses, and the one this page
// should have used from the start. The remaining files imported below (equity gaps, legislator
// demographics, the county GeoJSON, the county equity index) are all under 55 KB combined and
// stay server-side; they were never the problem.

export const runtime = 'edge';

export const metadata: Metadata = {
  title: 'Nebraska Equity Legislation Tracker',
  description:
    'Track U.S. Congress federal bills and Nebraska state legislation affecting racial and ethnic equity. Filter by subject area, chamber, or bill status.',
  keywords: [
    'Nebraska racial equity legislation',
    'Nebraska equity bills tracker',
    'Congress equity bills',
    'Nebraska racial justice laws',
    'Nebraska health equity legislation',
    'Nebraska education equity bills',
    'Nebraska housing equity laws',
    'Nebraska racial equity policy',
    'federal racial equity legislation',
    'Nebraska civil rights bills',
    'Nebraska disparity legislation tracker',
    'racial equity bills Congress',
    'Nebraska equity legislation by county',
    'Nebraska policy impact Douglas County',
    'Nebraska policy impact Lancaster County',
    'Nebraska policy impact Omaha',
    'Nebraska policy impact Lincoln',
    'Nebraska equity bills state level',
    'Nebraska racial justice legislation',
    'Nebraska community equity policy',
  ],
  openGraph: {
    title: 'Nebraska Racial Equity Legislation Tracker',
    description:
      'Track federal and Nebraska state legislation affecting racial equity across health, education, economics, housing, and social justice.',
    type: 'website',
    url: 'https://neequityatlas.com/legislation',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Racial Equity Legislation Tracker',
    description: 'Track bills affecting racial equity across health, education, economics, housing, and social justice.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/legislation',
  },
};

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

// Visually hidden, still announced: gives each bare "(est.)" glossary button the domain it belongs to (LEG-3).
const SR_ONLY: CSSProperties = {
  position: 'absolute', width: 1, height: 1, margin: -1, padding: 0, overflow: 'hidden',
  clip: 'rect(0, 0, 0, 0)', whiteSpace: 'nowrap', border: 0,
};

// L5: Representation Gap — NCSL 2020 legislator data + ACS 2023 population estimates
const demographics = demographicsJson as DemographicsEntry[];

const legislationBreadcrumbLd = breadcrumbJsonLd([
  { name: 'Home', url: 'https://neequityatlas.com' },
  { name: 'Legislation Tracker', url: 'https://neequityatlas.com/legislation' },
]);

export default function LegislationPage() {
  return (
    <main id="main-content" tabIndex={-1}>
      <JsonLd data={legislationBreadcrumbLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Legislation' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Nebraska Racial Equity Legislation Tracker</h1>
          <p className="page-header__lead">
            Track U.S. Congress federal bills and Nebraska state legislation affecting racial and ethnic
            equity. Filter by domain, chamber, or status to find legislation relevant to your work.
            Domain filters follow the Atlas&rsquo;s {CANONICAL_DOMAINS.length} data domains.
          </p>
        </div>
      </header>

      {/* L1: 3-panel CSS grid — 280px | 1fr | 280px */}
      <div className="legislation-three-panel">
        {/* L4: Equity Gap Index — left panel */}
        <aside className="legislation-panel legislation-panel--left">
          <div className="leg-panel-head">
            <div className="leg-panel-label">Equity Gap Index</div>
            <div className="leg-panel-sub">{gapPanelSubtitle(equityGaps)}</div>
          </div>
          <div className="leg-gap-bars">
            {equityGaps.map((g) => (
              <div key={g.domain} className="leg-gap-bar-item" style={{ pointerEvents: 'none' }}>
                <div className="leg-gap-bar-label">
                  {g.label}
                  {g.methodology === 'evidence_based_estimate' && (
                    <GlossaryTerm glossaryKey="evidence-based-estimate" style={{ marginLeft: '0.3rem', pointerEvents: 'auto' }}>
                      <span style={{ fontSize: '0.72em', opacity: 0.7 }}>
                        (est.)
                        <span style={SR_ONLY}>{` ${g.label}: evidence-based estimate, not computed from Atlas data. Open definition.`}</span>
                      </span>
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
          <div className="leg-panel-note" style={{ marginTop: '0.5rem' }}>
            <LegislationRaceBasis domains={equityGaps.flatMap((g) => gapCovers(g.domain))} />
          </div>
        </aside>

        {/* Center: bills list with filters */}
        <div className="legislation-center">
          <LegislationClient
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
            Unverified: the population shares in this table match no published Census table (the rows add to 101.7%) and the legislator shares come from the Legislature&apos;s own disclosures. Use the Results page for verified population shares.
          </div>
          <div className="leg-panel-note" style={{ marginTop: '0.25rem', fontSize: '0.7rem', opacity: 0.75 }}>
            * Demographic data not publicly disclosed for some legislators.
          </div>
        </aside>
      </div>
    </main>
  );
}
