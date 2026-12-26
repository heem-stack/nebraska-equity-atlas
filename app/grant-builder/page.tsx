
import type { IndicatorRow } from '@/lib/types';
import { getGeoCrosswalk } from '@/lib/data';
import canonicalAllrace from '@/public/data/canonical_extended_allrace.json';
import zctaConcentration from '@/public/data/zcta_black_population_concentration.json';
import homeStatsJson from '@/public/data/home_stats.json';
import Breadcrumb from '@/components/breadcrumb';
import GrantBuilderClient from '@/components/grant-builder-client';
import type { ZctaItem, ZctaStats, HomeStats } from '@/components/grant-builder-client';

import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Grant Needs Statement Builder — Nebraska Equity Data for CDBG, HRSA & Title I',
  description:
    'Build data-driven grant needs statements using Nebraska racial equity indicators. Auto-populate supporting data for CDBG, HRSA, Title I, and other federal grant programs by ZIP code.',
  keywords: [
    'Nebraska grant needs statement builder',
    'CDBG grant data Nebraska',
    'HRSA grant Nebraska equity',
    'Nebraska equity data grant writing',
    'federal grant needs statement Nebraska',
    'Nebraska community development grant data',
    'Title I grant Nebraska race data',
    'Nebraska grant data by county',
    'Nebraska grant data by city',
    'Nebraska grant data by ZIP code',
    'Douglas County Nebraska grant needs data',
    'Lancaster County Nebraska grant data',
    'Omaha Nebraska grant needs statement',
    'Lincoln Nebraska grant writing equity data',
    'Nebraska CDBG data by ZIP code',
    'Nebraska equity grant data community',
    'Nebraska racial equity grant support',
    'Nebraska needs assessment by ZIP code',
  ],
  openGraph: {
    title: 'Grant Needs Statement Builder — Nebraska Equity Data',
    description:
      'Build data-driven grant needs statements using Nebraska racial equity indicators for CDBG, HRSA, Title I, and other federal programs.',
    type: 'website',
    url: 'https://neequityatlas.com/grant-builder',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Grant Needs Statement Builder — Nebraska Equity Data',
    description: 'Auto-populate grant needs statements with Nebraska racial equity data for CDBG, HRSA, Title I, and more.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/grant-builder',
  },
};

const ALL_ROWS = canonicalAllrace as unknown as IndicatorRow[];
// Black population concentration percentile by ZIP (scripts/zcta-gap/build-zcta-gap.py): where Black residents live, NOT a disparity
// measure. null = no estimate, 0 = no Black residents estimated: kept apart here; the ZIP list shows a score only for percentile > 0.
const EQUITY_GAP: Record<string, number | null> = Object.fromEntries(
  Object.entries((zctaConcentration as unknown as { zctas: Record<string, { percentile: number | null }> }).zctas).map(([z, v]) => [z, v.percentile]),
);
const HOME_STATS = homeStatsJson as unknown as HomeStats;

// Build the ZIP list from already-imported zcta_black_population_concentration.json + geo crosswalk.
// The previous version fetched geo_indicators_zcta_indicators.json (9MB) from an
// absolute production URL — that URL is unreachable in Cloudflare edge runtime,
// causing the entire page to throw and fire React hydration error #419.
// zctaStats (MHI/poverty row-level stats) is now empty on the server; Section A
// in GrantBuilderClient shows "No ZCTA-level data available" until the client loads
// its own supplemental data via relative /data/... fetches in handleBuild().
function buildZctaList(): ZctaItem[] {
  const geoData = getGeoCrosswalk();
  const zctas: ZctaItem[] = [];
  for (const geo of geoData) {
    if (geo.geography_type !== 'zcta') continue;
    const zcta = geo.geography_id;
    const raw = EQUITY_GAP[zcta];
    // percentile null = no estimate for this ZIP; 0 = no Black residents estimated: neither has a score to show
    const score = raw != null && raw > 0 ? raw : null;
    zctas.push({ code: zcta, name: `ZIP ${zcta}`, score });
  }
  zctas.sort((a, b) => a.code.localeCompare(b.code));
  return zctas;
}

export default function GrantBuilderPage() {
  const ALL_ZCTAS = buildZctaList();
  const ZCTA_STATS: Record<string, ZctaStats> = {};
  // Passed through so County geography mode can resolve a typed county name
  // to a FIPS code (geo_crosswalk.json's county entries carry both) — this
  // prop existed in the client component's interface but was never actually
  // supplied, confirmed during the completeness audit.
  const GEO_DATA = getGeoCrosswalk();
  return (
    <main id="main-content" tabIndex={-1}>
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Grant Needs Statement Builder' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Grant Needs Statement Builder</h1>
          <p className="page-header__lead">
            Generate data-driven needs statements for federal and state grant applications.
            Select a grant program and target population — the tool auto-populates supporting
            equity indicators from Nebraska data.
          </p>
        </div>
      </header>
      <GrantBuilderClient
        data={ALL_ROWS}
        geoData={GEO_DATA}
        zctas={ALL_ZCTAS}
        zctaStats={ZCTA_STATS}
        homeStats={HOME_STATS}
      />
    </main>
  );
}

