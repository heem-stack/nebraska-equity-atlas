import type { Metadata } from 'next';
import homeStatsJson from '@/public/data/home_stats.json';
import hp2030Json from '@/public/data/hp2030_benchmarks.json';
import geoDataJson from '@/public/data/geo_crosswalk.json';
import domainsMetaJson from '@/public/data/domains_meta.json';
import statewideSupplementJson from '@/public/data/cna_hp2030_statewide_supplement.json';
import Breadcrumb from '@/components/breadcrumb';
import CNAClient from '@/components/cna-client';
import type {
  HomeStats,
  HP2030Benchmarks,
  GeoEntry,
  DomainMeta,
  StatewideSupplements,
  CNAPageProps,
} from '@/components/cna-client';

export const metadata: Metadata = {
  title: 'Community Needs Assessment Builder — Nebraska Equity Atlas',
  description:
    'Build data-driven Community Health Needs Assessments (CHNA) for Nebraska communities. Use HP2030 benchmarks, racial equity indicators, BPRS priority scoring, PEARL screening, and logic model development — powered by real Nebraska data.',
  keywords: [
    'Nebraska community health needs assessment',
    'CHNA Nebraska',
    'Nebraska BPRS priority scoring',
    'Nebraska HP2030 benchmarks',
    'Nebraska health equity CNA',
    'community needs assessment racial equity Nebraska',
    'Nebraska public health needs assessment tool',
    'Nebraska community needs assessment by county',
    'Nebraska CHNA Douglas County',
    'Nebraska CHNA Lancaster County',
    'Nebraska community health needs Omaha',
    'Nebraska community health needs Lincoln',
    'Nebraska health needs assessment by ZIP code',
    'Nebraska equity health needs by geography',
    'Nebraska public health data community assessment',
  ],
  openGraph: {
    title: 'Community Needs Assessment Builder — Nebraska Equity Atlas',
    description:
      'Build data-driven CHNAs using Nebraska racial equity indicators, HP2030 benchmarks, and BPRS priority scoring.',
    type: 'website',
    url: 'https://neequityatlas.com/cna',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Community Needs Assessment Builder — Nebraska Equity Atlas',
    description: 'Build CHNAs with real Nebraska racial equity data and HP2030 benchmarks.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/cna',
  },
};

const HOME_STATS = homeStatsJson as unknown as HomeStats;
const HP2030 = hp2030Json as unknown as HP2030Benchmarks;
const GEO_DATA = geoDataJson as unknown as GeoEntry[];
const DOMAINS_META = domainsMetaJson as unknown as DomainMeta[];
const STATEWIDE_SUPPLEMENT = statewideSupplementJson as unknown as StatewideSupplements;

// counties and cities/places travel with the page (the state is added by the client); the 1,300 ZIP code areas and census tracts are loaded
// from geo_crosswalk.json by the client's search box on first use, which keeps the page about 150 KB lighter
const LEVEL_ORDER: Record<string, number> = { county: 0, place: 1 };

function buildGeoOptions(): GeoEntry[] {
  return GEO_DATA.filter((g) => g.geography_type in LEVEL_ORDER)
    .map((g) => ({ geography_id: g.geography_id, geography_type: g.geography_type, name: g.geography_type === 'zcta' ? `ZIP ${g.geography_id.slice(-5)}` : g.name, parent_county: g.parent_county, parent_cbsa: g.parent_cbsa }))
    .sort((a, b) => {
      if (a.geography_type !== b.geography_type) return LEVEL_ORDER[a.geography_type] - LEVEL_ORDER[b.geography_type];
      return a.name.localeCompare(b.name);
    });
}

export default function CNAPage() {
  const geoOptions = buildGeoOptions();

  const props: CNAPageProps = {
    homeStats: HOME_STATS,
    hp2030: HP2030,
    geoOptions,
    domainsMeta: DOMAINS_META,
    statewideSupplement: STATEWIDE_SUPPLEMENT,
  };

  return (
    <main id="main-content" className="tap-text" tabIndex={-1}>
      <Breadcrumb
        crumbs={[
          { label: 'Home', href: '/' },
          { label: 'Community Needs Assessment Builder' },
        ]}
      />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Community Needs Assessment Builder</h1>
          <p className="page-header__lead">
            Develop data-driven Community Health Needs Assessments (CHNA) using Nebraska racial
            equity indicators, Healthy People 2030 benchmarks, and evidence-based priority
            scoring. Follows BPRS, PEARL, and logic model methodology.
          </p>
        </div>
      </header>
      <CNAClient {...props} />
    </main>
  );
}
