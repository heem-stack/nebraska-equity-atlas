/** stat-ui / race-counts RC-03: the small-group warning compares the group's own population count with the place's total in the same year and series. */
import { groupTooSmall } from '@/lib/results-format';

const r = (indicator_id: string, race_group: string, year: number, value: number) => ({ indicator_id, race_group, year, value });

describe('groupTooSmall', () => {
  it('flags a group under 100 residents', () => {
    expect(groupTooSmall([r('acs5_b01001_population', 'black', 2024, 56), r('acs5_b01001_population', 'all', 2024, 7914)], 'black')).toBe(true);
  });
  it('flags a group under 2% of the place', () => {
    expect(groupTooSmall([r('acs5_b01001_population', 'black', 2024, 150), r('acs5_b01001_population', 'all', 2024, 20000)], 'black')).toBe(true);
  });
  it('does not flag a large group', () => {
    expect(groupTooSmall([r('acs5_b01001_population', 'black', 2024, 9000), r('acs5_b01001_population', 'all', 2024, 36000)], 'black')).toBe(false);
  });
  it('ignores a share, a rate and a different year; null when no matching pair', () => {
    expect(groupTooSmall([r('dec_pl94171_population_share', 'black', 2020, 4.8), r('some_population_density', 'all', 2024, 900), r('acs5_b01001_population', 'black', 2023, 10), r('acs5_b01001_population', 'all', 2024, 5000)], 'black')).toBeNull();
  });
  it('uses the newest year that has both sides', () => {
    expect(groupTooSmall([r('acs5_b01001_population', 'black', 2022, 10), r('acs5_b01001_population', 'all', 2022, 5000), r('acs5_b01001_population', 'black', 2024, 900), r('acs5_b01001_population', 'all', 2024, 5000)], 'black')).toBe(false);
  });
});
