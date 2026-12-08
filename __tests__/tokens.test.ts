import { TOKENS } from '../lib/tokens';
test('USWDS primary blue', () => expect(TOKENS.primary).toBe('var(--g-primary)'));
test('USWDS navy', () => expect(TOKENS.primaryDarker).toBe('var(--g-primary-darker)'));
test('USWDS gold', () => expect(TOKENS.accentGold).toBe('var(--g-accent-gold)'));
test('USWDS ink', () => expect(TOKENS.ink).toBe('var(--g-ink)'));
test('USWDS border', () => expect(TOKENS.border).toBe('var(--g-border)'));
