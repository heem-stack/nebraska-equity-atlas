const TILES = [
  { value: '3.2×', label: 'Black Nebraskans are 3.2× more likely to be incarcerated than white Nebraskans' },
  { value: '25pp', label: '25 percentage-point homeownership gap between Black and white residents' },
  { value: '$29K', label: 'Median household income gap between Black and white Nebraska families' },
  { value: '2.3×', label: 'Black infant mortality rate is 2.3× higher than the state average' },
];

export default function StatTiles() {
  return (
    <div className="stat-tiles">
      {TILES.map((t) => (
        <div key={t.value} className="stat-tile">
          <div className="stat-tile__value">{t.value}</div>
          <div className="stat-tile__label">{t.label}</div>
        </div>
      ))}
    </div>
  );
}
