// @internal — NOT called by any page. Targets iter.duckdb schema (future).
'use client'

import { getDb } from './db';
import type { IndicatorRow, EquityGapRow } from './types';

// NOTE: canonical_extended in iter.duckdb is a wide-format table
// (indicator_id, domain, black, white, vintage, ...) with no geography_id,
// race_group, or year columns. These queries will not work against that table
// as written. The active data path is static JSON from public/data/.
// These functions are kept for future use once the DuckDB schema is aligned,
// but are NOT called by any page.

function escapeString(val: string): string {
  return val.replace(/'/g, "''");
}

export async function queryByGeography(
  geoId: string,
  geoType: 'zcta' | 'tract' | 'city'
): Promise<IndicatorRow[]> {
  const conn = await getDb();
  const result = await conn.query(
    `SELECT indicator_id, domain, geography_id, race_group, value, year
     FROM canonical_extended
     WHERE geography_id = '${escapeString(geoId)}' AND geography_type = '${escapeString(geoType)}'`
  );
  return result.toArray().map((row: Record<string, unknown>) => ({
    indicator_id: String(row.indicator_id ?? ''),
    domain: String(row.domain ?? ''),
    geography_id: String(row.geography_id ?? ''),
    race_group: String(row.race_group ?? ''),
    value: row.value == null ? null : Number(row.value),
    year: Number(row.year ?? 0),
  })) as unknown as IndicatorRow[];
}

export async function queryByRaceGroup(raceGroup: string): Promise<IndicatorRow[]> {
  const conn = await getDb();
  const result = await conn.query(
    `SELECT indicator_id, domain, geography_id, race_group, value, year
     FROM canonical_extended
     WHERE race_group = '${escapeString(raceGroup)}'`
  );
  return result.toArray().map((row: Record<string, unknown>) => ({
    indicator_id: String(row.indicator_id ?? ''),
    domain: String(row.domain ?? ''),
    geography_id: String(row.geography_id ?? ''),
    race_group: String(row.race_group ?? ''),
    value: row.value == null ? null : Number(row.value),
    year: Number(row.year ?? 0),
  })) as unknown as IndicatorRow[];
}

export async function queryByDomain(domain: string): Promise<IndicatorRow[]> {
  const conn = await getDb();
  const result = await conn.query(
    `SELECT indicator_id, domain, geography_id, race_group, value, year
     FROM canonical_extended
     WHERE domain = '${escapeString(domain)}'`
  );
  return result.toArray().map((row: Record<string, unknown>) => ({
    indicator_id: String(row.indicator_id ?? ''),
    domain: String(row.domain ?? ''),
    geography_id: String(row.geography_id ?? ''),
    race_group: String(row.race_group ?? ''),
    value: row.value == null ? null : Number(row.value),
    year: Number(row.year ?? 0),
  })) as unknown as IndicatorRow[];
}

export async function queryEquityGapScore(geoId: string): Promise<EquityGapRow[]> {
  const conn = await getDb();
  const safeGeoId = escapeString(geoId);
  const result = await conn.query(
    `SELECT
       w.indicator_id,
       COALESCE(w.value, 0) - COALESCE(b.value, 0) AS gap_score,
       w.value AS white_value,
       b.value AS black_value
     FROM canonical_extended w
     LEFT JOIN canonical_extended b
       ON w.indicator_id = b.indicator_id
       AND b.geography_id = '${safeGeoId}'
       AND b.race_group = 'Black'
     WHERE w.geography_id = '${safeGeoId}'
       AND w.race_group = 'White'`
  );
  return result.toArray().map((row: Record<string, unknown>) => ({
    indicator_id: String(row.indicator_id ?? ''),
    gap_score: Number(row.gap_score ?? 0),
    white_value: row.white_value == null ? null : Number(row.white_value),
    black_value: row.black_value == null ? null : Number(row.black_value),
  })) as unknown as EquityGapRow[];
}
