'use client';

/**
 * Loads what the compare page needs to OFFER choices, then hands the rows of each chosen geography to CompareClient one
 * shard at a time (lib/compare-data.ts loadGeoRows). Four small files up front, none of them row data:
 *   /data/geo_shards/index.json   which geographies have a shard      (~67 KB gzip)
 *   /data/geo_crosswalk.json      their names                         (~19 KB gzip)
 *   /data/downloads_meta.json     which indicators have shard rows    (~64 KB gzip)
 *   /data/indicator_registry.json labels, units, race basis           (~104 KB gzip, shared with the rest of the site)
 * Before this rewire the page fetched geo_indicators_county_allrace.json + geo_indicators_city.json whole (5 domains,
 * ~10 indicators, counties and cities only).
 */
import { useEffect, useMemo, useState } from 'react';
import CompareClient from './compare-client';
import AnalyzeLoadStatus from '@/components/analyze-load-status';
import { fetchData } from '@/lib/fetch-data';
import { loadIndicatorRegistry, type Registry } from '@/lib/indicator-registry';
import { buildCatalog, buildCompareGeos, loadGeoRows, type CrosswalkEntryLike, type DownloadsIndicatorLike, type ShardIndexLike } from '@/lib/compare-data';

async function getJson<T>(file: string): Promise<T> {
  const res = await fetchData(`/data/${file}`);
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

type Meta = { index: ShardIndexLike; crosswalk: CrosswalkEntryLike[]; downloads: DownloadsIndicatorLike[]; registry: Registry };
let cached: Promise<Meta> | null = null;

function loadMeta(): Promise<Meta> {
  if (!cached) {
    cached = Promise.all([
      getJson<ShardIndexLike>('geo_shards/index.json'),
      getJson<CrosswalkEntryLike[]>('geo_crosswalk.json'),
      getJson<{ indicators: DownloadsIndicatorLike[] }>('downloads_meta.json'),
      loadIndicatorRegistry(),
    ]).then(([index, crosswalk, dl, registry]) => ({ index, crosswalk, downloads: dl.indicators, registry }));
    cached.catch(() => { cached = null; });
  }
  return cached;
}

export default function CompareDataLoader() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    loadMeta().then(
      (m) => { if (alive) setMeta(m); },
      () => { if (alive) setFailed(true); },
    );
    return () => { alive = false; };
  }, [attempt]);

  const geos = useMemo(() => (meta ? buildCompareGeos(meta.index, meta.crosswalk) : undefined), [meta]);
  const catalog = useMemo(() => (meta ? buildCatalog(meta.registry, meta.downloads) : null), [meta]);

  return (
    <>
      <AnalyzeLoadStatus
        state={meta ? 'ready' : failed ? 'error' : 'loading'}
        onRetry={() => setAttempt((n) => n + 1)}
        loadingLabel="Loading Nebraska equity data…"
        errorLabel="Could not load the comparison data."
      />
      <CompareClient
        geos={geos}
        catalog={catalog?.entries}
        legacyOnly={catalog?.legacyOnly ?? 0}
        unavailable={catalog?.unavailable}
        pooledAreaOnly={catalog?.pooledAreaOnly}
        loadGeo={loadGeoRows}
      />
    </>
  );
}
