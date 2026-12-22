import {
  fullLabel,
  splitVintage,
  groupIndicatorVariants,
  cleanHp2030Label,
  WRAP_LABEL_STYLE,
  escapeHtml,
  labelCellHtml,
  isKeyDerivedLabel,
  groupRankedRows,
  groupedRowsHtml,
} from '@/lib/indicator-display';
import options from '@/public/data/analyze_indicator_options.json';

describe('fullLabel (R1: clean, never truncated)', () => {
  it('never shortens a long label', () => {
    const long = 'Percent of owner-occupied housing units with a mortgage that spend 30 percent or more of income on housing costs';
    expect(fullLabel(long)).toBe(long);
    expect(fullLabel(long).endsWith('…')).toBe(false);
  });
  it('turns raw ids into readable text', () => {
    expect(fullLabel('health.sahie_uninsured_allrace')).toBe('Health sahie uninsured allrace');
    expect(fullLabel('some_raw_label  here')).toBe('Some raw label here');
  });
  it('prefers a real label over the id', () => {
    expect(fullLabel('Poverty Rate', 'acs5_2024.poverty_rate')).toBe('Poverty Rate');
    expect(fullLabel('', 'acs5_2024.poverty_rate')).not.toMatch(/_/);
  });
});

describe('splitVintage', () => {
  it('splits a trailing source/year qualifier', () => {
    expect(splitVintage('Uninsured Rate (ACS 2024)')).toEqual({ base: 'Uninsured Rate', qualifier: 'ACS 2024', year: 2024 });
    expect(splitVintage('Uninsured Rate (SAHIE, Region 7)')).toEqual({ base: 'Uninsured Rate', qualifier: 'SAHIE, Region 7', year: null });
    expect(splitVintage('Population Share by Race (2023)')).toEqual({ base: 'Population Share by Race', qualifier: '2023', year: 2023 });
  });
  it('leaves a label without qualifier alone', () => {
    expect(splitVintage('Low Birthweight Rate')).toEqual({ base: 'Low Birthweight Rate', qualifier: null, year: null });
  });
});

describe('groupIndicatorVariants (R2: one indicator once, years grouped)', () => {
  const items = [
    { id: 'a24', label: 'Uninsured Rate (ACS 2024)', domain: 'health' },
    { id: 's', label: 'Uninsured Rate (SAHIE)', domain: 'health' },
    { id: 's24', label: 'Uninsured Rate (SAHIE 2024)', domain: 'health' },
    { id: 'low', label: 'Low Birthweight Rate', domain: 'health' },
    { id: 'low2', label: 'Low Birthweight Rate (AECF)', domain: 'health' },
    { id: 'h24', label: 'Home Purchase Mortgage Denial Rate (HMDA 2024)', domain: 'economics' },
    { id: 'h25', label: 'Home Purchase Mortgage Denial Rate (HMDA 2025)', domain: 'economics' },
    { id: 'n', label: 'Arrestees by Race (NIBRS)', domain: 'social_justice' },
  ];
  const groups = groupIndicatorVariants(items);

  it('collapses repeated indicators into one group each', () => {
    expect(groups.map((g) => g.label)).toEqual([
      'Uninsured Rate',
      'Low Birthweight Rate',
      'Home Purchase Mortgage Denial Rate',
      'Arrestees by Race (NIBRS)',
    ]);
  });
  it('keeps every variant id reachable', () => {
    const ids = groups.flatMap((g) => g.variants.map((v) => v.id)).sort();
    expect(ids).toEqual(items.map((i) => i.id).sort());
  });
  it('defaults to the latest year', () => {
    const hm = groups.find((g) => g.label.startsWith('Home Purchase'))!;
    expect(hm.defaultId).toBe('h25');
    expect(hm.variants.map((v) => v.year)).toEqual([2025, 2024]);
    const un = groups.find((g) => g.label === 'Uninsured Rate')!;
    expect(un.defaultId).toBe('a24');
  });
  it('gives each variant a readable qualifier, including the unqualified one', () => {
    const lb = groups.find((g) => g.label === 'Low Birthweight Rate')!;
    expect(lb.variants.map((v) => v.qualifier)).toEqual(['Standard', 'AECF']);
  });
  it('a single-variant indicator keeps its full original label', () => {
    const n = groups.find((g) => g.label.startsWith('Arrestees'))!;
    expect(n.variants).toHaveLength(1);
    expect(n.label).toBe('Arrestees by Race (NIBRS)');
  });
  it('finds the group of any variant id', () => {
    const g = groups.find((x) => x.variants.some((v) => v.id === 's24'))!;
    expect(g.label).toBe('Uninsured Rate');
  });

  it('the real analyze option list has no label shown twice', () => {
    const real = groupIndicatorVariants(options.indicators);
    const labels = real.map((g) => g.label.toLowerCase());
    expect(new Set(labels).size).toBe(labels.length);
    // every real option id is still selectable
    const ids = real.flatMap((g) => g.variants.map((v) => v.id)).sort();
    expect(ids).toEqual(options.indicators.map((i) => i.id).sort());
    // the health indicator repeated 4 ways is now a single entry
    expect(real.filter((g) => /^Uninsured Rate$/i.test(g.label))).toHaveLength(1);
  });
});

