'use client';

import { useState } from 'react';
import { Check, ExternalLink } from 'lucide-react';
import { Icon } from '@/components/icon';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import { trendYearRange, formatYearRange } from '@/app/analyze/forecasting/year-range';

interface TrendRow {
  indicator_id: string;
  domain: string;
  geography_id: string;
  geography_level: string;
  race_group: string;
  race_code: string;
  race_label: string;
  value: number;
  vintage_year: number;
  year: number;
  label: string;
  unit: string;
}

interface Hp2030Benchmark {
  target: number;
  year: number;
  objective_id: string;
  description: string;
  direction: 'increase' | 'decrease';
  benchmark_type: string;
  applies_to: string;
  baseline_national: number | null;
  baseline_year: number;
  source_url: string;
}

interface Hp2030Data {
  _meta?: Record<string, unknown>;
  [key: string]: Hp2030Benchmark | Record<string, unknown> | undefined;
}

const RACE_COLORS: Record<string, string> = {
  black: '#1a3a5c',
  white: '#6b7280',
  hispanic: '#c2410c',
  asian: '#7c3aed',
  aian: '#0d6e3f',
  ne_state_avg: '#374151',
};

const RACE_LABELS: Record<string, string> = {
  black: 'Black',
  white: 'White',
  hispanic: 'Hispanic',
  asian: 'Asian',
  aian: 'AIAN',
  ne_state_avg: 'NE State Avg',
};

const INDICATOR_LABELS: Record<string, string> = {
  'trends.poverty_rate': 'Poverty Rate (%)',
  'trends.median_hh_income': 'Median Household Income ($)',
  'trends.homeownership_rate': 'Homeownership Rate (%)',
  'trends.bachelors_rate': "Bachelor's Degree Rate (%)",
  'trends.uninsured_rate': 'Uninsured Rate (%)',
};

const HP2030_TREND_MATCH: Record<string, string> = {
  'trends.poverty_rate': 'economics.acs_ne_poverty_rate_black_vs_white_2023',
  'trends.uninsured_rate': 'health.acs_ne_uninsured_black_vs_white_nh_2023',
  'trends.median_hh_income': 'economics.median_household_income_2023',
  'trends.homeownership_rate': 'economics.homeownership_2023',
  'trends.bachelors_rate': 'education.acs_ne_bachelors_or_higher_black_vs_white_nh_2023',
};

const DOMAIN_COLORS: Record<string, string> = {
  economics: '#1a4480',
  health: '#1b5e20',
  education: '#7c3aed',
  civic: '#b45309',
  social_justice: '#c2410c',
  infrastructure: '#0d6e3f',
  workforce: '#6b21a8',
};

function formatValue(value: number, unit: string): string {
  if (unit === 'percent') return `${value.toFixed(1)}%`;
  if (unit === 'dollars' || unit === 'usd') return `$${value.toLocaleString()}`;
  if (value > 1000) return `$${value.toLocaleString()}`;
  return value.toFixed(1);
}

function getProgressColor(pct: number, direction: string): string {
  if (direction === 'decrease') {
    if (pct <= 0) return '#1b5e20';
    if (pct <= 50) return '#f59e0b';
    return '#d54309';
  } else {
    if (pct >= 100) return '#1b5e20';
    if (pct >= 50) return '#f59e0b';
    return '#d54309';
  }
}

interface Props {
  trendsData: TrendRow[];
  hp2030Data: Hp2030Data;
}

