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
  const poverty = findInd('economics.acs_ne_poverty_rate_black_vs_white_2023');
  const homeownership = findInd('economics.homeownership_2023');
  const income = findInd('economics.median_household_income_2023');
  const mortgage = findInd('economics.hmda_ne_2023_denial_rate_black_vs_white');

  const povertyVal = poverty ? `${poverty.rate_ratio.toFixed(1)}×` : '2.9×';
  const homeGap = homeownership
    ? `${Math.round(homeownership.white - homeownership.black)}pp`
    : '40pp';
  const incomeVal = income
    ? `${Math.round(income.rate_ratio * 100)}¢/$1`
    : '62¢/$1';
  const mortgageVal = mortgage ? `${mortgage.rate_ratio.toFixed(1)}×` : '1.9×';

  const TILES = [
    {
      value: povertyVal,
      label: `Black Nebraskans are ${povertyVal} more likely to live in poverty than white Nebraskans`,
    },
    {
      value: homeGap,
      label: `${homeGap} homeownership gap between Black and white Nebraskans`,
    },
    {
      value: incomeVal,
      label: `Black families earn ${incomeVal} compared to white Nebraska families`,
    },
    {
      value: mortgageVal,
      label: `Black applicants face ${mortgageVal} higher mortgage denial rates than white applicants`,
    },
  ];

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
