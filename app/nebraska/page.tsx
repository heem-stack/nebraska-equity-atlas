import type { Metadata } from 'next';
import Link from 'next/link';
import Breadcrumb from '@/components/breadcrumb';
import JsonLd, { breadcrumbJsonLd } from '@/components/json-ld';
import { SITE_NAME, SITE_URL, getCities, getCounties, getSiteCounts, getZips } from '@/lib/seo-geo';

export const dynamic = 'force-static';

const title = 'Nebraska Race & Equity Data by County, City and ZIP Code';

export function generateMetadata(): Metadata {
  const counties = getCounties().length;
  const cities = getCities().length;
  const zips = getZips().length;
  const description = `Browse race and equity data for all ${counties} Nebraska counties, ${cities} cities and ${zips} ZIP codes: poverty, income, housing and education by race. Free ${SITE_NAME} data.`;
  return {
    title,
    description,
    alternates: { canonical: '/nebraska' },
    openGraph: { title, description, url: `${SITE_URL}/nebraska`, type: 'website', siteName: SITE_NAME, locale: 'en_US' },
    twitter: { card: 'summary_large_image', title, description },
  };
}

export default function NebraskaDirectoryPage() {
  const counties = getCounties();
  const cities = getCities();
  const zips = getZips();
  const site = getSiteCounts();
  const collection = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: title,
    url: `${SITE_URL}/nebraska`,
    isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: SITE_URL },
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: counties.length + cities.length + zips.length,
      itemListElement: [...counties, ...cities, ...zips].map((g, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        name: g.fullName,
        url: `${SITE_URL}${g.path}`,
      })),
    },
  };
  return (
    <main id="main-content" tabIndex={-1}>
      <JsonLd data={collection} />
      <JsonLd data={breadcrumbJsonLd([{ name: 'Home', url: SITE_URL }, { name: 'Nebraska', url: `${SITE_URL}/nebraska` }])} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Nebraska' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Nebraska Race &amp; Equity Data by County, City and ZIP Code</h1>
          <p className="page-header__lead">
            The {SITE_NAME} shows how poverty, income, employment, housing and education differ by race and ethnicity.
            Choose a county, city or ZIP code below to see its numbers.
          </p>
        </div>
      </header>
      <div className="container" style={{ paddingTop: '1.5rem', paddingBottom: '2rem' }}>
        <p style={{ color: '#3d4551', fontSize: '0.95rem', lineHeight: 1.6, maxWidth: '60rem' }}>
          The {SITE_NAME} is a free public data tool from PPRP Innovations in Omaha, Nebraska, with{' '}
          {site.indicators.toLocaleString('en-US')} indicators across {site.topics} topics. Each page below summarizes
          American Community Survey estimates for one place; ZIP codes are listed only where there are enough residents in at least two race groups to report real numbers. To look up any other ZIP code or compare places, use{' '}
          <Link href="/search">search</Link> or the <Link href="/analyze/compare">compare tool</Link>.
        </p>

        <section aria-label="Nebraska counties" style={{ marginTop: '1.5rem' }}>
          <h2>All {counties.length} Nebraska counties</h2>
          <ul style={{ columnWidth: '13rem', columnGap: '1.5rem', listStyle: 'none', padding: 0, lineHeight: 1.9 }}>
            {counties.map((c) => (
              <li key={c.slug}><Link href={c.path}>{c.name}</Link></li>
            ))}
          </ul>
        </section>

        <section aria-label="Nebraska cities" style={{ marginTop: '1.5rem' }}>
          <h2>{cities.length} Nebraska cities and towns</h2>
          <ul style={{ columnWidth: '13rem', columnGap: '1.5rem', listStyle: 'none', padding: 0, lineHeight: 1.9 }}>
            {cities.map((c) => (
              <li key={c.slug}><Link href={c.path}>{c.name}</Link></li>
            ))}
          </ul>
        </section>
        <section aria-label="Nebraska ZIP codes" style={{ marginTop: '1.5rem' }}>
          <h2>{zips.length} ZIP codes with race-level data</h2>
          <ul style={{ columnWidth: '8rem', columnGap: '1.5rem', listStyle: 'none', padding: 0, lineHeight: 1.9 }}>
            {zips.map((z) => (
              <li key={z.slug}><Link href={z.path}>{z.zip}</Link></li>
            ))}
          </ul>
        </section>
      </div>
    </main>
  );
}
