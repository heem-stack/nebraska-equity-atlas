import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import Breadcrumb from '@/components/breadcrumb';
import JsonLd, { breadcrumbJsonLd } from '@/components/json-ld';
import {
  MEASURES,
  RACE_LABELS,
  SITE_NAME,
  SITE_URL,
  analyzeHrefForDomain,
  formatMeasure,
  geoDescription,
  geoJsonLd,
  geoTitle,
  getAllGeos,
  getBreadcrumbs,
  getCell,
  getCitiesInCounty,
  getCounties,
  getCountyTable,
  getDataYear,
  getFindings,
  getGeoBySlug,
  getNeighborCounties,
  getPlaceTable,
  getRaceBasisCaptions,
  getSiteCounts,
  getStatewideTable,
  getZipTable,
  getZipsInCounty,
  isSmallGroup,
  mergedTopics,
  smallGroupFloor,
  visibleRows,
  POPULATION_MEASURE,
  type CityGeo,
  type CountyGeo,
  type RaceTable,
  type ShardTable,
  type TableRace,
  type ZipGeo,
} from '@/lib/seo-geo';

// Fully prerendered at build time from the geography shards in public/data. No runtime = 'edge' here on
// purpose: every slug is known up front (dynamicParams = false), so Cloudflare serves static HTML.
export const dynamic = 'force-static';
export const dynamicParams = false;

interface Props {
  params: { slug: string };
}

export function generateStaticParams() {
  return getAllGeos().map((g) => ({ slug: g.slug }));
}

export function generateMetadata({ params }: Props): Metadata {
  const geo = getGeoBySlug(params.slug);
  if (!geo) return {};
  const title = geoTitle(geo);
  const description = geoDescription(geo);
  const url = `${SITE_URL}${geo.path}`;
  return {
    title,
    description,
    alternates: { canonical: geo.path },
    openGraph: { title, description, url, type: 'website', siteName: SITE_NAME, locale: 'en_US' },
    twitter: { card: 'summary_large_image', title, description },
  };
}

// R1: measure headings wrap (never one long line that forces sideways scrolling); only the numbers stay on one line.
const th: React.CSSProperties = { textAlign: 'left', padding: '0.5rem 0.75rem', borderBottom: '2px solid #1b1b1b', fontWeight: 700, whiteSpace: 'normal', overflowWrap: 'normal', wordBreak: 'normal', verticalAlign: 'bottom', minWidth: '6.5rem' };
const td: React.CSSProperties = { padding: '0.5rem 0.75rem', borderBottom: '1px solid #dfe1e2', textAlign: 'right', whiteSpace: 'nowrap' };
const tdLabel: React.CSSProperties = { ...td, textAlign: 'left', fontWeight: 600, whiteSpace: 'normal' };
const tableWrap: React.CSSProperties = { overflowX: 'auto', margin: '0.25rem 0 1.5rem' };
const tableStyle: React.CSSProperties = { borderCollapse: 'collapse', width: '100%', fontSize: '0.92rem' };
const tableTitle: React.CSSProperties = { fontWeight: 700, margin: '0.75rem 0 0.25rem' };
const noteStyle: React.CSSProperties = { color: '#3d4551', fontSize: '0.9rem', lineHeight: 1.6, maxWidth: '60rem' };
const listStyle: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: '0.25rem 1.5rem', listStyle: 'none', padding: 0 };

type Level = 'county' | 'place' | 'zip';

// Page-level CSS for the race tables and link lists (a server component, so a plain <style>, no client JS).
//  .rd-hint   : a visible "swipe sideways" cue, only where the 825 px table can overflow (hidden on wide screens).
//  .rd-scroll : the scroll region is a keyboard stop with a visible focus ring; the Race group column stays in view.
//  .geo-links : link targets of at least 24 px (WCAG 2.5.8) in the link lists.
const PAGE_CSS = [
  '.rd-hint { display: none; margin: 0 0 0.25rem; font-size: 0.85rem; color: #3d4551; }',
  '@media (max-width: 880px) { .rd-hint { display: block; } }',
  '.rd-scroll:focus-visible { outline: 3px solid #005EA2; outline-offset: 2px; }',
  '.rd-scroll th:first-child { position: sticky; left: 0; z-index: 1; background: #ffffff; box-shadow: 1px 0 0 #dfe1e2; }',
  '.geo-links a { display: inline-block; min-height: 24px; padding: 0.15rem 0; line-height: 1.5; }',
].join('\n');

