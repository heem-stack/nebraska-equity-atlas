/**
 * Q6 (R-2): budget-client.tsx said "Population shares are the 2020 Decennial Census" and "population shares used to split it by
 * race", but the page shows no share and the shares never computed the per-race amounts (scripts/fetch_state_budget.py only
 * iterates the group names). The wording must say only what the data shows: the race groups follow the 2020 Decennial Census
 * (table P2, now held in budget_state_appropriations.json metadata.race_population_shares) and the per-race amounts are modeled.
 */
import fs from 'fs';
import path from 'path';

const src = fs.readFileSync(path.join(__dirname, '..', 'components', 'budget-client.tsx'), 'utf8');
const budget = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'public', 'data', 'budget_state_appropriations.json'), 'utf8').replace(/^\uFEFF/, ''),
);

describe('budget page race-basis wording', () => {
  test('no sentence claims census population shares drive the per-race amounts', () => {
    expect(src).not.toMatch(/Population shares are the 2020 Decennial Census/);
    expect(src).not.toMatch(/population shares\s+used to split it by race/);
    expect(src).not.toMatch(/Population denominator: 2020 Decennial Census/);
    expect(src).not.toMatch(/Population: 2020 Decennial Census\. Per-race/);
  });

  test('every place the page names the census basis it names table P2 and keeps the modeled caveat nearby', () => {
    const hits = [...src.matchAll(/Race groups[^.]*2020\s+Decennial Census \(table P2\)/g)];
    expect(hits.length).toBe(4);
    for (const h of hits) {
      const window = src.slice(h.index!, h.index! + 420);
      expect(window).toMatch(/modeled/);
    }
  });

  test('the table P2 claim is backed by the data: the shares are in the budget file metadata', () => {
    const shares = budget.metadata?.race_population_shares;
    expect(shares?.source).toMatch(/2020 Decennial Census.*table P2/);
    expect(shares?.percent?.black).toBeCloseTo(4.81, 2);
  });
});
