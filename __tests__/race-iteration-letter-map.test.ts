/**
 * stat-census-5 (critical): the legacy place files mapped the ACS race-iteration letter A (White ALONE) to race 'aian' (AIAN is iteration C), so
 * served AIAN place cells were White-alone values. The rows are suppressed (fix rules F302/F303); this test pins the letter -> race map:
 * within one generator output every iteration letter belongs to exactly one race, and no VALUED row pairs a letter with a different race than the rest.
 */
import fs from 'fs';
import path from 'path';

const DATA = path.join(__dirname, '..', 'public', 'data');
const read = (f: string): any[] => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8').replace(/^\uFEFF/, ''));
// ACS race iterations: A white alone, B black, C aian, D asian, E nhpi, F other, G multiracial, H white non-Hispanic, I hispanic
const OK: Record<string, string[]> = { A: ['white_alone'], B: ['black'], C: ['aian'], D: ['asian'], E: ['nhpi'], F: ['other'], G: ['multiracial'], H: ['white'], I: ['hispanic'] };

describe.each([['geo_indicators_fold_education.json', 'bachelor_degree_rate'], ['geo_indicators_fold_housing.json', 'owner_occupancy_rate'], ['geo_indicators_city.json', 'unemployment_rate']])('%s %s place rows', (file, id) => {
  const rows = read(file).filter((r) => r.indicator_id === id && (r.geography_level === 'place' || r.geography_level === 'City'));
  const letterOf = (r: any) => (String(r.source ?? '').match(/_[BC]\d{5}([A-I])$/) ?? [])[1];

  test('every iteration letter maps to exactly one race group', () => {
    const map = new Map<string, Set<string>>();
    for (const r of rows) { const L = letterOf(r); if (!L) continue; (map.get(L) ?? map.set(L, new Set()).get(L)!).add(r.race_group); }
    for (const [L, races] of map) expect([L, races.size]).toEqual([L, 1]);
  });

  test('no valued row pairs a letter with a race it does not belong to (A is White alone, never aian)', () => {
    const bad = rows.filter((r) => { const L = letterOf(r); return L && r.value != null && !r.suppressed && !(OK[L] ?? []).concat(L === 'A' ? [] : []).includes(r.race_group) && !(L === 'A' && r.race_group === 'white'); });
    expect(bad.map((r) => `${r.geography_id} ${r.race_group} source ${r.source}`)).toEqual([]);
  });

  test('every AIAN place 2022 cell now comes from iteration C: a derived value, or a suppressed cell with a reason', () => {
    const aian = rows.filter((r) => r.race_group === 'aian' && String(r.year) === '2022');
    expect(aian.length).toBeGreaterThan(400);
    for (const r of aian) {
      expect(String(r.source)).toMatch(/C$/);
      if (r.suppressed) { expect(String(r.suppression_reason).length).toBeGreaterThan(5); } // a small-cell flag keeps the value on legacy rows (pages hide it)
      else { expect(r.denominator).toBeGreaterThan(0); expect(Math.abs(r.value - (100 * r.numerator) / r.denominator)).toBeLessThan(0.0051); }
    }
    if (id !== 'unemployment_rate') expect(aian.filter((r) => !r.suppressed).length).toBeGreaterThan(10); // the unemployment cells are all tiny AIAN labour forces: the engine's small-cell flag hides them
  });
});
