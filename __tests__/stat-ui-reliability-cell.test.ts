/** stat-ui (topic-reliability carry-through, race-counts RC-01): the text a table cell prints for a value, from the reliability standard. */
import { cellReliability } from '@/lib/reliability-cell';

const base = { unit: 'percent_0_100', geography_level: 'place', race: 'black', year: 2024, source_family: 'acs' as const };

describe('cellReliability', () => {
  it('a reliable value prints as is, no badge', () => {
    const c = cellReliability({ ...base, value: 20, moe: 1 }, '20.0%');
    expect(c).toMatchObject({ text: '20.0%', badge: null, shownNumber: true });
  });
  it('a wide margin: number kept with the caution badge and an interval in the title', () => {
    const c = cellReliability({ ...base, value: 20, moe: 9 }, '20.0%');
    expect(c.text).toBe('20.0%');
    expect(c.badge).toBe('Use with caution');
    expect(c.title).toMatch(/95% interval/);
  });
  it('an ACS zero estimate is never a bare 0: it says estimated 0 with its margin', () => {
    const c = cellReliability({ ...base, unit: 'count', value: 0, moe: 10 }, '0');
    expect(c.shownNumber).toBe(false);
    expect(c.text).toBe('Estimated 0 (±10); not a confirmed absence');
    expect(c.badge).toBe('Unreliable');
  });
  it('a rate for a group the survey estimates at zero people is unreliable, not a bare number', () => {
    const c = cellReliability({ ...base, value: 12, moe: 5, group_population: 0 }, '12.0%');
    expect(c.shownNumber).toBe(false);
    expect(c.text).toMatch(/Estimated 0/);
  });
  it('an unreliable value is withheld, not printed', () => {
    const c = cellReliability({ ...base, value: 40, moe: 60 }, '40.0%');
    expect(c.shownNumber).toBe(false);
    expect(c.text).not.toContain('40.0');
    expect(c.badge).toBe('Unreliable');
  });
  it('an exact zero in an empty group says there are no residents', () => {
    const c = cellReliability({ ...base, value: 0, group_population: 0, zero_is_exact: true }, '0.0%');
    expect(c.text).toBe('No residents of this group');
    expect(c.shownNumber).toBe(false);
  });
  it('unknown reliability keeps the number and adds a title only', () => {
    const c = cellReliability({ ...base, value: 5 }, '5.0%');
    expect(c.text).toBe('5.0%');
    expect(c.badge).toBeNull();
    expect(c.title).toMatch(/not reported|cannot be assessed/i);
  });
});
