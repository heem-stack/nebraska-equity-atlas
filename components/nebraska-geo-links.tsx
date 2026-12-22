import Link from 'next/link';

// Edge-safe twin of app/nebraska/_components/geo-links.tsx: static link lists only, no data reads.
// lib/seo-geo.ts uses node:fs / node:child_process, which cannot be bundled into an edge-runtime
// page such as the home page, so the home page cannot import that component directly.
// Slugs match the /nebraska/[slug] pages generated from lib/seo-geo.ts.
const COUNTIES: Array<[string, string]> = [
  ['douglas-county', 'Douglas County'],
  ['lancaster-county', 'Lancaster County'],
  ['sarpy-county', 'Sarpy County'],
  ['hall-county', 'Hall County'],
  ['buffalo-county', 'Buffalo County'],
  ['dodge-county', 'Dodge County'],
  ['madison-county', 'Madison County'],
  ['scotts-bluff-county', 'Scotts Bluff County'],
  ['lincoln-county', 'Lincoln County'],
  ['platte-county', 'Platte County'],
  ['cass-county', 'Cass County'],
  ['adams-county', 'Adams County'],
];

const CITIES: Array<[string, string]> = [
  ['omaha', 'Omaha'],
  ['lincoln', 'Lincoln'],
  ['bellevue', 'Bellevue'],
  ['grand-island', 'Grand Island'],
  ['kearney', 'Kearney'],
  ['fremont', 'Fremont'],
  ['norfolk', 'Norfolk'],
  ['north-platte', 'North Platte'],
  ['columbus', 'Columbus'],
  ['scottsbluff', 'Scottsbluff'],
  ['south-sioux-city', 'South Sioux City'],
  ['hastings', 'Hastings'],
];

const listStyle = { display: 'flex', flexWrap: 'wrap', gap: '0.5rem 1.25rem', listStyle: 'none', padding: 0, margin: '0.5rem 0' } as const;

export default function NebraskaGeoLinksStatic({ heading = 'Browse Nebraska race and equity data by place' }: { heading?: string }) {
  return (
    <section className="container" aria-label={heading} style={{ paddingTop: '2rem', paddingBottom: '2rem' }}>
      <h2 style={{ marginBottom: '0.75rem' }}>{heading}</h2>
      <p style={{ color: '#3d4551', fontSize: '0.95rem', lineHeight: 1.6, maxWidth: '60rem' }}>
        Every Nebraska county and many cities have their own page showing poverty, income, housing and education by race.
      </p>
      <h3 style={{ marginTop: '1rem' }}>Popular counties</h3>
      <ul className="tap-links" style={listStyle}>
        {COUNTIES.map(([slug, name]) => (
          <li key={slug}><Link href={`/nebraska/${slug}`}>{name}</Link></li>
        ))}
      </ul>
      <h3 style={{ marginTop: '1rem' }}>Popular cities</h3>
      <ul className="tap-links" style={listStyle}>
        {CITIES.map(([slug, name]) => (
          <li key={slug}><Link href={`/nebraska/${slug}`}>{name}</Link></li>
        ))}
      </ul>
      <p className="tap-links" style={{ marginTop: '0.75rem' }}>
        <Link href="/nebraska">See all counties and cities</Link>
      </p>
    </section>
  );
}
