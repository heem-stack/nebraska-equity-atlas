/**
 * stat-cna-coverage-rules: the statistical rules of the CNA data layer on small, hand-computed fixtures
 * (no shard files): suppression, CV, same-year ratios, direction, rank ties, counts, registry-less mode, vintages, exports.
 */
import { createRegistry, type IndicatorRegistry, type IndicatorMeta } from '../lib/indicator-registry';
import {
  buildCoverage,
  coverageExportLines,
  defaultYear,
  enumerateCells,
  NO_RELIABLE_MESSAGE,
  focalReading,
  focalSentence,
  overlapNote,
  raceSeries,
  raceTable,
  vintageLabel,
  type CoverageRow,
} from '../lib/cna-coverage';

const meta = (over: Partial<IndicatorMeta>): IndicatorMeta => ({
  label: 'Test indicator', domain: 'economics', unit: 'percent_0_100', decimals: 1, kind: 'rate', direction: 'lower_better', comparableAcrossRaces: true,
  race_basis: 'acs_iteration', source: 'U.S. Census Bureau, American Community Survey 5-year estimates', ...over,
});
const registry = createRegistry({
  schemaVersion: 1,
  indicators: {
    pov: meta({ label: 'Poverty rate' }),
    inc: meta({ label: 'Median income', unit: 'usd', direction: 'higher_better', decimals: 0, kind: 'amount', measureType: 'median' }),
    hom: meta({ label: 'Homeownership', direction: 'higher_better' }),
    cnt: meta({ label: 'Households', unit: 'count', decimals: 0, kind: 'count', comparableAcrossRaces: false, measureType: 'count' }),
    life: meta({ label: 'Life expectancy', unit: 'years', direction: 'higher_better', source: 'CDC' }),
    neu: meta({ label: 'Descriptive share', direction: 'neutral' }),
    den: meta({ label: 'Denominator', hidden: true }),
    old: meta({ label: 'Old poverty', supersededBy: 'pov' }),
  } as unknown as IndicatorRegistry['indicators'],
});

const row = (id: string, race: string, year: number | string | null, value: number | string | null, extra: Partial<CoverageRow> = {}): CoverageRow => ({
  indicator_id: id, race_group: race, year, value, ...extra,
});

const at = (rows: CoverageRow[], id = 'pov') => {
  const cna = buildCoverage(rows, registry);
  return Object.values(cna.entries).find((e) => e.id === id)!;
};

describe('cells: nothing is dropped, nothing unreliable is shown', () => {
  const cov = at([
    row('pov', 'black', 2024, 24.1, { moe: 1.2 }),
    row('pov', 'white', 2024, 8.3, { moe: 0.4 }),
    row('pov', 'aian', 2024, 31.0, { suppressed: true, suppression_reason: 'low_n' }),
    row('pov', 'nhpi', 2024, 18.0, { moe: 20 }), // CV = 20 / 1.645 / 18 = 0.675 > 0.40
    row('pov', 'asian', 2024, null),
    row('pov', 'hispanic', 2024, 0, { moe: 12 }), // a zero with a wide margin is not a real zero
  ]);
  it('keeps a suppressed raw value out of the data object entirely', () => {
    const c = cov.byRace.aian['2024'];
    expect(c.status).toBe('suppressed');
    expect(c.value).toBeNull();
    expect(c.reason).toMatch(/sample too small/);
    expect(JSON.stringify(cov)).not.toMatch(/31(\.0)?[,}]/);
  });
  it('flags CV above 0.40 and a wide-margin zero as unreliable, with the reason', () => {
    expect(cov.byRace.nhpi['2024'].status).toBe('unreliable');
    expect(cov.byRace.nhpi['2024'].reason).toMatch(/Effective sample size|Coefficient of variation/);
    expect(cov.byRace.hispanic['2024'].status).toBe('unreliable');
    expect(cov.byRace.hispanic['2024'].value).toBeNull();
  });
  it('flags a missing value as not published', () => {
    expect(cov.byRace.asian['2024'].status).toBe('not_published');
  });
  it('counts every cell exactly once', () => {
    expect(cov.counts).toEqual({ published: 2, suppressed: 1, unreliable: 2, notPublished: 1, notApplicable: 0, caution: 0 });
  });
  it('two conflicting source rows for one cell show neither', () => {
    const c = at([row('pov', 'black', 2024, 20), row('pov', 'black', 2024, 25)]);
    expect(c.byRace.black['2024'].status).toBe('not_published');
    expect(c.byRace.black['2024'].value).toBeNull();
    expect(c.byRace.black['2024'].reason).toMatch(/two different values/);
  });
});

