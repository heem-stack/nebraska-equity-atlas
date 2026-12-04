'use client'

import { getDb } from './db';
import type { IndicatorRow, EquityGapRow } from './types';

// Task 4 verified: `canonical_extended` exists in iter.duckdb but has a DIFFERENT schema
// than assumed. It is a wide-format table (indicator_id, domain, black, white, vintage, ...)
// with no geography_id, race_group, or year columns. The pre-built JSON exports at
// public/data/ use geography_id='NE' (state-level), unpivot black/white to race_group rows,
// and extract year from the vintage string. These queries below will not work against the
// raw DuckDB table as written — they target the exported JSON files served from R2/public.

export async function queryByGeography(
  geoId: string,
  geoType: 'zcta' | 'tract' | 'city'
): Promise<IndicatorRow[]> {
  const conn = await getDb();
  const result = await conn.query(
    `SELECT indicator_id, domain, geography_id, race_group, value, year
     FROM canonical_extended
     WHERE geography_id = '${geoId}' AND geography_type = '${geoType}'`
  );
  return result.toArray().map((row: Record<string, unknown>) => ({
    indicator_id: String(row.indicator_id ?? ''),
    domain: String(row.domain ?? ''),
    geography_id: String(row.geography_id ?? ''),
    race_group: String(row.race_group ?? ''),
    value: row.value == null ? null : Number(row.value),
    year: Number(row.year ?? 0),
  }));
}

export async function queryByRaceGroup(raceGroup: string): Promise<IndicatorRow[]> {
  const conn = await getDb();
  const result = await conn.query(
    `SELECT indicator_id, domain, geography_id, race_group, value, year
     FROM canonical_extended
     WHERE race_group = '${raceGroup}'`
  );
  return result.toArray().map((row: Record<string, unknown>) => ({
    indicator_id: String(row.indicator_id ?? ''),
    domain: String(row.domain ?? ''),
    geography_id: String(row.geography_id ?? ''),
    race_group: String(row.race_group ?? ''),
    value: row.value == null ? null : Number(row.value),
    year: Number(row.year ?? 0),
  }));
}

export async function queryByDomain(domain: string): Promise<IndicatorRow[]> {
  const conn = await getDb();
  const result = await conn.query(
    `SELECT indicator_id, domain, geography_id, race_group, value, year
     FROM canonical_extended
     WHERE domain = '${domain}'`
  );
  return result.toArray().map((row: Record<string, unknown>) => ({
    indicator_id: String(row.indicator_id ?? ''),
    domain: String(row.domain ?? ''),
    geography_id: String(row.geography_id ?? ''),
    race_group: String(row.race_group ?? ''),
    value: row.value == null ? null : Number(row.value),
    year: Number(row.year ?? 0),
  }));
}

export async function queryEquityGapScore(geoId: string): Promise<EquityGapRow[]> {
  const conn = await getDb();
  const result = await conn.query(
    `SELECT
       w.indicator_id,
       COALESCE(w.value, 0) - COALESCE(b.value, 0) AS gap_score,
       w.value AS white_value,
       b.value AS black_value
     FROM canonical_extended w
     LEFT JOIN canonical_extended b
       ON w.indicator_id = b.indicator_id
       AND b.geography_id = '${geoId}'
       AND b.race_group = 'Black'
     WHERE w.geography_id = '${geoId}'
       AND w.race_group = 'White'`
  );
  return result.toArray().map((row: Record<string, unknown>) => ({
    indicator_id: String(row.indicator_id ?? ''),
    gap_score: Number(row.gap_score ?? 0),
    white_value: row.white_value == null ? null : Number(row.white_value),
    black_value: row.black_value == null ? null : Number(row.black_value),
  }));
}
