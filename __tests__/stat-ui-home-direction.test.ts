/** stat-ui: every curated home headline indicator has a known direction, so the worst-gap table never guesses its adverse side. */
import fs from 'fs';
import path from 'path';
import { getIndicatorDirection } from '@/lib/indicator-directions';

it('each headline indicator has higher_better or lower_better (file field or shared map)', () => {
  const h = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public/data/home_stats.json'), 'utf8')) as { headline_indicators: Array<{ indicator_id: string; direction?: string }> };
  const unknown = h.headline_indicators.filter((x) => (x.direction ?? getIndicatorDirection(x.indicator_id)) === 'neutral').map((x) => x.indicator_id);
  expect(unknown).toEqual([]);
});
