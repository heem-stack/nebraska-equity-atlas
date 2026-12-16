import type { IndicatorRow } from '@/lib/types';
import countyAllraceData from '@/public/data/geo_indicators_county_allrace.json';
import cityData from '@/public/data/geo_indicators_city.json';
import geoCrosswalkData from '@/public/data/geo_crosswalk.json';
import Breadcrumb from '@/components/breadcrumb';
import CompareClient from './compare-client';
import JsonLd, { breadcrumbJsonLd, datasetJsonLd } from '@/components/json-ld';


import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Compare Nebraska Geographies — Side-by-Side Equity Analysis',
  description:
    'Compare racial equity indicators side-by-side for two Nebraska geographies — counties, cities, or ZIP codes. See health, economic, education, and housing disparities by race.',
  keywords: [
    'Nebraska geography comparison equity',
    'Nebraska county equity comparison',
    'compare Nebraska race data',
    'Nebraska equity side-by-side',
    'racial disparities comparison Nebraska',
    'compare Douglas County Lancaster County Nebraska equity',
    'compare Omaha Lincoln Nebraska race data',
    'Nebraska city equity comparison',
    'Nebraska ZIP code equity comparison',
    'Nebraska county vs city equity data',
    'compare Nebraska geographies by ZIP code',
    'Nebraska equity comparison tool state county city ZIP',
  ],
  openGraph: {
    title: 'Compare Nebraska Geographies — Side-by-Side Equity Analysis',
    description:
      'Compare racial equity indicators for two Nebraska geographies side-by-side across health, economics, education, and housing.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze/compare',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Compare Nebraska Geographies — Equity Analysis',
    description: 'Compare racial equity indicators for two Nebraska geographies side-by-side.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/analyze/compare',
  },
};

type RawCountyRow = {
  indicator: string;
  indicator_id: string;
  year: string;
  raceth_label: string;
  geo_type: string;
  GEO_NAME: string;
  geo_code_long: string;
  raceth: string;
  measure: string;
  value: number | null;
  domain: string;
  vintage: string;
};

type RawCityRow = {
  indicator_id: string;
  domain: string;
  geography_id: string;
  geography_level: string;
  geography_name: string;
  race_group: string;
  value: number | null;
  year: number;
  unit: string;
  suppressed: boolean;
  source: string;
  label: string;
  raceth_label: string;
};

// Normalize the various raw unit/measure signals in THIS page's two data sources
// (geo_indicators_county_allrace.json's `measure` field, e.g. "poverty_rate_percent",
// and geo_indicators_city.json's `unit` field, e.g. "percent") to one short display
// unit so the compare UI can show "%", "$", etc. instead of a bare number.
// Deliberately not lib/canonical/units.ts's inferUnit(): that function's regexes
// (`/^p[a-z]+[A-Z]/`, `/^pct[_A-Z]/`, etc.) are tuned for results-client.tsx's
// coded measure prefixes and do not match this page's plain-English measure
// strings — e.g. inferUnit('poverty_rate_percent', 'acs5_2022.poverty_rate')
// falls through to its 'count' default instead of 'percent_0_100'. Reusing it
// here as-is would silently misclassify this page's percent/dollar indicators;
// extending it to also cover this convention is better done in that module,
// not worked around per-caller.
function inferMeasureUnit(measureOrUnit: string | undefined): string {
  if (!measureOrUnit) return '';
  const s = measureOrUnit.toLowerCase();
  if (s === 'dollars' || s.endsWith('_usd') || s.includes('income') || s.includes('value')) return '$';
  if (s === 'percent' || s.endsWith('_percent') || s.includes('rate') || s.includes('share')) return '%';
  return '';
}

const RACETH_TO_GROUP: Record<string, string> = {
  black: 'black',
  white: 'white',
  hispanic: 'hispanic',
  asian: 'asian',
  aian: 'aian',
  nhpi: 'nhpi',
  multi: 'multiracial',
  total: 'all',
};

// Normalize IPUMS/Census GEOID to 5-digit FIPS (e.g., "0500000US31055" → "31055")
function normalizeToFips(code: string): string {
  if (/^\d{5}$/.test(code)) return code;
  const m = code.match(/US(\d{5})$/);
  if (m) return m[1];
  const tail = code.slice(-5);
  if (/^\d{5}$/.test(tail)) return tail;
  return code;
}