describe('ratios, direction, difference', () => {
  const rows = [
    row('pov', 'white', 2024, 8), row('pov', 'black', 2024, 24), row('pov', 'hispanic', 2024, 12), row('pov', 'asian', 2024, 8),
    row('pov', 'white', 2019, 10), row('pov', 'black', 2019, 20),
  ];
  const cov = at(rows);
  const t = raceTable(cov, '2024', registry, 'white');
  const r = (race: string) => t.rows.find((x) => x.race === race)!;
  it('ratio is group / reference of the same year, exactly', () => {
    expect(r('black').ratioToReference).toBeCloseTo(3, 12);
    expect(r('hispanic').ratioToReference).toBeCloseTo(1.5, 12);
    expect(r('black').display).toBe('24.0%');
  });
  it('lower-is-better: a higher group is worse, a parity group is about equal', () => {
    expect(r('black').verdict).toBe('worse');
    expect(r('asian').verdict).toBe('about_equal');
    expect(r('white').ratioToReference).toBeNull();
    expect(r('white').verdict).toBeNull();
  });
  it('higher-is-better flips the verdict', () => {
    const inc = at([row('inc', 'white', 2024, 80000), row('inc', 'black', 2024, 40000)], 'inc');
    const ti = raceTable(inc, '2024', registry, 'white');
    expect(ti.rows.find((x) => x.race === 'black')!.ratioToReference).toBeCloseTo(0.5, 12);
    expect(ti.rows.find((x) => x.race === 'black')!.verdict).toBe('worse');
    expect(ti.rows.find((x) => x.race === 'black')!.display).toBe('$40,000');
  });
  it('never builds a ratio across two different years', () => {
    const c = at([row('pov', 'white', 2024, 8), row('pov', 'black', 2019, 20)]);
    const tb = raceTable(c, '2024', registry, 'white');
    const black = tb.rows.find((x) => x.race === 'black')!;
    expect(black.ratioToReference).toBeNull();
    expect(black.value).toBeNull();
    // the earlier value is shown as context with its own vintage, never as a 2024 number
    expect(black.earlier).toMatchObject({ yearKey: '2019', display: '20.0%' });
    expect(black.earlier!.vintage).toBe('ACS 2015\u20132019');
    expect(black.status).toBe('absent');
  });
  it('a count indicator is not compared across races (no ratio, no verdict, no rank)', () => {
    const c = at([row('cnt', 'white', 2024, 1000), row('cnt', 'black', 2024, 100)], 'cnt');
    const tc = raceTable(c, '2024', registry, 'white');
    expect(c.comparable).toBe(false);
    for (const x of tc.rows) { expect(x.ratioToReference).toBeNull(); expect(x.verdict).toBeNull(); expect(x.rank).toBeNull(); }
    expect(tc.rows.find((x) => x.race === 'black')!.display).toBe('100');
  });
  it('a neutral indicator is described, with no "fares worse" verdict and no rank', () => {
    const c = at([row('neu', 'white', 2024, 10), row('neu', 'black', 2024, 30)], 'neu');
    const tn = raceTable(c, '2024', registry, 'white');
    expect(tn.rows.find((x) => x.race === 'black')!.ratioToReference).toBeCloseTo(3, 12);
    expect(tn.rows.find((x) => x.race === 'black')!.verdict).toBe('unclassified');
    expect(tn.rows.every((x) => x.rank === null)).toBe(true);
  });
  it('years of life get a difference, not a ratio', () => {
    const c = at([row('life', 'white', 2022, 78.5), row('life', 'black', 2022, 72.3)], 'life');
    const tl = raceTable(c, '2022', registry, 'white');
    const b = tl.rows.find((x) => x.race === 'black')!;
    expect(b.ratioToReference).toBeNull();
    expect(b.differenceToReference).toBeCloseTo(-6.2, 12);
    expect(b.verdict).toBe('worse'); // higher is better, Black is lower
  });
  it('without a registry nothing is compared', () => {
    const cna = buildCoverage(rows, null);
    const c = Object.values(cna.entries)[0];
    expect(c.comparable).toBe(false);
    const tn = raceTable(c, '2024', null, 'white');
    for (const x of tn.rows) { expect(x.ratioToReference).toBeNull(); expect(x.rank).toBeNull(); }
    expect(tn.rows.find((x) => x.race === 'black')!.value).toBe(24); // the published value still shows
  });
});

