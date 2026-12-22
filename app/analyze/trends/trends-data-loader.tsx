'use client';

import { useEffect, useState } from 'react';
import type { IndicatorRow } from '@/lib/types';
import TrendsClient from './trends-client';
import AnalyzeLoadStatus from '@/components/analyze-load-status';
import { fetchData } from '@/lib/fetch-data';

async function getJson<T>(file: string): Promise<T> {
  const res = await fetchData(`/data/${file}`);
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

let cached: Promise<IndicatorRow[]> | null = null;

function loadTrendsRows(): Promise<IndicatorRow[]> {
  if (!cached) {
    cached = Promise.all([
      getJson<IndicatorRow[]>('canonical_extended_allrace.json'),
      getJson<IndicatorRow[]>('canonical_trends_allrace.json'),
    ]).then(([base, trends]) => [...base, ...trends]);
    cached.catch(() => { cached = null; });
  }
  return cached;
}

const EMPTY: IndicatorRow[] = [];

export default function TrendsDataLoader() {
  const [rows, setRows] = useState<IndicatorRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    loadTrendsRows().then(
      (d) => { if (alive) setRows(d); },
      () => { if (alive) setFailed(true); },
    );
    return () => { alive = false; };
  }, [attempt]);

  return (
    <>
      <AnalyzeLoadStatus
        state={rows ? 'ready' : failed ? 'error' : 'loading'}
        onRetry={() => setAttempt((n) => n + 1)}
        loadingLabel="Loading Nebraska equity data…"
        errorLabel="Could not load the trend data."
      />
      <TrendsClient data={rows ?? EMPTY} />
    </>
  );
}
