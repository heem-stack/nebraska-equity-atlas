'use client';

import { useEffect, useState } from 'react';
import type { IndicatorRow } from '@/lib/types';
import CompareClient from './compare-client';
import AnalyzeLoadStatus from '@/components/analyze-load-status';

type RawCountyRow = {
  indicator: string;
  indicator_id: string;
  year: string;
  raceth_label: string;
  geo_type: string;
  GEO_NAME: string;
  geo_code_long: string;
  raceth: string;
  measure: string;
  value: number | null;
  domain: string;
  vintage: string;
};

type RawCityRow = {
  indicator_id: string;
  domain: string;
  geography_id: string;
  geography_level: string;
  geography_name: string;
  race_group: string;
  value: number | null;
  year: number;
  unit: string;
  suppressed: boolean;
  source: string;
  label: string;
  raceth_label: string;
};

// Normalize the various raw unit/measure signals in THIS page's two data sources
// (geo_indicators_county_allrace.json's `measure` field, e.g. "poverty_rate_percent",
// and geo_indicators_city.json's `unit` field, e.g. "percent") to one short display
// unit so the compare UI can show "%", "$", etc. instead of a bare number.
// Deliberately not lib/canonical/units.ts's inferUnit(): that function's regexes
// (`/^p[a-z]+[A-Z]/`, `/^pct[_A-Z]/`, etc.) are tuned for results-client.tsx's
// coded measure prefixes and do not match this page's plain-English measure
// strings — e.g. inferUnit('poverty_rate_percent', 'acs5_2022.poverty_rate')
// falls through to its 'count' default instead of 'percent_0_100'. Reusing it
// here as-is would silently misclassify this page's percent/dollar indicators;
// extending it to also cover this convention is better done in that module,
// not worked around per-caller.
function inferMeasureUnit(measureOrUnit: string | undefined): string {
  if (!measureOrUnit) return '';
  const s = measureOrUnit.toLowerCase();
  if (s === 'dollars' || s.endsWith('_usd') || s.includes('income') || s.includes('value')) return '$';
  if (s === 'percent' || s.endsWith('_percent') || s.includes('rate') || s.includes('share')) return '%';
  return '';
}

const RACETH_TO_GROUP: Record<string, string> = {
  black: 'black',
  white: 'white',
  hispanic: 'hispanic',
  asian: 'asian',
  aian: 'aian',
  nhpi: 'nhpi',
  multi: 'multiracial',
  total: 'all',
};

// Normalize IPUMS/Census GEOID to 5-digit FIPS (e.g., "0500000US31055" → "31055")
function normalizeToFips(code: string): string {
  if (/^\d{5}$/.test(code)) return code;
  const m = code.match(/US(\d{5})$/);
  if (m) return m[1];
  const tail = code.slice(-5);
  if (/^\d{5}$/.test(tail)) return tail;
  return code;
}

type CrosswalkEntry = { geography_id: string; geography_type: string; name: string };

function buildCompareData(rawCounty: RawCountyRow[], rawCity: RawCityRow[], rawCrosswalk: CrosswalkEntry[]) {
  const COUNTY_ROWS: IndicatorRow[] = (rawCounty).map((r) => ({
    indicator_id: r.indicator_id,
    domain: r.domain,
    geography_id: normalizeToFips(r.geo_code_long),
    race_group: RACETH_TO_GROUP[r.raceth] ?? r.raceth,
    race_code: r.raceth,
    race_label: r.raceth_label,
    value: r.value,
    year: parseInt(r.year, 10) || 0,
    label: r.indicator,
    vintage: r.vintage,
    geography_level: r.geo_type,
    unit: inferMeasureUnit(r.measure),
  }));

  // Suppressed rows are passed through with the flag intact (not dropped
  // server-side) so the client can render them distinctly from a true gap
  // instead of the two being indistinguishable by the time they'd reach it.
  const CITY_ROWS: IndicatorRow[] = (rawCity)
    .map((r) => ({
      indicator_id: r.indicator_id,
      domain: r.domain,
      geography_id: r.geography_id,
      race_group: RACETH_TO_GROUP[r.race_group] ?? r.race_group,
      race_code: r.race_group,
      race_label: r.raceth_label,
      value: r.value,
      year: r.year,
      label: r.label,
      geography_level: r.geography_level,
      suppressed: r.suppressed,
      unit: inferMeasureUnit(r.unit),
    }));

  const ALL_ROWS: IndicatorRow[] = [...COUNTY_ROWS, ...CITY_ROWS];

  // Build geography name lookup: seed from geo_crosswalk.json, then override with
  // GEO_NAME from the county data (which already has "Douglas County, NE" format),
  // then add city names.
  const GEO_NAMES: Record<string, string> = {};
  for (const entry of rawCrosswalk) {
    if (entry.geography_type === 'county') {
      GEO_NAMES[entry.geography_id] = `${entry.name}, NE`;
    } else {
      GEO_NAMES[entry.geography_id] = entry.name;
    }
  }
  for (const r of rawCounty) {
    if (r.geo_code_long && r.GEO_NAME) {
      GEO_NAMES[normalizeToFips(r.geo_code_long)] = r.GEO_NAME;
    }
  }
  for (const r of rawCity) {
    if (r.geography_id && r.geography_name) {
      GEO_NAMES[r.geography_id] = `${r.geography_name} (City)`;
    }
  }
  return { rows: ALL_ROWS, geoNames: GEO_NAMES };
}

async function getJson<T>(file: string): Promise<T> {
  const res = await fetch(`/data/${file}`);
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

type Built = ReturnType<typeof buildCompareData>;
let cached: Promise<Built> | null = null;

function loadCompareData(): Promise<Built> {
  if (!cached) {
    cached = Promise.all([
      getJson<RawCountyRow[]>('geo_indicators_county_allrace.json'),
      getJson<RawCityRow[]>('geo_indicators_city.json'),
      getJson<CrosswalkEntry[]>('geo_crosswalk.json'),
    ]).then(([county, city, crosswalk]) => buildCompareData(county, city, crosswalk));
    cached.catch(() => { cached = null; });
  }
  return cached;
}

const EMPTY: Built = { rows: [], geoNames: {} };

export default function CompareDataLoader() {
  const [built, setBuilt] = useState<Built | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    loadCompareData().then(
      (d) => { if (alive) setBuilt(d); },
      () => { if (alive) setFailed(true); },
    );
    return () => { alive = false; };
  }, [attempt]);

  const d = built ?? EMPTY;
  return (
    <>
      <AnalyzeLoadStatus
        state={built ? 'ready' : failed ? 'error' : 'loading'}
        onRetry={() => setAttempt((n) => n + 1)}
        loadingLabel="Loading Nebraska equity data…"
        errorLabel="Could not load the comparison data."
      />
      <CompareClient data={d.rows} geoNames={d.geoNames} />
    </>
  );
}
