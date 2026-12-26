/** stat-ui: the pooled rural/urban/frontier areas are a 'region' geography level whose ids are never sliced. */
import { classifyGeoLevel, normalizeGeoId } from '@/lib/canonical/geography';
it('classifies region and keeps the pool id intact', () => {
  expect(classifyGeoLevel('region')).toBe('region');
  expect(normalizeGeoId('rural_pool:rucc_4_9', 'region')).toBe('rural_pool:rucc_4_9');
  expect(normalizeGeoId('31055', 'county')).toBe('31055');
});
