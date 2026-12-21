import Link from 'next/link';
import { getCities, getCounties } from '@/lib/seo-geo';

// Server component: a crawlable block of plain links to the busiest county and city pages plus the
// full directory. Drop <NebraskaGeoLinks /> into any server-rendered page (for example the home page).
const POPULAR_COUNTY_SLUGS = [
  'douglas-county',
  'lancaster-county',
  'sarpy-county',
  'hall-county',
  'buffalo-county',
  'dodge-county',
  'madison-county',
  'scotts-bluff-county',
  'lincoln-county',
  'platte-county',
  'cass-county',
  'adams-county',
];

const POPULAR_CITY_SLUGS = [
  'omaha',
  'lincoln',
  'bellevue',
  'grand-island',
  'kearney',
  'fremont',
  'norfolk',
  'north-platte',
  'columbus',
  'scottsbluff',
  'south-sioux-city',
  'hastings',
];

export default function NebraskaGeoLinks({ heading = 'Browse Nebraska race and equity data by place' }: { heading?: string }) {
  const counties = getCounties();
  const cities = getCities();
  const countyLinks = POPULAR_COUNTY_SLUGS.map((s) => counties.find((c) => c.slug === s)).filter((c): c is NonNullable<typeof c> => !!c);
  const cityLinks = POPULAR_CITY_SLUGS.map((s) => cities.find((c) => c.slug === s)).filter((c): c is NonNullable<typeof c> => !!c);
  return (
    <section className="container" aria-label={heading} style={{ paddingTop: '2rem', paddingBottom: '2rem' }}>
      <h2 style={{ marginBottom: '0.75rem' }}>{heading}</h2>
      <p style={{ color: '#3d4551', fontSize: '0.95rem', lineHeight: 1.6, maxWidth: '60rem' }}>
        Every Nebraska county and many cities have their own page showing poverty, income, housing and education by race.
      </p>
      <h3 style={{ marginTop: '1rem' }}>Popular counties</h3>
      <ul style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 1.25rem', listStyle: 'none', padding: 0, margin: '0.5rem 0' }}>
        {countyLinks.map((c) => (
          <li key={c.slug}><Link href={c.path}>{c.name}</Link></li>
        ))}
      </ul>
      <h3 style={{ marginTop: '1rem' }}>Popular cities</h3>
      <ul style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 1.25rem', listStyle: 'none', padding: 0, margin: '0.5rem 0' }}>
        {cityLinks.map((c) => (
          <li key={c.slug}><Link href={c.path}>{c.name}</Link></li>
        ))}
      </ul>
      <p style={{ marginTop: '0.75rem' }}>
        <Link href="/nebraska">See all {counties.length} counties and {cities.length} cities</Link>
      </p>
    </section>
  );
}
