import homeStats from '@/public/data/home_stats.json';

type HeadlineIndicator = {
  indicator_id: string;
  black: number;
  white: number;
  rate_ratio: number;
};

function findInd(id: string): HeadlineIndicator | undefined {
  return (homeStats.headline_indicators as HeadlineIndicator[]).find(
    (ind) => ind.indicator_id === id,
  );
}

export default function StatTiles() {
  const poverty = findInd('acs_poverty_rate');
  const homeownership = findInd('acs_homeownership_rate');
  const income = findInd('acs_median_household_income');
  const unemployment = findInd('acs_unemployment_rate');

  const tiles = [
    poverty && {
      value: `${poverty.rate_ratio.toFixed(1)}×`,
      label: `Black Nebraskans are ${poverty.rate_ratio.toFixed(1)}× more likely to live in poverty than the statewide average`,
    },
    homeownership && {
      value: `${Math.round(homeownership.white - homeownership.black)}pp`,
      label: `${Math.round(homeownership.white - homeownership.black)}pp homeownership gap for Black Nebraskans vs statewide rate`,
    },
    income && {
      value: `${Math.round(income.rate_ratio * 100)}¢/$1`,
      label: `Black families earn ${Math.round(income.rate_ratio * 100)}¢/$1 compared to the Nebraska median`,
    },
    unemployment && {
      value: `${unemployment.rate_ratio.toFixed(1)}×`,
      label: `Black Nebraskans face ${unemployment.rate_ratio.toFixed(1)}× higher unemployment rates than the statewide average`,
    },
  ].filter(Boolean) as { value: string; label: string }[];

  const TILES = tiles;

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
