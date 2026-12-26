'use client';

import { useEffect, useState } from 'react';
import type { IndicatorRow } from '@/lib/types';
import AnalyzeClient, { type ZctaBwGap } from '@/components/analyze-client';
import AnalyzeLoadStatus from '@/components/analyze-load-status';
import { fetchData } from '@/lib/fetch-data';

type AllraceItem = { indicator_id: string; race_code: string; value: number };
type CanonicalItem = { indicator_id: string; domain?: string; label?: string; black?: number | null; white?: number | null; rate_ratio?: number | null };
type ToolDataMap = Record<string, { allrace: AllraceItem[]; canonical?: CanonicalItem[] }>;

interface Loaded {
  data: IndicatorRow[];
  countyData: IndicatorRow[];
  toolData: ToolDataMap;
  zctaGaps: Record<string, number>;
  zctaBwGap: Record<string, ZctaBwGap>;
}

const EMPTY: Loaded = { data: [], countyData: [], toolData: {}, zctaGaps: {}, zctaBwGap: {} };

async function getJson<T>(file: string): Promise<T> {
  const res = await fetchData(`/data/${file}`);
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

type CityRaw = { geo_id: string; geography_name: string; indicator_id: string; domain: string; year: number; raceth: string; value: number; source: string; suppressed?: boolean };
const RACETH_MAP: Record<string, string> = { '00': 'ne_state_avg', '01': 'white', '02': 'black', '03': 'hispanic', '04': 'asian', '05': 'aian', '06': 'nhpi', '07': 'multiracial' };

// Suppressed rows keep their flag so the UI can tell a suppressed cell from a true gap.
function cityRows(raw: CityRaw[]): IndicatorRow[] {
  return raw.map((r) => ({
    indicator_id: r.indicator_id,
    domain: r.domain,
    geography_id: r.geo_id,
    race_group: RACETH_MAP[r.raceth] ?? r.raceth,
    value: r.value,
    year: r.year,
    geography_level: 'city',
    suppressed: r.suppressed,
  } as IndicatorRow));
}

const cache: Record<string, Promise<Loaded> | undefined> = {};

function loadAnalyzeData(includeCities: boolean): Promise<Loaded> {
  const key = includeCities ? 'cities' : 'base';
  let cached = cache[key];
  if (!cached) {
    cached = Promise.all([
      getJson<IndicatorRow[]>('canonical_extended_allrace.json'),
      getJson<ToolDataMap>('analyze_tools_data.json'),
      getJson<{ zctas: Record<string, { percentile: number | null }> }>('zcta_black_population_concentration.json'),
      getJson<IndicatorRow[]>('geo_indicators_acs_allrace_county.json'),
      getJson<IndicatorRow[]>('geo_indicators_education_allrace_county.json'),
      getJson<IndicatorRow[]>('geo_indicators_health_allrace_county.json'),
      includeCities ? getJson<CityRaw[]>('geo_city_data.json') : Promise.resolve([] as CityRaw[]),
      // the Black vs White gap per ZIP is an addition to the ZIP tool: a failed load leaves the tool without that row, never without the page
      getJson<{ zctas: Record<string, ZctaBwGap> }>('zcta_black_white_gap.json').catch(() => ({ zctas: {} as Record<string, ZctaBwGap> })),
    ]).then(([data, toolData, conc, acs, edu, health, city, bw]) => ({
      data,
      toolData,
      // percentile of the ZIP's Black population share; 0 = none estimated, a ZIP with no estimate maps to 0 too (the card says "no estimate" for both)
      zctaGaps: Object.fromEntries(Object.entries(conc.zctas ?? {}).map(([z, v]) => [z, v?.percentile ?? 0])) as Record<string, number>,
      zctaBwGap: bw.zctas ?? {},
      countyData: [...acs, ...edu, ...health, ...cityRows(city)].filter((r) => r.geography_id !== 'NE'),
    }));
    cache[key] = cached;
    cached.catch(() => { cache[key] = undefined; });
  }
  return cached;
}

export default function AnalyzeDataLoader({ defaultDomain, includeCities = false }: { defaultDomain?: string; includeCities?: boolean }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    loadAnalyzeData(includeCities).then(
      (d) => { if (alive) setLoaded(d); },
      () => { if (alive) setFailed(true); },
    );
    return () => { alive = false; };
  }, [includeCities, attempt]);

  const d = loaded ?? EMPTY;
  return (
    <>
      <AnalyzeLoadStatus
        state={loaded ? 'ready' : failed ? 'error' : 'loading'}
        onRetry={() => setAttempt((n) => n + 1)}
        loadingLabel="Loading Nebraska equity data…"
        errorLabel="Could not load the equity data."
      />
      {/* the tools render (empty) while the files download so the page never shifts, but they must not run on the empty tables: R6-1 */}
      <AnalyzeClient data={d.data} countyData={d.countyData} toolData={d.toolData} zctaGaps={d.zctaGaps} zctaBwGap={d.zctaBwGap} defaultDomain={defaultDomain} dataStatus={loaded ? 'ready' : failed ? 'failed' : 'loading'} />
    </>
  );
}
