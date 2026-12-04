import { readFileSync } from 'fs';
test('test_query_signatures_present', () => {
  const src = readFileSync('lib/queries.ts', 'utf8');
  expect(src).toContain('queryByGeography');
  expect(src).toContain('queryByRaceGroup');
  expect(src).toContain('queryByDomain');
  expect(src).toContain('queryEquityGapScore');
});
test('test_queries_is_client_only', () => {
  const src = readFileSync('lib/queries.ts', 'utf8');
  expect(src.startsWith("'use client'")).toBe(true);
});
test('test_indicator_row_fields', () => {
  const src = readFileSync('lib/types.ts', 'utf8');
  ['indicator_id', 'domain', 'geography_id', 'race_group', 'value', 'year',
   'IndicatorRow', 'EquityGapRow', 'gap_score', 'white_value', 'black_value'
  ].forEach(f => expect(src).toContain(f));
});
