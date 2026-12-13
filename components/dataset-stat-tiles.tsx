import { BarChart2, Users, MapPin, Layers } from 'lucide-react';

interface DatasetStatTilesProps {
  totalIndicators: number;
  raceGroups: number;
  geoUnits: number;
  domains: number;
}

const TILE_ICONS = {
  indicators: BarChart2,
  raceGroups: Users,
  geoUnits: MapPin,
  domains: Layers,
} as const;

const TILES = [
  {
    key: 'indicators' as const,
    label: 'Equity Indicators',
    description: 'Race-disaggregated metrics tracked across Nebraska',
  },
  {
    key: 'raceGroups' as const,
    label: 'Race / Ethnicity Groups',
    description: 'Population groups tracked in every indicator',
  },
  {
    key: 'geoUnits' as const,
    label: 'Geographies Covered',
    description: 'Counties, cities, ZCTAs, and state-level units',
  },
  {
    key: 'domains' as const,
    label: 'Policy Domains',
    description: 'Topic areas from health to criminal justice',
  },
] as const;

export default function DatasetStatTiles({
  totalIndicators,
  raceGroups,
  geoUnits,
  domains,
}: DatasetStatTilesProps) {
  const values: Record<typeof TILES[number]['key'], number> = {
    indicators: totalIndicators,
    raceGroups,
    geoUnits,
    domains,
  };

  return (
    <section
      aria-label="Dataset summary statistics"
      style={{ marginBottom: '1.5rem' }}
    >
      <h2 className="usa-sr-only" style={{ position: 'absolute', left: '-9999px' }}>
        About this dataset
      </h2>
      <ul
        className="usa-card-group"
        style={{
          listStyle: 'none',
          padding: 0,
          margin: 0,
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          gap: '1rem',
        }}
        role="list"
      >
        {TILES.map((tile) => (
          <li
            key={tile.key}
            className="usa-card usa-card--flag"
            style={{
              background: '#fff',
              border: '1px solid #dfe1e2',
              borderTop: '4px solid #005EA2',
              borderRadius: '4px',
              padding: '1.25rem 1rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.25rem',
            }}
          >
            <div
              className="usa-card__header"
              style={{ padding: 0, marginBottom: '0.5rem' }}
              aria-hidden="true"
            >
              {(() => { const Icon = TILE_ICONS[tile.key]; return <Icon size={24} color="#005EA2" strokeWidth={1.75} />; })()}
            </div>
            <div
              className="usa-card__body"
              style={{ padding: 0 }}
            >
              <span
                style={{
                  display: 'block',
                  fontSize: '2.25rem',
                  fontWeight: 800,
                  color: '#005EA2',
                  lineHeight: 1,
                  marginBottom: '0.25rem',
                }}
              >
                {values[tile.key].toLocaleString()}
              </span>
              <span
                style={{
                  display: 'block',
                  fontSize: '0.9375rem',
                  fontWeight: 700,
                  color: '#1b1b1b',
                  marginBottom: '0.25rem',
                }}
              >
                {tile.label}
              </span>
              <span
                style={{
                  display: 'block',
                  fontSize: '0.8125rem',
                  color: '#565c65',
                  lineHeight: 1.4,
                }}
              >
                {tile.description}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
