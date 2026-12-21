/**
 * GEO_LEVEL_MISMATCH (scripts/data-quality/geo-level-scan.mjs): a row's declared level (geo_type / geography_level), its name and its legacy 17-digit code must agree.
 * Legacy convention: geo_type/code prefix 02 state, 04 county, 05 county subdivision, 07 city.
 */
import path from 'path';
import { execFileSync } from 'child_process';

const ROOT = path.resolve(__dirname, '..');
const run = (rows: Array<Record<string, unknown>>): Array<string | null> => {
  const code = `import('./scripts/data-quality/geo-level-scan.mjs').then((m) => console.log(JSON.stringify(${JSON.stringify(rows)}.map((r) => m.levelMismatch(r)))))`;
  return JSON.parse(execFileSync(process.execPath, ['-e', code], { cwd: ROOT, encoding: 'utf8' }));
};

describe('GEO_LEVEL_MISMATCH', () => {
  test('the observed defect is caught: county name + county code declared as county subdivision', () => {
    const [m] = run([{ geo_type: '5', GEO_NAME: 'Douglas County', geo_code_long: '05000000000031055' }]);
    expect(m).toMatch(/declared cousub but name says county/);
  });
  test('the corrected row passes', () => {
    expect(run([{ geo_type: '04', GEO_NAME: 'Douglas County', geo_code_long: '04000000000031055' }])).toEqual([null]);
  });
  test('tract names contain "County" but are tracts; modern geography_level words are accepted', () => {
    expect(run([
      { geography_level: 'tract', geography_name: 'Census Tract 9559, Cherry County, Nebraska', geography_id: '31031955900' },
      { geography_level: 'county', geography_name: 'Adams County', geography_id: '31001' },
      { geography_level: 'place', geography_name: 'Omaha city', geography_id: 'City:Omaha' },
    ])).toEqual([null, null, null]);
  });
  test('a county-proxy row filed under a city is intentional, not a mismatch', () => {
    expect(run([{ geo_type: 'city', GEO_NAME: 'Douglas County, NE', geo_code_long: 'City:Omaha', is_proxy: true, proxy_source: 'county_31055' }])).toEqual([null]);
  });
  test('a ZIP-code name on a county-declared row and a county code on a place-declared row are mismatches', () => {
    const r = run([
      { geography_level: 'county', geography_name: 'ZIP Code 68104', geography_id: '68104' },
      { geo_type: '07', GEO_NAME: 'Omaha city', geo_code_long: '04000000000031055' },
    ]);
    expect(r[0]).toMatch(/declared county but name says zcta/);
    expect(r[1]).toMatch(/declared place but code is a county code/);
  });
});