export default function ForecastingClient({ trendsData, hp2030Data }: Props) {
  const [activeTab, setActiveTab] = useState<'trends' | 'targets'>('trends');
  const [selectedRaces, setSelectedRaces] = useState<string[]>(['black', 'white', 'hispanic', 'asian', 'aian']);

  const allRaces = ['black', 'white', 'hispanic', 'asian', 'aian', 'ne_state_avg'];

  // Group trend data by indicator
  const indicators = Array.from(new Set(trendsData.map((r) => r.indicator_id)));
  const years = Array.from(new Set(trendsData.map((r) => r.year))).sort();
  const yearRange = formatYearRange(trendYearRange(trendsData));

  function buildChartData(indicatorId: string) {
    return years.map((year) => {
      const point: Record<string, number | string> = { year: String(year) };
      for (const race of allRaces) {
        const row = trendsData.find((r) => r.indicator_id === indicatorId && r.year === year && r.race_group === race);
        if (row) point[race] = row.value;
      }
      return point;
    });
  }

  // Build HP2030 scorecard rows (excluding _meta)
  const benchmarkEntries = Object.entries(hp2030Data)
    .filter(([key]) => key !== '_meta')
    .map(([key, bench]) => ({ key, ...(bench as Hp2030Benchmark) }))
    .sort((a, b) => a.key.localeCompare(b.key));

  // Get current values for HP2030 from canonical data (last year of trends for matched indicators)
  function getCurrentValue(benchmarkKey: string): number | null {
    const trendId = Object.entries(HP2030_TREND_MATCH).find(([, bk]) => bk === benchmarkKey)?.[0];
    if (!trendId) return null;
    const rows = trendsData.filter((r) => r.indicator_id === trendId && r.race_group === 'black');
    if (!rows.length) return null;
    const latest = rows.reduce((a, b) => (a.year > b.year ? a : b));
    return latest.value;
  }

  function getProgressPct(current: number, target: number, direction: string): number {
    if (direction === 'decrease') {
      return Math.max(0, Math.min(100, ((current - target) / target) * 100));
    } else {
      return Math.max(0, Math.min(100, (current / target) * 100));
    }
  }

  const toggleRace = (race: string) => {
    setSelectedRaces((prev) =>
      prev.includes(race) ? prev.filter((r) => r !== race) : [...prev, race]
    );
  };

  return (
    <div className="container" style={{ padding: 'var(--space-6) var(--space-4)' }}>
      {/* Tab navigation */}
      <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '2rem', borderBottom: '2px solid #dfe1e2' }}>
        {(['trends', 'targets'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setActiveTab(tab)}
            style={{
              padding: '0.5rem 1.25rem',
              fontSize: '0.9rem',
              fontWeight: 600,
              border: 'none',
              borderBottom: activeTab === tab ? '3px solid #005ea2' : '3px solid transparent',
              background: 'none',
              cursor: 'pointer',
              color: activeTab === tab ? '#005ea2' : '#71767a',
              marginBottom: '-2px',
            }}
          >
            {tab === 'trends' ? <>Trends <span style={{ whiteSpace: 'nowrap' }}>({yearRange})</span></> : 'HP2030 Target Scorecard'}
          </button>
        ))}
      </div>

      {activeTab === 'trends' && (
        <div>
          {/* Race selector */}
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '1.5rem', alignItems: 'center' }}>
            <span style={{ fontSize: 12, color: '#71767a', marginRight: 4 }}>Show races:</span>
            {allRaces.map((race) => (
              <button
                key={race}
                type="button"
                onClick={() => toggleRace(race)}
                style={{
                  fontSize: 12,
                  padding: '3px 10px',
                  borderRadius: 20,
                  border: `2px solid ${RACE_COLORS[race] ?? '#71767a'}`,
                  background: selectedRaces.includes(race) ? (RACE_COLORS[race] ?? '#71767a') : '#fff',
                  color: selectedRaces.includes(race) ? '#fff' : (RACE_COLORS[race] ?? '#71767a'),
                  cursor: 'pointer',
                  fontWeight: 600,
                }}
              >
                {RACE_LABELS[race] ?? race}
              </button>
            ))}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 560px), 1fr))', gap: '2.5rem' }}>
            {indicators.map((indId) => {
              const chartData = buildChartData(indId);
              const label = INDICATOR_LABELS[indId] ?? indId;
              const unit = trendsData.find((r) => r.indicator_id === indId)?.unit ?? 'percent';
              return (
                <div key={indId} style={{ background: '#f8fafc', borderRadius: 8, padding: '1.25rem', border: '1px solid #dfe1e2', minWidth: 0 }}>
                  <h3 style={{ fontSize: '0.95rem', fontWeight: 700, marginBottom: '1rem', color: '#1a1a1a' }}>{label}</h3>
                  <ResponsiveContainer width="100%" height={260}>
                    <LineChart data={chartData} margin={{ top: 4, right: 16, left: 0, bottom: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e5eaf0" />
                      <XAxis dataKey="year" tick={{ fontSize: 11 }} />
                      <YAxis
                        tick={{ fontSize: 11 }}
                        tickFormatter={(v) => unit === 'dollars' || v > 1000 ? `$${(v / 1000).toFixed(0)}k` : `${v}%`}
                        width={48}
                      />
                      <Tooltip
                        formatter={(value: number) => [formatValue(value, unit), '']}
                        labelStyle={{ fontWeight: 700 }}
                        contentStyle={{ fontSize: 12 }}
                      />
                      <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 11 }} />
                      {selectedRaces.map((race) => (
                        <Line
                          key={race}
                          type="monotone"
                          dataKey={race}
                          name={RACE_LABELS[race] ?? race}
                          stroke={RACE_COLORS[race] ?? '#71767a'}
                          strokeWidth={race === 'black' ? 2.5 : 1.5}
                          dot={{ r: 3 }}
                          connectNulls
                        />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                  <p style={{ fontSize: 11, color: '#71767a', marginTop: '0.5rem' }}>
                    Source: ACS 5-Year Estimates, {yearRange}. Nebraska state-level data by race/ethnicity.
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {activeTab === 'targets' && (
        <div>
          <p style={{ fontSize: '0.9rem', color: '#3d4551', marginBottom: '1.5rem', maxWidth: 760 }}>
            Healthy People 2030 (HP2030) objectives and evidence-based benchmarks for key equity indicators in Nebraska.
            Progress is measured against the 2030 target, tracking racial equity gaps.
          </p>

          <div style={{ display: 'grid', gap: '1rem' }}>
            {benchmarkEntries.map(({ key, ...bench }) => {
              const domain = key.split('.')[0];
              const domainColor = DOMAIN_COLORS[domain] ?? '#1a4480';
              const currentValue = getCurrentValue(key);
              const pct = currentValue != null ? getProgressPct(currentValue, bench.target, bench.direction) : null;
              const metTarget = currentValue != null && (
                bench.direction === 'decrease' ? currentValue <= bench.target : currentValue >= bench.target
              );

              return (
                <div
                  key={key}
                  style={{
                    border: '1px solid #dfe1e2',
                    borderLeft: `4px solid ${domainColor}`,
                    borderRadius: 6,
                    padding: '1rem 1.25rem',
                    background: metTarget ? '#f0faf4' : '#fff',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.5rem' }}>
                    <div style={{ flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.4rem' }}>
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 700,
                            padding: '2px 8px',
                            borderRadius: 4,
                            background: domainColor,
                            color: '#fff',
                            textTransform: 'uppercase',
                            letterSpacing: '0.03em',
                          }}
                        >
                          {domain.replace(/_/g, ' ')}
                        </span>
                        <span style={{ fontSize: 11, color: '#71767a' }}>{bench.objective_id}</span>
                        {metTarget && (
                          <span style={{ fontSize: 11, fontWeight: 700, color: '#1b5e20', background: '#e6f4ea', padding: '2px 8px', borderRadius: 4 }}>
                            <Icon icon={Check} /> Target Met
                          </span>
                        )}
                      </div>
                      <p style={{ fontSize: '0.88rem', color: '#1a1a1a', margin: 0, lineHeight: 1.5 }}>
                        {bench.description}
                      </p>
                    </div>
                    <div style={{ textAlign: 'right', minWidth: 120 }}>
                      <div style={{ fontSize: '1.1rem', fontWeight: 700, color: '#1a4480' }}>
                        {bench.target.toLocaleString()}
                      </div>
                      <div style={{ fontSize: 11, color: '#71767a' }}>2030 target</div>
                      {currentValue != null && (
                        <div style={{ marginTop: 4 }}>
                          <div style={{ fontSize: '0.95rem', fontWeight: 600, color: metTarget ? '#1b5e20' : '#d54309' }}>
                            {currentValue.toLocaleString()} current
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                  {pct != null && !metTarget && (
                    <div style={{ marginTop: '0.75rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: '#71767a', marginBottom: 3 }}>
                        <span>Progress toward {bench.year} target ({bench.direction})</span>
                        <span>{pct.toFixed(0)}% gap remains</span>
                      </div>
                      <div style={{ background: '#e5eaf0', borderRadius: 4, height: 8, overflow: 'hidden' }}>
                        <div
                          style={{
                            height: '100%',
                            width: `${100 - Math.min(100, pct)}%`,
                            background: getProgressColor(pct, bench.direction),
                            borderRadius: 4,
                            transition: 'width 0.5s ease',
                          }}
                        />
                      </div>
                    </div>
                  )}
                  <div style={{ marginTop: '0.5rem' }}>
                    <a
                      href={bench.source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ fontSize: 11, color: '#005ea2', textDecoration: 'underline' }}
                    >
                      Source <Icon icon={ExternalLink} />
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