const DAGGER_LABEL = 'small group, interpret with caution';

// The title is a paragraph OUTSIDE the scrolling table and names it (aria-labelledby): inside an 825 px-wide <caption> it
// scrolled away and was clipped at 375 px.
function RaceDataTable({ id, caption, table, level }: { id: string; caption: string; table: RaceTable; level: Level }) {
  const titleId = `${id}-title`;
  return (
    <div>
      <p id={titleId} style={tableTitle}>{caption}</p>
      <p className="rd-hint">Swipe or scroll sideways to see every column.</p>
      <div className="rd-scroll" role="region" tabIndex={0} aria-labelledby={titleId} style={tableWrap}>
        <table style={tableStyle} aria-labelledby={titleId}>
          <thead>
            <tr>
              <th scope="col" style={th}>Race group</th>
              {MEASURES.map((m) => (
                <th key={m.id} scope="col" style={{ ...th, textAlign: 'right' }}>{m.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleRows(table).map((race) => (
              <tr key={race}>
                <th scope="row" style={tdLabel}>{RACE_LABELS[race]}</th>
                {MEASURES.map((m) => {
                  const shown = formatMeasure(m, getCell(table, m, race));
                  const flag = m.id !== POPULATION_MEASURE.id && shown !== '—' && isSmallGroup(table, race, level);
                  return (
                    <td key={m.id} style={td}>
                      {shown}
                      {flag && <sup aria-label={DAGGER_LABEL} title={DAGGER_LABEL}>†</sup>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function hasSmallGroup(table: RaceTable, level: Level): boolean {
  return visibleRows(table).some((race: TableRace) => isSmallGroup(table, race, level));
}

// Only printed when a dagger appears in a table above it.
function SmallGroupNote({ level }: { level: Level }) {
  return (
    <p style={noteStyle}>
      † This group has fewer than {smallGroupFloor(level).toLocaleString('en-US')} residents here, so its estimates have a wide margin
      of error. Read them as a rough guide, not a precise figure.
    </p>
  );
}

const basisStyle: React.CSSProperties = {
  padding: '0.5rem 1rem',
  fontSize: '0.8rem',
  color: '#565C65',
  backgroundColor: '#F9F9F9',
  border: '1px solid #DFE1E2',
  lineHeight: 1.5,
  maxWidth: '60rem',
};

// The registry's race-and-ethnicity basis, printed ONCE per page wherever a race table or a written race comparison is shown:
// directly under the findings when there are any, otherwise directly above the first race table.
function RaceBasisNote() {
  return (
    <>
      {getRaceBasisCaptions().map((c) => (
        <p key={c.code} style={basisStyle}>
          <strong>Race and ethnicity basis:</strong> {c.caption}
        </p>
      ))}
    </>
  );
}

function FindingsList({ findings }: { findings: { text: string }[] }) {
  if (findings.length === 0) return null;
  return (
    <>
      <ul style={{ ...noteStyle, paddingLeft: '1.25rem' }}>
        {findings.map((f) => (
          <li key={f.text}>{f.text}</li>
        ))}
      </ul>
      <RaceBasisNote />
    </>
  );
}

function SourceNote({ placeNoun, span, zip }: { placeNoun: string; span: string; zip?: boolean }) {
  return (
    <p style={noteStyle}>
      A dash (—) means the estimate is not available or was withheld: groups with fewer than 100 residents in this {placeNoun} are
      not shown because their estimates are unreliable, and rates of exactly 0% or 100% are withheld for the same reason.
      {zip && ' ZIP code estimates are less precise than county or state figures because small areas have fewer survey responses.'}{' '}
      Source: U.S. Census Bureau, American Community Survey 5-year estimates, {span}. Read{' '}
      <Link href="/help">how the data works</Link> and the <Link href="/methodology">methodology</Link> before comparing small
      groups.
    </p>
  );
}

// What the Atlas holds for this place, counted from its own race-level shard (published values only) and the registry.
// /results also merges older source files that have no per-place race shard, so its total is higher: this block says so
// instead of presenting the shard count as the whole inventory, and lists topics the way /results does (Housing and
// Infrastructure together).
function DataAvailability({ name, st, resultsHref }: { name: string; st: ShardTable; resultsHref: string }) {
  if (st.indicatorCount === 0) return null;
  const site = getSiteCounts();
  const n = (v: number) => v.toLocaleString('en-US');
  const topics = mergedTopics(st.domains);
  return (
    <section aria-label={`Data available for ${name}`} style={{ marginTop: '1.5rem' }}>
      <h2>Data available for {name}</h2>
      <p style={noteStyle}>
        The {SITE_NAME} has {n(st.indicatorCount)} indicators with race-level values for {name} ({n(st.dataPoints)} data points)
        across {topics.length} topics, out of {n(site.indicators)} indicators statewide. The results page also draws on additional
        data sources, so <Link href={resultsHref}>it lists more indicators for {name}</Link> than the topics below count.
      </p>
      <ul className="geo-links" style={listStyle}>
        {topics.map((d) => {
          const href = analyzeHrefForDomain(d.slug);
          return (
            <li key={d.slug}>
              {href ? <Link href={href}>{d.label}</Link> : d.label} ({n(d.indicators)})
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ExploreLinks({ resultsHref, place }: { resultsHref: string; place: string }) {
  const links: { href: string; label: string }[] = [
    { href: resultsHref, label: `Full indicator results for ${place}` },
    { href: '/analyze/economics', label: 'Analyze economic gaps by race' },
    { href: '/analyze/health', label: 'Analyze health disparities by race' },
    { href: '/analyze/education', label: 'Analyze education gaps by race' },
    { href: '/analyze/housing', label: 'Analyze housing gaps by race' },
    { href: '/analyze/compare', label: 'Compare places side by side' },
    { href: '/downloads', label: 'Download the data (CSV and JSON)' },
    { href: '/methodology', label: 'Methodology and sources' },
  ];
  return (
    <section aria-label="Explore more data" style={{ marginTop: '2rem' }}>
      <h2>Explore more for {place}</h2>
      <ul className="geo-links" style={{ lineHeight: 1.9, paddingLeft: '1.25rem' }}>
        {links.map((l) => (
          <li key={l.href}><Link href={l.href}>{l.label}</Link></li>
        ))}
      </ul>
    </section>
  );
}

function PageHeader({ fullName, lead }: { fullName: string; lead: string }) {
  return (
    <header className="page-header">
      <div className="page-header__inner">
        <h1>{fullName}: Race &amp; Equity Data</h1>
        <p className="page-header__lead">{lead}</p>
      </div>
    </header>
  );
}

function populationOf(table: RaceTable): number | null {
  return getCell(table, POPULATION_MEASURE, 'all');
}

function CountyView({ geo }: { geo: CountyGeo }) {
  const st = getCountyTable(geo.fips);
  const table = st.table;
  const statewide = getStatewideTable().table;
  const year = getDataYear();
  const span = `${year - 4}–${year}`;
  const findings = getFindings(geo.name, table, 'county');
  const cities = getCitiesInCounty(geo.slug);
  const zips = getZipsInCounty(geo.slug);
  const neighbors = getNeighborCounties(geo.fips);
  const counties = getCounties();
  const i = counties.findIndex((c) => c.slug === geo.slug);
  const prev = i > 0 ? counties[i - 1] : null;
  const next = i < counties.length - 1 ? counties[i + 1] : null;
  const population = populationOf(table);

  return (
    <>
      <PageHeader
        fullName={geo.fullName}
        lead={`Poverty, income, employment, homeownership and education in ${geo.fullName}, broken out by race and ethnicity, from the ${SITE_NAME}.`}
      />

      <div className="container" style={{ paddingTop: '1.5rem', paddingBottom: '2rem' }}>
        <section aria-label={`About ${geo.fullName}`}>
          <h2>What the data shows for {geo.name}</h2>
          <p style={noteStyle}>
            {geo.fullName} is one of Nebraska&apos;s {counties.length} counties
            {population != null && <>, with an estimated population of {formatMeasure(POPULATION_MEASURE, population)}</>}. The {SITE_NAME}, a
            public data tool from PPRP Innovations in Omaha, reports how outcomes in {geo.name} differ across race and ethnicity
            groups, using American Community Survey (ACS) 5-year estimates for {span}.
          </p>
          <FindingsList findings={findings} />
          {neighbors.length > 0 && (
            <p style={noteStyle}>
              {geo.name} borders{' '}
              {neighbors.map((n, idx) => (
                <span key={n.slug}>
                  {idx > 0 && (idx === neighbors.length - 1 ? ', and ' : ', ')}
                  <Link href={n.path}>{n.name}</Link>
                </span>
              ))}
              . Compare how race and equity data differ across neighboring places.
            </p>
          )}
          {geo.disparityIndex != null ? (
            <p style={noteStyle}>
              <strong>Disparity Index:</strong> {geo.disparityIndex} out of 100
              {geo.medianRateRatio != null && <> (median rate ratio {geo.medianRateRatio.toFixed(2)}×)</>}. Higher scores mean larger
              gaps between race groups across the indicators measured for this county. This is the same score shown on the Atlas
              legislation map.
            </p>
          ) : (
            <p style={noteStyle}>
              A Disparity Index is not shown for {geo.name}: too few race groups here have published population counts of at least 100. The race-by-race table below still lists every value that is published.
            </p>
          )}
        </section>

        <section aria-label={`${geo.name} indicators by race`} style={{ marginTop: '1.5rem' }}>
          <h2>{geo.name} by race and ethnicity</h2>
          {findings.length === 0 && <RaceBasisNote />}
          <RaceDataTable id="geo-table" caption={`${geo.fullName}, ACS 5-year estimates ${span}`} table={table} level="county" />
          <h2>Nebraska statewide, for comparison</h2>
          <RaceDataTable id="statewide-table" caption={`Nebraska statewide, ACS 5-year estimates ${span}`} table={statewide} level="county" />
          {(hasSmallGroup(table, 'county') || hasSmallGroup(statewide, 'county')) && <SmallGroupNote level="county" />}
          <SourceNote placeNoun="county" span={span} />
        </section>

        {cities.length > 0 && (
          <section aria-label={`Cities in ${geo.fullName}`} style={{ marginTop: '1.5rem' }}>
            <h2>Cities and towns in {geo.name}</h2>
            <ul className="geo-links" style={listStyle}>
              {cities.map((c) => (
                <li key={c.slug}><Link href={c.path}>{c.name}</Link></li>
              ))}
            </ul>
          </section>
        )}

        {zips.length > 0 && (
          <section aria-label={`ZIP codes in ${geo.fullName}`} style={{ marginTop: '1.5rem' }}>
            <h2>ZIP codes in {geo.name} with race data</h2>
            <ul className="geo-links" style={listStyle}>
              {zips.map((z) => (
                <li key={z.slug}><Link href={z.path}>{z.zip}</Link></li>
              ))}
            </ul>
          </section>
        )}

        <DataAvailability name={geo.name} st={st} resultsHref={`/results?geo=${geo.fips}&geoType=county`} />

        <ExploreLinks resultsHref={`/results?geo=${geo.fips}&geoType=county`} place={geo.fullName} />

        <nav aria-label="Other Nebraska counties" className="geo-links" style={{ marginTop: '2rem', display: 'flex', gap: '1.5rem', flexWrap: 'wrap' }}>
          {prev && <Link href={prev.path}>&larr; {prev.name}</Link>}
          <Link href="/nebraska">All Nebraska counties, cities and ZIP codes</Link>
          {next && <Link href={next.path}>{next.name} &rarr;</Link>}
        </nav>
      </div>
    </>
  );
}

function CityView({ geo }: { geo: CityGeo }) {
  const st = getPlaceTable(geo.shardId);
  const table = st.table;
  const year = getDataYear();
  const span = `${year - 4}–${year}`;
  const findings = getFindings(geo.name, table, 'place');
  const population = populationOf(table);
  const siblings = geo.parentCountySlug ? getCitiesInCounty(geo.parentCountySlug).filter((c) => c.slug !== geo.slug).slice(0, 12) : [];
  const countyZips = geo.parentCountySlug ? getZipsInCounty(geo.parentCountySlug).slice(0, 12) : [];

  return (
    <>
      <PageHeader
        fullName={geo.fullName}
        lead={`Poverty, income, employment, homeownership and education in ${geo.fullName}, broken out by race and ethnicity, from the ${SITE_NAME}.`}
      />

      <div className="container" style={{ paddingTop: '1.5rem', paddingBottom: '2rem' }}>
        <section aria-label={`About ${geo.fullName}`}>
          <h2>What the data shows for {geo.name}</h2>
          <p style={noteStyle}>
            {geo.name}{' '}
            {geo.parentCountySlug && geo.parentCountyName ? (
              <>
                is in <Link href={`/nebraska/${geo.parentCountySlug}`}>{geo.parentCountyName}, Nebraska</Link>
              </>
            ) : (
              'is a place in Nebraska'
            )}
            {population != null && <>, with an estimated population of {formatMeasure(POPULATION_MEASURE, population)}</>}. The {SITE_NAME}, a
            public data tool from PPRP Innovations in Omaha, reports how outcomes in {geo.name} differ across race and ethnicity
            groups, using American Community Survey (ACS) 5-year estimates for {span}. Only race groups with at least 100
            residents here are shown.
          </p>
          <FindingsList findings={findings} />
        </section>

        <section aria-label={`${geo.name} indicators by race`} style={{ marginTop: '1.5rem' }}>
          <h2>{geo.name} by race and ethnicity</h2>
          {findings.length === 0 && <RaceBasisNote />}
          <RaceDataTable id="geo-table" caption={`${geo.fullName}, ACS 5-year estimates ${span}`} table={table} level="place" />
          {hasSmallGroup(table, 'place') && <SmallGroupNote level="place" />}
          <SourceNote placeNoun="place" span={span} />
        </section>

        {siblings.length > 0 && geo.parentCountyName && (
          <section aria-label={`Other places in ${geo.parentCountyName}`} style={{ marginTop: '1.5rem' }}>
            <h2>Other places in {geo.parentCountyName}</h2>
            <ul className="geo-links" style={listStyle}>
              {siblings.map((c) => (
                <li key={c.slug}><Link href={c.path}>{c.name}</Link></li>
              ))}
            </ul>
          </section>
        )}

        {countyZips.length > 0 && geo.parentCountyName && (
          <section aria-label={`ZIP codes in ${geo.parentCountyName}`} style={{ marginTop: '1.5rem' }}>
            <h2>ZIP codes in {geo.parentCountyName} with race data</h2>
            <ul className="geo-links" style={listStyle}>
              {countyZips.map((z) => (
                <li key={z.slug}><Link href={z.path}>{z.zip}</Link></li>
              ))}
            </ul>
          </section>
        )}

        <DataAvailability name={geo.name} st={st} resultsHref={`/results?geo=${geo.resultsGeoId}&geoType=city`} />

        <ExploreLinks resultsHref={`/results?geo=${geo.resultsGeoId}&geoType=city`} place={geo.fullName} />

        <nav aria-label="Other Nebraska places" className="geo-links" style={{ marginTop: '2rem', display: 'flex', gap: '1.5rem', flexWrap: 'wrap' }}>
          {geo.parentCountySlug && geo.parentCountyName && (
            <Link href={`/nebraska/${geo.parentCountySlug}`}>{geo.parentCountyName}, Nebraska</Link>
          )}
          <Link href="/nebraska">All Nebraska counties, cities and ZIP codes</Link>
        </nav>
      </div>
    </>
  );
}

function ZipView({ geo }: { geo: ZipGeo }) {
  const st = getZipTable(geo.zip);
  const table = st.table;
  const year = getDataYear();
  const span = `${year - 4}–${year}`;
  const findings = getFindings(geo.name, table, 'zip');
  const population = populationOf(table);
  const siblings = geo.countySlug ? getZipsInCounty(geo.countySlug).filter((z) => z.slug !== geo.slug).slice(0, 15) : [];
  const cities = geo.countySlug ? getCitiesInCounty(geo.countySlug).slice(0, 12) : [];

  return (
    <>
      <PageHeader
        fullName={geo.fullName}
        lead={`Poverty, income, employment, homeownership and education in ${geo.name}, broken out by race and ethnicity, from the ${SITE_NAME}.`}
      />

      <div className="container" style={{ paddingTop: '1.5rem', paddingBottom: '2rem' }}>
        <section aria-label={`About ${geo.fullName}`}>
          <h2>What the data shows for {geo.name}</h2>
          <p style={noteStyle}>
            {geo.name} is a ZIP Code Tabulation Area (ZCTA), the Census Bureau&apos;s approximation of a ZIP code
            {geo.countySlug && geo.countyName ? (
              <>
                , located mainly in <Link href={`/nebraska/${geo.countySlug}`}>{geo.countyName}, Nebraska</Link>
              </>
            ) : null}
            {population != null && <>, with an estimated population of {formatMeasure(POPULATION_MEASURE, population)}</>}. The {SITE_NAME}, a
            public data tool from PPRP Innovations in Omaha, reports how outcomes in {geo.name} differ across race and ethnicity
            groups using American Community Survey (ACS) 5-year estimates for {span}. Only race groups with at least 100 residents
            here are shown.
          </p>
          <FindingsList findings={findings} />
        </section>

        <section aria-label={`${geo.name} indicators by race`} style={{ marginTop: '1.5rem' }}>
          <h2>{geo.name} by race and ethnicity</h2>
          {findings.length === 0 && <RaceBasisNote />}
          <RaceDataTable id="geo-table" caption={`${geo.fullName}, ACS 5-year estimates ${span}`} table={table} level="zip" />
          {hasSmallGroup(table, 'zip') && <SmallGroupNote level="zip" />}
          <SourceNote placeNoun="ZIP area" span={span} zip />
        </section>

        {siblings.length > 0 && geo.countyName && (
          <section aria-label={`Other ZIP codes in ${geo.countyName}`} style={{ marginTop: '1.5rem' }}>
            <h2>Other ZIP codes in {geo.countyName}</h2>
            <ul className="geo-links" style={listStyle}>
              {siblings.map((z) => (
                <li key={z.slug}><Link href={z.path}>{z.zip}</Link></li>
              ))}
            </ul>
          </section>
        )}

        {cities.length > 0 && geo.countyName && (
          <section aria-label={`Places in ${geo.countyName}`} style={{ marginTop: '1.5rem' }}>
            <h2>Cities and towns in {geo.countyName}</h2>
            <ul className="geo-links" style={listStyle}>
              {cities.map((c) => (
                <li key={c.slug}><Link href={c.path}>{c.name}</Link></li>
              ))}
            </ul>
          </section>
        )}

        <DataAvailability name={geo.name} st={st} resultsHref={`/results?geo=${geo.zip}`} />

        <ExploreLinks resultsHref={`/results?geo=${geo.zip}`} place={geo.fullName} />

        <nav aria-label="Other Nebraska places" className="geo-links" style={{ marginTop: '2rem', display: 'flex', gap: '1.5rem', flexWrap: 'wrap' }}>
          {geo.countySlug && geo.countyName && <Link href={`/nebraska/${geo.countySlug}`}>{geo.countyName}, Nebraska</Link>}
          <Link href="/nebraska">All Nebraska counties, cities and ZIP codes</Link>
        </nav>
      </div>
    </>
  );
}

export default function NebraskaGeoPage({ params }: Props) {
  const geo = getGeoBySlug(params.slug);
  if (!geo) notFound();
  const trail = getBreadcrumbs(geo);
  const crumbs = trail.map((c) => ({ name: c.name, url: `${SITE_URL}${c.path}` }));
  return (
    <main id="main-content" className="tap-text" tabIndex={-1}>
      <style dangerouslySetInnerHTML={{ __html: PAGE_CSS }} />
      {geoJsonLd(geo).map((d, i) => (
        <JsonLd key={i} data={d} />
      ))}
      <JsonLd data={breadcrumbJsonLd(crumbs)} />
      <Breadcrumb
        crumbs={trail.map((c, i) => ({ label: c.name, ...(i < trail.length - 1 ? { href: c.path || '/' } : {}) }))}
      />
      {geo.kind === 'county' ? <CountyView geo={geo} /> : geo.kind === 'city' ? <CityView geo={geo} /> : <ZipView geo={geo} />}
    </main>
  );
}
