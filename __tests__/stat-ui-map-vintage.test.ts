/**
 * stat-ui: the Search map's county layer reads acs5_2022.poverty_rate (ACS 2018-2022) from geo_indicators_county_allrace.json but never said so, while
 * every other page shows ACS 2020-2024 (Douglas County 11.0% on the map, 11.8% on /analyze and /results). The legend and tooltip now carry the rows' own vintage.
 */
import fs from 'fs';
import path from 'path';

const root = process.cwd();
it('the layer has one vintage and the map component prints it', () => {
  const rows = JSON.parse(fs.readFileSync(path.join(root, 'public/data/geo_indicators_county_allrace.json'), 'utf8')) as Array<{ indicator_id: string; raceth: string; value: number | null; vintage?: string }>;
  const used = rows.filter((r) => r.indicator_id === 'acs5_2022.poverty_rate' && r.raceth === 'total' && r.value != null);
  expect(used.length).toBe(93);
  const vintages = new Set(used.map((r) => r.vintage));
  expect(vintages.size).toBe(1);
  expect(Array.from(vintages)[0]).toMatch(/^\d{4}-\d{4}$/);
  const src = fs.readFileSync(path.join(root, 'components/nebraska-map.tsx'), 'utf8');
  expect(src).toMatch(/County Poverty Rate \(all\)\{povertyVintage/);
  expect(src).toMatch(/% poverty\$\{povertyVintage/);
});