describe('cleanHp2030Label', () => {
  it('maps raw HP2030 keys to readable titles with no ids or underscores', () => {
    const keys = [
      'economics.acs_ne_poverty_rate_black_vs_white_2023',
      'health.acs_ne_uninsured_black_vs_white_nh_2023',
      'health.life_expectancy_tract_min',
      'education.nde_ne_graduation_rate_state_2024_2025',
      'infrastructure.acs_ne_broadband_subscription_2023',
      'health.usda_lila_black_share',
      'economics.homeownership_2023',
      'economics.median_household_income_2023',
      'education.acs_ne_bachelors_or_higher_black_vs_white_nh_2023',
      'education.acs_ne_less_than_hs_black_vs_white_nh_2023',
      'workforce.acs_ne_unemp_by_education_2023',
      'economics.acs_ne_rent_cost_burden_30plus_2023',
      'economics.acs_ne_owner_cost_burden_30plus_with_mortgage_2023',
      'economics.hmda_ne_2023_denial_rate_black_vs_white',
      'economics.evictionlab_ne_filing_rate',
      'health.hud_pit_ne_black_homelessness_rate',
      'social_justice.vera_ne_jail_population_black_vs_white',
      'civic.voter_registration',
      'civic.voter_turnout',
      'economics.acs_ne_median_home_value_black_vs_white_2023',
    ];
    for (const k of keys) {
      const l = cleanHp2030Label(k);
      expect(l).toBeTruthy();
      expect(l).not.toMatch(/[_]|\bne\b|\bacs\b[a-z]|\d{4}|black vs white|\bnh\b/i);
      expect(l!.length).toBeGreaterThan(8);
    }
    expect(cleanHp2030Label('economics.acs_ne_poverty_rate_black_vs_white_2023')).toBe('Poverty rate');
  });
  it('returns null for an unknown key', () => {
    expect(cleanHp2030Label('nope.unknown_key')).toBeNull();
  });
});

describe('WRAP_LABEL_STYLE', () => {
  it('wraps instead of clipping', () => {
    expect(WRAP_LABEL_STYLE.whiteSpace).toBe('normal');
    expect(WRAP_LABEL_STYLE.overflowWrap).toBe('anywhere');
    expect(WRAP_LABEL_STYLE.textOverflow).toBeUndefined();
    expect(WRAP_LABEL_STYLE.overflow).toBeUndefined();
  });
});

describe('labelCellHtml (label cell in generated HTML tables)', () => {
  it('prints the whole label, wrapped, with no max-width or ellipsis', () => {
    const long = 'Owner households with a mortgage paying 30% or more of their income on housing costs, by race and ethnicity';
    const html = labelCellHtml(long, 'x.y');
    expect(html).toContain(long);
    expect(html).not.toMatch(/max-width|text-overflow|ellipsis|nowrap|…/);
    expect(html).toMatch(/overflow-wrap:anywhere/);
  });
  it('escapes markup and fixes raw ids', () => {
    expect(labelCellHtml('A <b> & "c"', 'id')).toContain('A &lt;b&gt; &amp; &quot;c&quot;');
    expect(labelCellHtml('', 'health.sahie_uninsured_allrace')).not.toMatch(/_/);
  });
  it('escapeHtml handles the five characters', () => {
    expect(escapeHtml(`<>&"'`)).toBe('&lt;&gt;&amp;&quot;&#39;');
  });
});

