/** stat-ui (stat-ui-4): County Health Rankings values on a place page are county estimates; the datawriter suppresses them with a reason and the page says so. */
import { suppressionCategory, SUPPRESSION_LEGEND } from '@/lib/results-format';
it('an agency that did not report is Not reported, a gap not a zero', () => {
  expect(suppressionCategory('agency_not_reporting')).toBe('not_reported');
  expect(SUPPRESSION_LEGEND.not_reported).toMatch(/not a zero/);
});
it('a county estimate shown as a place value reads "County-level estimate only"', () => {
  expect(suppressionCategory('county estimate shown as place value')).toBe('county_only');
  expect(SUPPRESSION_LEGEND.county_only).toMatch(/^County-level estimate only/);
});
