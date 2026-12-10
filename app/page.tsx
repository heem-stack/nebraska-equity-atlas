import { Suspense } from 'react';
import StatTiles from '@/components/stat-tiles';
import DatasetStatTiles from '@/components/dataset-stat-tiles';
import dynamic from 'next/dynamic';
import TopicPills from '@/components/topic-pills';
import RaceBarChart from '@/components/race-bar-chart';
import { getHomeStats } from '@/lib/data';

const ZipSearch = dynamic(() => import('@/components/zip-search'), { ssr: false });

export default function Home() {
  const stats = getHomeStats();

  return (
    <main>
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Nebraska Equity Atlas</h1>
          <p className="page-header__lead">
            Explore race and ethnicity equity data across Nebraska ZIP codes, cities, and counties.
            All data is publicly sourced from ACS, BLS, FBI UCR, HUD, and CDC.
          </p>
        </div>
      </header>

      <div className="container" style={{ paddingTop: '2rem', paddingBottom: '4rem' }}>
        {/* Dataset summary tiles: indicators, race groups, geographies, domains */}
        <DatasetStatTiles
          totalIndicators={stats.total_indicators}
          raceGroups={stats.race_groups ?? 7}
          geoUnits={stats.geo_units}
          domains={stats.domains}
        />

        {/* Equity-gap callout tiles */}
        <StatTiles />

        <section>
          <h2>Find equity data for your community</h2>
          <Suspense fallback={null}>
            <ZipSearch />
          </Suspense>
        </section>

        <div className="home-grid" style={{ marginTop: '3rem' }}>
          <section>
            <h2>Statewide snapshot</h2>
            <p style={{ color: '#3d4551', fontSize: '0.95rem' }}>
              Nebraska-wide indicators by race group. All values are state-level aggregates.
            </p>
            <RaceBarChart />
          </section>

          <section>
            <h2>Explore by topic</h2>
            <p style={{ color: '#3d4551', fontSize: '0.95rem' }}>
              Select a domain to filter indicators in the Search view.
            </p>
            <TopicPills />
          </section>
        </div>
      </div>
    </main>
  );
}
