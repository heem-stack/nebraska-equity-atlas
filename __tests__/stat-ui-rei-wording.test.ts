/**
 * stat-ui: Help, the glossary and the Methodology page described the REI as the average of absolute percentage-point gaps, 0 = "maximum observed disparity",
 * the v1 method. REI-NE v2 (scripts/data-quality/rei-method.mjs) is a parity score: 100 x min(1, ratio to White), direction applied, not-rated places.
 */
import fs from 'fs';
import path from 'path';
import { TIER_CUTS, MIXED_DOMAIN_PARITY } from '@/lib/rei-tier';

const read = (f: string) => fs.readFileSync(path.join(process.cwd(), f), 'utf8');
const FILES = ['components/help-client.tsx', 'lib/glossary.ts', 'app/methodology/page.tsx'];

describe('REI wording matches method v2', () => {
  it.each(FILES)('%s has none of the v1 claims', (f) => {
    const t = read(f);
    expect(t).not.toMatch(/averages the absolute percentage-point gaps/);
    expect(t).not.toMatch(/maximum observed disparity/);
    expect(t).not.toMatch(/Indicators are not weighted or\s+normalized/);
    expect(t).not.toMatch(/composite 0–100 score summarizing how closely/);
  });
  it.each(FILES)('%s says what a score of 100 and 50 mean and that a place can be Not rated', (f) => {
    const t = read(f);
    expect(t).toMatch(/Not rated/);
    expect(t).toMatch(/50/);
    expect(t).toMatch(/parity/);
  });
  it('the Help FAQ states the tier cut points that lib/rei-tier uses', () => {
    const t = read('components/help-client.tsx');
    expect(t).toContain(`${TIER_CUTS.strong} or more Strong equity`);
    expect(t).toContain(`${TIER_CUTS.moderate} to ${TIER_CUTS.strong - 1} Moderate equity`);
    expect(t).toContain(`${TIER_CUTS.significant} to ${TIER_CUTS.moderate - 1} Significant disparity`);
    expect(t).toContain(`under ${TIER_CUTS.significant} Severe disparity`);
    expect(t).toContain(`below ${MIXED_DOMAIN_PARITY}`);
  });
});

describe('the Analyze Equity Index page reads the same REI-NE file as Results (lib/equity-index.ts), so the glossary must not say the formulas differ', () => {
  it('no "not the same number or formula" and no RR x 100 rule', () => {
    const t = read('lib/glossary.ts');
    expect(t).not.toMatch(/not the same number or formula/);
    expect(t).not.toMatch(/RR × 100 when RR is below 1/);
    expect(read('lib/equity-index.ts')).toMatch(/rei_scores\.json/);
  });
});
