import TOKENS from '../lib/tokens';
test('USWDS primary blue', () => expect(TOKENS.colors.primary).toBe('#005EA2'));
test('USWDS navy', () => expect(TOKENS.colors.primaryDarker).toBe('#162E51'));
test('USWDS gold', () => expect(TOKENS.colors.accentGold).toBe('#FDB81E'));
test('USWDS ink', () => expect(TOKENS.colors.ink).toBe('#1b1b1b'));
test('USWDS border', () => expect(TOKENS.colors.border).toBe('#dfe1e2'));
test('font family', () => expect(TOKENS.fonts.body).toBe("'Public Sans', sans-serif"));