describe('ranking: direction and ties', () => {
  it('rank 1 is the best group: lowest for lower-is-better, highest for higher-is-better', () => {
    const c = at([row('pov', 'white', 2024, 8), row('pov', 'black', 2024, 24), row('pov', 'hispanic', 2024, 12), row('pov', 'all', 2024, 11)]);
    const t = raceTable(c, '2024', registry);
    const rank = Object.fromEntries(t.rows.filter((x) => x.rank != null).map((x) => [x.race, x.rank]));
    expect(rank).toEqual({ white: 1, hispanic: 2, black: 3 });
    expect(t.rows.find((x) => x.race === 'all')!.rank).toBeNull(); // all residents is not a group to rank
    const h = at([row('hom', 'white', 2024, 70), row('hom', 'black', 2024, 30), row('hom', 'asian', 2024, 55)], 'hom');
    const th = raceTable(h, '2024', registry);
    expect(Object.fromEntries(th.rows.filter((x) => x.rank != null).map((x) => [x.race, x.rank]))).toEqual({ white: 1, asian: 2, black: 3 });
  });
  it('equal values share a rank and the next rank skips (1, 1, 3)', () => {
    const c = at([row('pov', 'white', 2024, 8.04), row('pov', 'asian', 2024, 8.0), row('pov', 'black', 2024, 24)]);
    const t = raceTable(c, '2024', registry);
    expect(Object.fromEntries(t.rows.filter((x) => x.rank != null).map((x) => [x.race, x.rank]))).toEqual({ white: 1, asian: 1, black: 3 });
  });
  it('withheld groups are not ranked', () => {
    const c = at([row('pov', 'white', 2024, 8), row('pov', 'aian', 2024, 50, { suppressed: true, suppression_reason: 'low_n' }), row('pov', 'black', 2024, 24)]);
    const t = raceTable(c, '2024', registry);
    expect(t.rows.find((x) => x.race === 'aian')!.rank).toBeNull();
    expect(t.rankedCount).toBe(2);
    expect(t.withoutValue).toContain('aian');
  });
});

