import { readFileSync } from 'fs';
import { join } from 'path';
import type { IndicatorRow } from '@/lib/types';
import { getGeoCrosswalk } from '@/lib/data';
import canonicalAllrace from '@/public/data/canonical_extended_allrace.json';
import equityGapByZcta from '@/public/data/equity_gap_by_zcta.json';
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

type RawZctaIndRow = {
  indicator_id: string;
  geo_code_long: string;
  race_label: string;
  value: number | null;
};

const ALL_ROWS = canonicalAllrace as unknown as IndicatorRow[];
const EQUITY_GAP = equityGapByZcta as unknown as Record<string, number>;
const HOME_STATS = homeStatsJson as unknown as HomeStats;

function buildZctaData(): { zctas: ZctaItem[]; zctaStats: Record<string, ZctaStats> } {
  // Load large indicator file via fs to avoid TypeScript type-inference cost
  const rawRows = JSON.parse(
    readFileSync(join(process.cwd(), 'public/data/geo_indicators_zcta_indicators.json'), 'utf8'),
  ) as RawZctaIndRow[];

  // Build lookup: zcta → indicator → race → value
  const lookup = new Map<string, Map<string, Map<string, number | null>>>();
  for (const row of rawRows) {
    const zcta = row.geo_code_long;
    if (!lookup.has(zcta)) lookup.set(zcta, new Map());
    const indMap = lookup.get(zcta)!;
    if (!indMap.has(row.indicator_id)) indMap.set(row.indicator_id, new Map());
    indMap.get(row.indicator_id)!.set((row.race_label ?? '').toLowerCase(), row.value);
  }

  const geoData = getGeoCrosswalk();
  const zctas: ZctaItem[] = [];
  const zctaStats: Record<string, ZctaStats> = {};

  for (const geo of geoData) {
    if (geo.geography_type !== 'zcta') continue;
    const zcta = geo.geography_id;
    const score = EQUITY_GAP[zcta] ?? 0;

    zctas.push({ code: zcta, name: `ZIP ${zcta}`, score });

    const inds = lookup.get(zcta);
    const getVal = (ind: string, race: string): number | null =>
      inds?.get(ind)?.get(race) ?? null;

    zctaStats[zcta] = {
      score,
      mhi:          { black: getVal('acs_mhi_zcta', 'black'),          white: getVal('acs_mhi_zcta', 'white') },
      poverty:      { black: getVal('acs_poverty_zcta', 'black'),      white: getVal('acs_poverty_zcta', 'white') },
      homeownership:{ black: getVal('acs_homeownership_zcta', 'black'),white: getVal('acs_homeownership_zcta', 'white') },
      bachelors:    { black: getVal('acs_edu_bachelors_zcta', 'black'),white: getVal('acs_edu_bachelors_zcta', 'white') },
    };
  }

  zctas.sort((a, b) => a.code.localeCompare(b.code));
  return { zctas, zctaStats };
}

const { zctas: ALL_ZCTAS, zctaStats: ZCTA_STATS } = buildZctaData();

export default function GrantBuilderPage() {
  return (
    <main>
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
      <GrantBuilderClient data={ALL_ROWS} zctas={ALL_ZCTAS} zctaStats={ZCTA_STATS} homeStats={HOME_STATS} />
    </main>
  );
}

