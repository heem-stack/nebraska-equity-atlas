import { formatHp2030Target, NEBRASKA_STATEWIDE_ID, isStatewideGeo, geoScopePhrase, hp2030ObjectiveText } from '../lib/cna-display';
import { problemStatement, type BPRSIndicator } from '../components/cna-guards';

describe('formatHp2030Target: targets carry their unit', () => {
  it('formats percentages', () => {
    expect(formatHp2030Target(7.5, 'percent_0_100')).toBe('7.5%');
    expect(formatHp2030Target(73.2, 'percent_0_100')).toBe('73.2%');
    expect(formatHp2030Target(90, 'percent_0_100')).toBe('90%');
  });
  it('formats dollars with a symbol and thousands separators', () => {
    expect(formatHp2030Target(229300, 'dollars')).toBe('$229,300');
    expect(formatHp2030Target(77418, 'usd')).toBe('$77,418');
  });
  it('formats rates per 100k and years', () => {
    expect(formatHp2030Target(73.8, 'per_100k')).toBe('73.8 per 100k');
    expect(formatHp2030Target(83.7, 'years')).toBe('83.7 years');
  });
  it('formats a parity ratio target', () => {
    expect(formatHp2030Target(1, 'ratio_only')).toBe('1.0× (parity)');
  });
  it('never invents a unit: an unknown unit is a plain, separated number', () => {
    expect(formatHp2030Target(22, undefined)).toBe('22');
    expect(formatHp2030Target(1234567, undefined)).toBe('1,234,567');
    expect(formatHp2030Target(22, 'mystery_unit')).toBe('22');
  });
});

describe('geography scope', () => {
  it('knows the statewide option', () => {
    expect(isStatewideGeo(NEBRASKA_STATEWIDE_ID)).toBe(true);
    expect(isStatewideGeo('county_douglas')).toBe(false);
    expect(isStatewideGeo(undefined)).toBe(false);
  });
  it('says statewide for statewide and a place for a place', () => {
    expect(geoScopePhrase('Nebraska')).toMatch(/Nebraska statewide/);
    expect(geoScopePhrase('Douglas County, NE')).toMatch(/Nebraska statewide/);
    expect(geoScopePhrase('Douglas County, NE')).toMatch(/not a Douglas County, NE measurement/);
  });
});

function ind(over: Partial<BPRSIndicator> = {}): BPRSIndicator {
  return {
    id: 'economics.acs_ne_poverty_rate_black_vs_white_2023',
    label: 'Poverty Rate',
    domain: 'Economics',
    domainSlug: 'economics',
    hp2030ObjectiveId: 'SDOH-01',
    hp2030Target: 8,
    hp2030Year: 2030,
    benchmarkType: 'hp2030',
    benchmarkDirection: 'decrease',
    hp2030Description:
      'Reduce the proportion of people living in poverty to 8.0 percent, using the national baseline of 11.8 percent from the American Community Survey in 2019 and the Nebraska comparison year.',
    unit: 'percent_0_100',
    pair: { black: 24.1, white: 8.3, ratio: 2.91, withheld: false },
    ...over,
  };
}

describe('problemStatement is scoped to the geography the figures really cover', () => {
  it('does not attribute the statewide ratio to a county', () => {
    const text = problemStatement(ind(), 'Douglas County, NE', 'Black/African American', 'White');
    expect(text).toMatch(/Nebraska statewide/);
    expect(text).toMatch(/not a Douglas County, NE measurement/);
    expect(text).not.toMatch(/in Douglas County, NE shows/);
    expect(text).toMatch(/2\.91×/);
  });
  it('is not cut off: the full HP2030 description is kept and nothing ends in an ellipsis', () => {
    const i = ind();
    const text = problemStatement(i, 'Douglas County, NE', 'Black/African American', 'White');
    expect(text).toContain(i.hp2030Description);
    expect(text).not.toMatch(/…\s*$/);
    expect(text).not.toMatch(/\.\.\.\s*$/);
  });
  it('statewide selection reads naturally', () => {
    const text = problemStatement(ind(), 'Nebraska', 'Black/African American', 'White');
    expect(text).toMatch(/^Poverty Rate in Nebraska shows/);
    expect(text).not.toMatch(/not a Nebraska measurement/);
  });
  it('the unavailable and supplement branches are scoped too', () => {
    const noPair = problemStatement(ind({ pair: undefined }), 'Omaha, NE', 'Black/African American', 'White');
    expect(noPair).toMatch(/Nebraska statewide/);
    expect(noPair).not.toMatch(/…\s*$/);
  });
});

describe('hp2030ObjectiveText: whole sentences, and no Nebraska figures that a guard may have withheld', () => {
  const real =
    'Reduce the proportion of people living in poverty to 7.5% (HP2030 SDOH-01). National baseline 11.8% (ACS 2019). Nebraska Black rate 24.1%; gap from target = +16.6 percentage points.';
  it('keeps the objective and the national baseline, drops the Nebraska-specific rate', () => {
    const t = hp2030ObjectiveText(real);
    expect(t).toBe('Reduce the proportion of people living in poverty to 7.5% (HP2030 SDOH-01). National baseline 11.8% (ACS 2019).');
    expect(t).not.toMatch(/24\.1/);
  });
  it('never cuts mid-sentence and never adds an ellipsis', () => {
    const long = 'A'.repeat(50) + ' objective sentence that is quite long indeed and goes on for a while. Second sentence stays too.';
    expect(hp2030ObjectiveText(long)).toBe(long);
    expect(hp2030ObjectiveText(long)).not.toMatch(/…|\.\.\./);
  });
  it('keeps the first sentence even when it mentions Nebraska, so the result is never empty', () => {
    expect(hp2030ObjectiveText('Nebraska Black rate 24.1%; gap = 3.')).toBe('Nebraska Black rate 24.1%; gap = 3.');
  });
  it('drops later sentences that mention Nebraska with figures (HUD example)', () => {
    const hud =
      'HUD strategic goal: reduce total homelessness by 25% from the 2020 HUD PIT baseline. Nebraska White rate (~106 per 100k) used as the parity reference. Nebraska Black 670 per 100k is 6.3× above the White rate.';
    expect(hp2030ObjectiveText(hud)).toBe('HUD strategic goal: reduce total homelessness by 25% from the 2020 HUD PIT baseline.');
  });
  it('handles empty input', () => {
    expect(hp2030ObjectiveText('')).toBe('');
  });
});