describe('isKeyDerivedLabel (a label that was just the raw key, title-cased)', () => {
  it('detects labels built from the key', () => {
    expect(isKeyDerivedLabel('Acs Ne Poverty Rate Black Vs White', 'economics.acs_ne_poverty_rate_black_vs_white_2023')).toBe(true);
    expect(isKeyDerivedLabel('Hud Pit Ne Black Homelessness Rate', 'health.hud_pit_ne_black_homelessness_rate')).toBe(true);
    expect(isKeyDerivedLabel('Voter Turnout', 'civic.voter_turnout')).toBe(true);
  });
  it('keeps a curated registry label', () => {
    expect(isKeyDerivedLabel('Poverty Rate', 'economics.acs_ne_poverty_rate_black_vs_white_2023')).toBe(false);
  });
});

describe('splitVintage: dash qualifiers and unit suffixes (labels from the analyze data)', () => {
  it('splits "X — Q (%)" and drops the unit-only parenthesis', () => {
    expect(splitVintage('Uninsured Rate — SAHIE 2024 (%)')).toEqual({ base: 'Uninsured Rate', qualifier: 'SAHIE 2024', year: 2024 });
    expect(splitVintage('Low Birth Weight — AECF (%)')).toEqual({ base: 'Low Birth Weight', qualifier: 'AECF', year: null });
    expect(splitVintage('Uninsured Rate (%)')).toEqual({ base: 'Uninsured Rate', qualifier: null, year: null });
  });
});

describe('groupRankedRows (GW-2: one row per indicator, ranked, top N indicators)', () => {
  const rows = [
    { id: 'u', label: 'Uninsured Rate (%)', rr: 2.0 },
    { id: 'u24', label: 'Uninsured Rate — SAHIE 2024 (%)', rr: 2.6 },
    { id: 'u7', label: 'Uninsured Rate — SAHIE Region 7 (%)', rr: 2.2 },
    { id: 'lbw', label: 'Low Birth Weight Rate (%)', rr: 1.9 },
    { id: 'lbwa', label: 'Low Birth Weight — AECF (%)', rr: 3.1 },
    { id: 'mort', label: 'All-Cause Mortality (Age-Adjusted, per 100K)', rr: 1.5 },
  ];
  const mag = (r: { rr: number }) => (r.rr >= 1 ? r.rr : 1 / r.rr);
  it('merges variants and ranks indicators by their strongest variant', () => {
    const g = groupRankedRows(rows, mag, 8);
    expect(g.map((x) => x.label)).toEqual(['Low Birth Weight', 'Uninsured Rate', 'All-Cause Mortality (Age-Adjusted, per 100K)']);
  });
  it('limits the number of INDICATORS, not rows', () => {
    const g = groupRankedRows(rows, mag, 2);
    expect(g).toHaveLength(2);
    expect(g[1].variants).toHaveLength(3);
  });
});

describe('groupedRowsHtml', () => {
  it('prints the indicator once with its variants indented beneath, nothing truncated', () => {
    const rows = [
      { id: 'u', label: 'Uninsured Rate (%)', rr: 2 },
      { id: 'u24', label: 'Uninsured Rate — SAHIE 2024 (%)', rr: 2.6 },
    ];
    const g = groupRankedRows(rows, (r) => r.rr, 8);
    const html = groupedRowsHtml(g, 3, (r) => `<td>${r.rr}</td>`);
    expect(html.match(/Uninsured Rate/g)).toHaveLength(1);
    expect(html).toContain('SAHIE 2024');
    expect(html).toContain('Standard');
    expect(html).not.toMatch(/text-overflow|ellipsis|nowrap|max-width|…/);
  });
});

describe('splitVintage: a range is dated by the year it ends (round 5)', () => {
  it('"ACS 2020–2024" is 2024, "ACS 2024" stays 2024', () => {
    expect(splitVintage('Poverty Rate (ACS 2020–2024)').year).toBe(2024);
    expect(splitVintage('Uninsured Rate (ACS 2024)').year).toBe(2024);
    expect(splitVintage('Poverty Rate (ACS 2019-2023)').year).toBe(2023);
  });
});