const COUNTY_ROWS: IndicatorRow[] = (countyAllraceData as unknown as RawCountyRow[]).map((r) => ({
  indicator_id: r.indicator_id,
  domain: r.domain,
  geography_id: normalizeToFips(r.geo_code_long),
  race_group: RACETH_TO_GROUP[r.raceth] ?? r.raceth,
  race_code: r.raceth,
  race_label: r.raceth_label,
  value: r.value,
  year: parseInt(r.year, 10) || 0,
  label: r.indicator,
  vintage: r.vintage,
  geography_level: r.geo_type,
  unit: inferMeasureUnit(r.measure),
}));

// Suppressed rows are passed through with the flag intact (not dropped
// server-side) so the client can render them distinctly from a true gap
// instead of the two being indistinguishable by the time they'd reach it.
const CITY_ROWS: IndicatorRow[] = (cityData as unknown as RawCityRow[])
  .map((r) => ({
    indicator_id: r.indicator_id,
    domain: r.domain,
    geography_id: r.geography_id,
    race_group: RACETH_TO_GROUP[r.race_group] ?? r.race_group,
    race_code: r.race_group,
    race_label: r.raceth_label,
    value: r.value,
    year: r.year,
    label: r.label,
    geography_level: r.geography_level,
    suppressed: r.suppressed,
    unit: inferMeasureUnit(r.unit),
  }));

const ALL_ROWS: IndicatorRow[] = [...COUNTY_ROWS, ...CITY_ROWS];

// Build geography name lookup: seed from geo_crosswalk.json, then override with
// GEO_NAME from the county data (which already has "Douglas County, NE" format),
// then add city names.
type CrosswalkEntry = { geography_id: string; geography_type: string; name: string };
const GEO_NAMES: Record<string, string> = {};
for (const entry of geoCrosswalkData as unknown as CrosswalkEntry[]) {
  if (entry.geography_type === 'county') {
    GEO_NAMES[entry.geography_id] = `${entry.name}, NE`;
  } else {
    GEO_NAMES[entry.geography_id] = entry.name;
  }
}
for (const r of countyAllraceData as unknown as RawCountyRow[]) {
  if (r.geo_code_long && r.GEO_NAME) {
    GEO_NAMES[normalizeToFips(r.geo_code_long)] = r.GEO_NAME;
  }
}
for (const r of cityData as unknown as RawCityRow[]) {
  if (r.geography_id && r.geography_name) {
    GEO_NAMES[r.geography_id] = `${r.geography_name} (City)`;
  }
}

const compareDatasetLd = datasetJsonLd({
  name: 'Nebraska Geographic Equity Comparison — Side-by-Side Race Data',
  description:
    'Side-by-side racial equity comparison for Nebraska counties, cities, and ZIP codes: health, economic, education, and housing disparities by race group.',
  url: 'https://neequityatlas.com/analyze/compare',
  keywords: [
    'Nebraska geography equity comparison',
    'Nebraska county equity comparison',
    'compare Nebraska race data',
    'racial disparities comparison Nebraska',
    'Nebraska equity side-by-side',
  ],
});

const compareBreadcrumbLd = breadcrumbJsonLd([
  { name: 'Home', url: 'https://neequityatlas.com' },
  { name: 'Analyze', url: 'https://neequityatlas.com/analyze' },
  { name: 'Compare Geographies', url: 'https://neequityatlas.com/analyze/compare' },
]);

export default function ComparePage() {
  return (
    <main>
      <JsonLd data={compareDatasetLd} />
      <JsonLd data={compareBreadcrumbLd} />
      <Breadcrumb
        crumbs={[
          { label: 'Home', href: '/' },
          { label: 'Analyze', href: '/analyze' },
          { label: 'Compare' },
        ]}
      />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Compare Nebraska Geographies</h1>
          <p className="page-header__lead">
            Compare racial equity indicators across Nebraska counties and cities side-by-side by race and ethnicity.
          </p>
        </div>
      </header>
      <CompareClient data={ALL_ROWS} geoNames={GEO_NAMES} />
    </main>
  );
}
