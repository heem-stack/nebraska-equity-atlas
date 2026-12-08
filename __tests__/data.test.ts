import { getAllRaceRows, getGeoCrosswalk } from '../lib/data';
import type { GeoCrosswalkEntry } from '../lib/data';

test('getAllRaceRows returns non-empty IndicatorRow array', () => {
  const rows = getAllRaceRows();
  expect(rows.length).toBeGreaterThan(0);
  expect(rows[0]).toHaveProperty('indicator_id');
  expect(rows[0]).toHaveProperty('domain');
  expect(rows[0]).toHaveProperty('race_group');
});

test('getGeoCrosswalk returns ZCTA entries with required fields', () => {
  const entries = getGeoCrosswalk();
  expect(entries.length).toBeGreaterThan(0);
  const e = entries[0] as GeoCrosswalkEntry;
  expect(e).toHaveProperty('geography_id');
  expect(e).toHaveProperty('geography_type');
  expect(e).toHaveProperty('name');
});