describe('what is carried, flagged or excluded', () => {
  it('hidden and superseded indicators are excluded with a reason, never silently', () => {
    const cna = buildCoverage([row('den', 'black', 2024, 5), row('old', 'black', 2024, 5), row('pov', 'black', 2024, 5)], registry);
    expect(Object.values(cna.entries).map((e) => e.id)).toEqual(['pov']);
    // the list's order is not part of the contract (the superseded-and-covered exclusions are listed before the hidden ones; nothing reads the order): compare as a set
    expect(cna.excluded.map((e) => [e.id, e.reason.length > 10]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual([['den', true], ['old', true]]);
    expect(cna.excluded.find((e) => e.id === 'old')!.reason).toMatch(/superseded by pov/);
  });
  it('an unregistered id is still carried (humanized label) but not compared', () => {
    const cna = buildCoverage([row('zzz_new_measure', 'black', 2024, 5), row('zzz_new_measure', 'white', 2024, 4)], registry);
    const e = Object.values(cna.entries)[0];
    expect(e.registered).toBe(false);
    expect(e.label).toBe('Zzz new measure');
    expect(e.comparable).toBe(false);
  });
  it('a race group the source does not carry says so; "race not reported" is flagged as not a race', () => {
    const c = at([row('pov', 'black', 2024, 5), row('pov', 'white', 2024, 4), row('pov', 'unknown', 2024, 9)]);
    const t = raceTable(c, '2024', registry);
    const nhpi = t.rows.find((x) => x.race === 'nhpi')!;
    expect(nhpi.status).toBe('absent');
    expect(nhpi.inSource).toBe(false);
    expect(nhpi.reason).toMatch(/does not carry this group/);
    const unk = t.rows.find((x) => x.race === 'unknown')!;
    expect(unk.kind).toBe('not_a_race');
    expect(unk.ratioToReference).toBeNull();
    expect(unk.rank).toBeNull();
    expect(t.rows.filter((x) => x.rank != null).map((x) => x.race).sort()).toEqual(['black', 'white']);
  });
  it('people of color is shown but never ranked or used as a ratio side', () => {
    const c = at([row('pov', 'white', 2024, 8), row('pov', 'people_of_color', 2024, 20), row('pov', 'black', 2024, 24)]);
    const t = raceTable(c, '2024', registry);
    const poc = t.rows.find((x) => x.race === 'people_of_color')!;
    expect(poc.kind).toBe('combined');
    expect(poc.value).toBe(20);
    expect(poc.rank).toBeNull();
    expect(poc.ratioToReference).toBeNull();
  });
});

describe('years and vintages', () => {
  it('ACS 5-year ids are labelled with their 5-year window, 1-year ids with the single year, others with their source', () => {
    const five = at([row('pov', 'black', 2024, 1)]);
    expect(vintageLabel(five, '2024')).toBe('ACS 2020\u20132024');
    const oneYr = createRegistry({ schemaVersion: 1, indicators: { p1: meta({ label: 'Poverty (ACS 1-year)', source: 'U.S. Census Bureau, American Community Survey 1-year' }) } as never });
    const c1 = Object.values(buildCoverage([row('p1', 'black', 2024, 1)], oneYr).entries)[0];
    expect(vintageLabel(c1, '2024')).toBe('ACS 2024 (1-year)');
    const life = at([row('life', 'black', 2022, 70)], 'life');
    expect(vintageLabel(life, '2022')).toBe('CDC 2022');
    expect(vintageLabel(five, 'undated')).toMatch(/not stated/);
  });
  it('the ACS 5-year overlap warning is attached to 5-year series only', () => {
    expect(overlapNote(at([row('pov', 'black', 2024, 1)]))).toMatch(/share four of five years/);
    expect(overlapNote(at([row('life', 'black', 2022, 70)], 'life'))).toBeNull();
  });
  it('the table year is the latest year with at least two published groups, not a lone newer cell', () => {
    const c = at([row('pov', 'black', 2024, 5), row('pov', 'black', 2023, 6), row('pov', 'white', 2023, 3)]);
    expect(defaultYear(c)).toBe('2023');
  });
  it('the series of a group lists every year, newest cells flagged when withheld', () => {
    const c = at([row('pov', 'black', 2022, 5, { moe: 0.2 }), row('pov', 'black', 2023, 6, { suppressed: true, suppression_reason: 'high_moe' }), row('pov', 'black', 2024, 7, { moe: 0.2 })]);
    const s = raceSeries(c, 'black', registry);
    expect(s.map((x) => x.yearKey)).toEqual(['2022', '2023', '2024']);
    expect(s[1].text).toBe('not shown (margin of error too large to publish)');
    expect(s[0].text).toBe('5.0%');
  });
});

describe('sentences and export lines', () => {
  const c = at([row('pov', 'white', 2024, 8.3, { moe: 0.3 }), row('pov', 'black', 2024, 24.1, { moe: 1.2 }), row('pov', 'hispanic', 2024, 12.5, { moe: 0.9 }), row('pov', 'white', 2023, 8, { moe: 0.3 }), row('pov', 'black', 2023, 25, { moe: 1.2 })]);
  it('focal sentence states values, ratio, direction and vintage', () => {
    const reading = focalReading(c, 'black', 'white', registry)!;
    const s = focalSentence(c, reading, registry);
    expect(s).toContain('24.1%');
    expect(s).toContain('8.3%');
    expect(s).toContain('2.90\u00d7');
    expect(s).toContain('lower is better, so Black/African American fares worse');
    expect(s).toContain('ACS 2020\u20132024');
    expect(s).not.toMatch(/NaN|undefined|Infinity|null/);
  });
  it('a focal group with no published value is stated as not shown, with the reason', () => {
    const c2 = at([row('pov', 'white', 2024, 8.3), row('pov', 'aian', 2024, 40, { suppressed: true, suppression_reason: 'low_n' })]);
    const reading = focalReading(c2, 'aian', 'white', registry)!;
    expect(reading.complete).toBe(false);
    expect(focalSentence(c2, reading, registry)).toContain('not shown (sample too small to publish)');
  });
  it('export lines list every group of the table year, every group\u2019s full trend and the race basis', () => {
    const lines = coverageExportLines([c], 'Douglas County, NE', 'white', registry).join('\n');
    expect(lines).toContain('Douglas County, NE \u2014 Poverty rate (ACS 2020\u20132024), every group:');
    for (const g of ['White', 'Black', 'Hispanic', 'Asian', 'American Indian', 'Native Hawaiian', 'Two or more races', 'Other']) expect(lines).toContain(g);
    expect(lines).toContain('Trend, Black/African American: 2023 25.0%; 2024 24.1%');
    expect(lines).toContain('not carried by this source for Douglas County, NE');
    expect(lines).toContain('rank');
    expect(lines).toContain('Race basis:');
    expect(lines).not.toMatch(/NaN|undefined|Infinity|\bnull\b/);
  });
});

describe('statistical significance of a difference (90% margins of error)', () => {
  const rowsOf = (bMoe: number | null, wMoe: number | null) => [
    row('pov', 'white', 2024, 10, { moe: wMoe }), row('pov', 'black', 2024, 14, { moe: bMoe }),
  ];
  it('a ratio whose margins overlap is "not different", not "fares worse"', () => {
    // SE_b = 5 / 1.645 = 3.04, SE_w = 1 / 1.645 = 0.61, z = 4 / 3.10 = 1.29 < 1.645
    const c = at(rowsOf(5, 1));
    const t = raceTable(c, '2024', registry, 'white');
    const b = t.rows.find((x) => x.race === 'black')!;
    expect(b.ratioToReference).toBeCloseTo(1.4, 12);
    expect(b.significant).toBe(false);
    expect(b.verdict).toBe('not_different');
    const reading = focalReading(c, 'black', 'white', registry)!;
    expect(focalSentence(c, reading, registry)).toMatch(/within the margins of error/);
    expect(focalSentence(c, reading, registry)).not.toMatch(/fares worse/);
  });
  it('a ratio well outside the margins is significant and keeps its verdict', () => {
    // z = 4 / sqrt((0.5/1.645)^2 + (0.5/1.645)^2) = 4 / 0.43 = 9.3
    const c = at(rowsOf(0.5, 0.5));
    const b = raceTable(c, '2024', registry, 'white').rows.find((x) => x.race === 'black')!;
    expect(b.significant).toBe(true);
    expect(b.verdict).toBe('worse');
  });
  it('without a published margin no significance claim is made either way', () => {
    const c = at(rowsOf(null, null));
    const b = raceTable(c, '2024', registry, 'white').rows.find((x) => x.race === 'black')!;
    expect(b.significant).toBeNull();
    expect(b.verdict).toBe('worse');
  });
});

describe('review fixes', () => {
  it('without a registry the unit stays visible (percent, dollars)', () => {
    const c = Object.values(buildCoverage([row('pov', 'black', 2024, 24.1, { unit: 'percent_0_100' }), row('inc', 'black', 2024, 48000, { unit: 'usd' })], null).entries);
    const pov = c.find((e) => e.id === 'pov')!;
    const inc = c.find((e) => e.id === 'inc')!;
    expect(raceTable(pov, '2024', null).rows.find((r) => r.race === 'black')!.display).toBe('24.1%');
    expect(raceTable(inc, '2024', null).rows.find((r) => r.race === 'black')!.display).toBe('$48000');
  });
  it('the race-not-reported group stays in the coverage object (nothing hidden)', () => {
    const c = at([row('pov', 'white', 2024, 8), row('pov', 'unknown', 2024, 9)]);
    expect(c.races).toContain('unknown');
  });
});


describe('reliability standard (fix-reports/reliability-standard.md)', () => {
  const cell = (rows: CoverageRow[], race: string, year = '2024', opts: { level?: string } = {}) => {
    const cna = buildCoverage(rows, registry, opts);
    const cov = Object.values(cna.entries).find((e) => e.id === 'pov')!;
    return { cov, cell: cov.byRace[race][year] };
  };

  it('use with caution: shown as "about X (95% interval a to b)", still derivable and rankable, counted as caution', () => {
    // CV = 8 / 1.645 / 20 = 24%: between 15% and 30%
    const { cov, cell: c } = cell([row('pov', 'black', 2024, 20, { moe: 8 })], 'black');
    expect(c.reliability).toBe('use_with_caution');
    expect(c.status).toBe('published');
    expect(c.derivable).toBe(true);
    expect(cov.counts.caution).toBe(1);
    const text = raceTable(cov, '2024', registry).rows.find((r) => r.race === 'black')!.text!;
    expect(text).toMatch(/^about 20\.0% \(95% interval \d+\.\d% to \d+\.\d%\)$/);
  });

  it('a CV between 30% and 40% is unreliable: no number in the table, no text, never ranked', () => {
    // CV = 12 / 1.645 / 20 = 36%
    const { cov, cell: c } = cell([row('pov', 'black', 2024, 20, { moe: 12 }), row('pov', 'white', 2024, 8, { moe: 0.4 })], 'black');
    expect(c.reliability).toBe('unreliable');
    expect(c.value).toBeNull();
    const t = raceTable(cov, '2024', registry);
    const b = t.rows.find((r) => r.race === 'black')!;
    expect(b.value).toBeNull();
    expect(b.text).toBeNull();
    expect(b.rank).toBeNull();
    expect(b.ratioToReference).toBeNull();
    expect(JSON.stringify(t)).not.toContain('"value":20');
  });

  it('a ratio needs two derivable cells and its own CV: two caution inputs can make the ratio unreliable', () => {
    // black CV 27%, white CV 27%: ratio CV = 38% -> not enough reliable data to compare
    const { cov } = cell([row('pov', 'black', 2024, 20, { moe: 9 }), row('pov', 'white', 2024, 10, { moe: 4.5 })], 'black');
    const b = raceTable(cov, '2024', registry).rows.find((r) => r.race === 'black')!;
    expect(b.value).toBe(20);
    expect(b.derivable).toBe(true);
    expect(b.ratioToReference).toBeNull();
    expect(b.ratioNote).toBe('Not enough reliable data to compare');
    const reading = focalReading(cov, 'black', 'white', registry)!;
    expect(focalSentence(cov, reading, registry)).toMatch(/no ratio: not enough reliable data to compare/);
  });

  it('a ratio of reliable inputs carries its 95% interval into the sentence', () => {
    const { cov } = cell([row('pov', 'black', 2024, 24, { moe: 1.5 }), row('pov', 'white', 2024, 8, { moe: 0.5 })], 'black');
    const reading = focalReading(cov, 'black', 'white', registry)!;
    expect(reading.focal.ratioStatus).toBe('reliable');
    expect(focalSentence(cov, reading, registry)).toMatch(/ratio 3\.00\u00d7; 95% interval \d\.\d\d to \d\.\d\d;/);
  });

  it('a value of unknown reliability is shown with that note below state level but never compared, ranked or quoted', () => {
    // no margin of error, county level, a single race group: not derivable (all-residents at county level is)
    const rows = [row('pov', 'black', 2024, 24), row('pov', 'white', 2024, 8), row('pov', 'all', 2024, 11)];
    const cna = buildCoverage(rows, registry, { level: 'county' });
    const cov = Object.values(cna.entries).find((e) => e.id === 'pov')!;
    expect(cov.byRace.black['2024'].reliability).toBe('unknown');
    expect(cov.byRace.black['2024'].derivable).toBe(false);
    expect(cov.byRace.all['2024'].derivable).toBe(true);
    const t = raceTable(cov, '2024', registry);
    const b = t.rows.find((r) => r.race === 'black')!;
    expect(b.display).toBe('24.0%'); // visible, with its reason
    expect(b.reason).toMatch(/does not report a margin of error/);
    expect(b.text).toBeNull();
    expect(b.rank).toBeNull();
    expect(b.ratioToReference).toBeNull();
    expect(b.ratioNote).toBe('Not enough reliable data to compare');
    const reading = focalReading(cov, 'black', 'white', registry)!;
    expect(reading.complete).toBe(false);
    expect(focalSentence(cov, reading, registry)).not.toMatch(/24\.0%; White 8\.0%/);
    // at state level the same rows are derivable (the standard allows unknown there) and say so
    const st = buildCoverage(rows, registry, { level: 'state' });
    const sc = Object.values(st.entries).find((e) => e.id === 'pov')!;
    expect(sc.byRace.black['2024'].derivable).toBe(true);
    expect(raceTable(sc, '2024', registry).rows.find((r) => r.race === 'black')!.text).toBe('24.0% (reliability not reported)');
  });

  it('a group with fewer than 100 residents is thin: its rate is withheld and the Nebraska estimate is offered with the standard sentence', () => {
    const local = buildCoverage(
      [row('pov', 'black', 2024, 40, { moe: 3 }), row('pov', 'white', 2024, 8, { moe: 0.5 }), row('acs5_b01001_population', 'black', 2024, 62), row('acs5_b01001_population', 'white', 2024, 5000)],
      registry,
      { level: 'place' },
    );
    const cov = Object.values(local.entries).find((e) => e.id === 'pov')!;
    const c = cov.byRace.black['2024'];
    expect(c.thin).toBe(true);
    expect(c.groupPopulation).toBe(62);
    expect(c.value).toBeNull();
    expect(c.reason).toMatch(/fewer than 100 residents/);
    const state = buildCoverage([row('pov', 'black', 2024, 26.6, { moe: 1 }), row('pov', 'white', 2024, 8.3, { moe: 0.3 })], registry, { level: 'state' });
    const stateCov = Object.values(state.entries).find((e) => e.id === 'pov')!;
    const t = raceTable(cov, '2024', registry, 'white', { fallback: stateCov, areaName: 'Test Town' });
    const b = t.rows.find((r) => r.race === 'black')!;
    expect(b.value).toBeNull();
    expect(b.fallback!.sentence).toBe('Too few Black/African American residents in Test Town for a reliable estimate; Nebraska estimate shown instead.');
    expect(b.fallback!.text).toBe('26.6%');
    const reading = focalReading(cov, 'black', 'white', registry, null, { fallback: stateCov, areaName: 'Test Town' })!;
    expect(reading.complete).toBe(false);
    expect(focalSentence(cov, reading, registry)).toContain('Too few Black/African American residents in Test Town for a reliable estimate; Nebraska estimate shown instead. Nebraska: 26.6%');
    // counts are exempt from the thin rule (a count of 12 people is a count)
    const counts = buildCoverage([row('cnt', 'black', 2024, 12), row('acs5_b01001_population', 'black', 2024, 62)], registry, { level: 'place' });
    expect(Object.values(counts.entries).find((e) => e.id === 'cnt')!.byRace.black['2024'].thin).toBe(false);
  });

  it('with no reliable fallback the export says NO_RELIABLE_MESSAGE', () => {
    const local = buildCoverage(
      [row('pov', 'black', 2024, 40, { moe: 3 }), row('pov', 'white', 2024, 8, { moe: 0.5 }), row('acs5_b01001_population', 'black', 2024, 62)],
      registry,
      { level: 'place' },
    );
    const cov = Object.values(local.entries).find((e) => e.id === 'pov')!;
    const lines = coverageExportLines([cov], 'Test Town', 'white', registry).join('\n');
    expect(lines).toContain('Black/African American: not shown (fewer than 100 residents');
    expect(lines).toContain(NO_RELIABLE_MESSAGE);
    expect(lines).not.toMatch(/40\.0%/);
  });

  it('a group with zero residents is "no residents", not a rate of zero', () => {
    const local = buildCoverage([row('pov', 'aian', 2024, 0, { moe: 12 }), row('acs5_b01001_population', 'aian', 2024, 0)], registry, { level: 'place' });
    const c = Object.values(local.entries).find((e) => e.id === 'pov')!.byRace.aian['2024'];
    // an ACS estimate of zero residents (with a margin of error) is not a rate: no number, no derivation
    expect(c.value).toBeNull();
    expect(c.derivable).toBe(false);
    expect(c.reason).toMatch(/no residents of this group/);
    const viaSuppression = buildCoverage([row('pov', 'aian', 2024, null, { suppressed: true, suppression_reason: 'zero_population' })], registry);
    expect(Object.values(viaSuppression.entries)[0].byRace.aian['2024'].status).toBe('not_applicable');
  });

  it('every cell carries a reliability status and a derivable flag; only published, derivable cells carry a number into a ratio', () => {
    const cna = buildCoverage([row('pov', 'black', 2024, 24, { moe: 1.5 }), row('pov', 'white', 2024, 8, { moe: 0.5 }), row('pov', 'aian', 2024, 31, { suppressed: true, suppression_reason: 'low_n' })], registry);
    for (const e of Object.values(cna.entries)) {
      for (const c of enumerateCells(e)) {
        expect(typeof c.reliability).toBe('string');
        expect(typeof c.derivable).toBe('boolean');
        if (c.derivable) { expect(c.status).toBe('published'); expect(c.value).not.toBeNull(); }
        if (c.status !== 'published') expect(c.value).toBeNull();
      }
    }
  });
});

describe('ranks and statistical ties', () => {
  it('a rank says how many other groups it cannot be told apart from (90% margins), null when a margin is missing', () => {
    const c = at([row('pov', 'white', 2024, 8, { moe: 0.5 }), row('pov', 'asian', 2024, 8.4, { moe: 3 }), row('pov', 'black', 2024, 24, { moe: 1.5 })]);
    const t = raceTable(c, '2024', registry);
    const by = (g: string) => t.rows.find((r) => r.race === g)!;
    // |8 - 8.4| / sqrt((0.5/1.645)^2 + (3/1.645)^2) = 0.4 / 1.85 = 0.22 < 1.645: tied; Black differs from both
    expect(by('white').rankTies).toBe(1);
    expect(by('asian').rankTies).toBe(1);
    expect(by('black').rankTies).toBe(0);
    expect(coverageExportLines([c], 'Test', 'white', registry).join('\n')).toContain('rank 2 of 3 (1 = best; not statistically different from 1 other group)'.replace('rank 2', 'rank 2'));
    const noMoe = at([row('pov', 'white', 2024, 8), row('pov', 'black', 2024, 24)]);
    expect(raceTable(noMoe, '2024', registry).rows.find((r) => r.race === 'black')!.rankTies).toBeNull();
  });
});
