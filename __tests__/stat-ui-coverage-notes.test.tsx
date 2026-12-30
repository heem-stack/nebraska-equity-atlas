/**
 * stat-ui: honest on-site flags (lib/coverage-notes.json) driven by metadata, not typed into pages:
 *   OEWS latest year only; BEA metro income / GDP / earnings / jobs and apprenticeship / WIOA / ETA 203 "not published via API";
 *   LAUS 2025 = BLS annual average (annual_basis), 2026 blank; no CBSA level; FCC Form 477 last published June 2021.
 * Each factual claim the data can prove is checked against the data, so a note cannot outlive its fact.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';
import { encodeShard } from '@/lib/geo-shard';

jest.mock('@/components/results-choropleth-map', () => ({ __esModule: true, default: () => null }));
jest.mock('@/lib/data-registry', () => ({
  __esModule: true,
  ADDITIONAL_DATA_FILES: [{ url: '/data/zz_fixture_source_file.json', domain: 'economics', shard: true }],
}));

import ResultsClient from '@/components/results-client';
import CoverageNotes from '@/components/coverage-notes';
import { COVERAGE_NOTES, coverageNotesFor } from '@/lib/coverage-notes';
import { createRegistry, type IndicatorRegistry } from '@/lib/indicator-registry';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PUBLIC = path.join(__dirname, '..', 'public');
const readJson = (rel: string) => JSON.parse(fs.readFileSync(path.join(PUBLIC, rel), 'utf8').replace(/^\uFEFF/, ''));
const realDoc = readJson('data/indicator_registry.json') as IndicatorRegistry;
const registry = createRegistry(realDoc);
const ids = (sub: string) => Object.keys(realDoc.indicators).filter((k) => k.startsWith(sub));
const noteIds = (n: Array<{ id: string }>) => n.map((x) => x.id);

describe('the notes file', () => {
  it('is well formed: unique ids, known kinds, a rule, text, a title, evidence', () => {
    const kinds = new Set(['latest_year_only', 'annual_basis', 'not_published_via_api', 'level_not_served', 'last_published', 'starts_late', 'restricted_source', 'withdrawn']);
    expect(new Set(COVERAGE_NOTES.map((n) => n.id)).size).toBe(COVERAGE_NOTES.length);
    for (const n of COVERAGE_NOTES) {
      expect(kinds.has(n.kind)).toBe(true);
      expect(n.title.length).toBeGreaterThan(10);
      expect(n.text.length).toBeGreaterThan(40);
      expect(n.evidence.length).toBeGreaterThan(10);
      expect(Object.values(n.applies).some((r) => Array.isArray(r) && r.length > 0)).toBe(true);
      expect(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(n.title + n.text)).toBe(false);
    }
    expect(noteIds(COVERAGE_NOTES as never)).toEqual([
      'oews_latest_year_only', 'laus_2025_annual_average', 'bea_metro_not_published_via_api', 'workforce_programs_not_published_via_api', 'cbsa_level_not_served', 'fcc_form_477_last_published',
      // R-2 a11 (Phase 2 and 3 honest flags)
      'wonder_only_vital_measures', 'cancer_county_single_window', 'disability_acs_starts_2012', 'nsch_starts_2016', 'disability_services_restricted_sources',
      'medicaid_thresholds_managed_care_marketplace', 'provider_licensure_ahrf_not_loaded', 'ejscreen_cejst_withdrawn', 'environment_tract_series_only', 'kids_count_not_loaded',
      'hud_qct_dda_lists_partial', 'eda_cra_not_loaded', 'abs_year_label', 'ccd_f33_year_label', 'edfacts_after_2020_21', 'nde_education_profile_not_loaded', 'rural_classification_derived',
    ]);
  });
});

describe('coverageNotesFor matches on metadata only', () => {
  it('OEWS series (registry source) -> latest year only', () => {
    const oews = ids('bls_oews_');
    expect(oews.length).toBeGreaterThan(0);
    expect(noteIds(coverageNotesFor({ ids: oews, registry }))).toEqual(['oews_latest_year_only']);
  });
  it('LAUS series -> 2025 annual average / 2026 blank', () => {
    expect(noteIds(coverageNotesFor({ ids: ids('bls_laus_'), registry }))).toEqual(['laus_2025_annual_average']);
  });
  it('FCC Form 477 series (either id family) -> last published June 2021', () => {
    expect(noteIds(coverageNotesFor({ ids: ids('fcc477_'), registry }))).toEqual(['fcc_form_477_last_published']);
    expect(noteIds(coverageNotesFor({ ids: ids('rural_fcc_'), registry }))).toEqual(['fcc_form_477_last_published']);
  });
  it('a topic view brings its not-published-via-API flags; no topic, no flag', () => {
    expect(noteIds(coverageNotesFor({ domains: ['workforce'] }))).toEqual(['workforce_programs_not_published_via_api']);
    expect(noteIds(coverageNotesFor({ domains: ['economics'] }))).toEqual(['bea_metro_not_published_via_api']);
    expect(coverageNotesFor({ domains: ['health', 'housing'] })).toEqual([]);
    expect(coverageNotesFor({})).toEqual([]);
  });
  it('a metro-area search says the level is not served (and BEA metro), any case; a county says nothing', () => {
    expect(noteIds(coverageNotesFor({ level: 'CBSA' }))).toEqual(['bea_metro_not_published_via_api', 'cbsa_level_not_served']);
    expect(noteIds(coverageNotesFor({ level: 'msa' }))).toEqual(['bea_metro_not_published_via_api', 'cbsa_level_not_served']);
    expect(coverageNotesFor({ level: 'county' })).toEqual([]);
    expect(coverageNotesFor({ level: 'state' })).toEqual([]);
  });
  it('sources given directly work without a registry; ordinary series match nothing', () => {
    expect(noteIds(coverageNotesFor({ sources: ['U.S. Bureau of Labor Statistics, Occupational Employment and Wage Statistics (OEWS), state estimates'] }))).toEqual(['oews_latest_year_only']);
    expect(coverageNotesFor({ ids: ids('acs5_').slice(0, 20), registry })).toEqual([]);
  });
  it('hidden and superseded series, unknown ids and a registry that throws contribute nothing and never throw', () => {
    const doc: IndicatorRegistry = { schemaVersion: 1, indicators: { h: { label: 'h', domain: 'workforce', unit: 'count', decimals: 0, kind: 'count', direction: 'neutral', comparableAcrossRaces: false, source: 'Occupational Employment and Wage Statistics', hidden: true } } };
    expect(coverageNotesFor({ ids: ['h', 'nope'], registry: createRegistry(doc) })).toEqual([]);
    const broken = { get: () => { throw new TypeError('not ready'); } };
    expect(() => coverageNotesFor({ ids: ['a'], registry: broken })).not.toThrow();
    expect(coverageNotesFor({ ids: ['a'], registry: broken })).toEqual([]);
  });
});

describe('each factual claim is true of the data', () => {
  it('OEWS: every visible OEWS series has exactly one year (the single May vintage), and the note names that year', () => {
    const oews = ids('bls_oews_').map((k) => realDoc.indicators[k]);
    expect(oews.length).toBeGreaterThan(0);
    for (const m of oews) { expect(m.vintage).toMatch(/^(\d{4})-\1$/); }
    const year = String(oews[0].vintage).slice(0, 4);
    expect(COVERAGE_NOTES.find((n) => n.id === 'oews_latest_year_only')!.text).toContain(`vintage only (${year})`);
    const rows = readJson('data/geo_indicators_workforce_bls_oews_state_2010_2025.json') as Array<{ year: number }>;
    expect(new Set((Array.isArray(rows) ? rows : []).map((r) => r.year))).toEqual(new Set([Number(year)]));
  });
  it('CBSA: the shard index lists no cbsa, msa or metro level, and no served level is a metro level', () => {
    const levels = Object.keys(readJson('data/geo_shards/index.json').levels);
    expect(levels.some((l) => /cbsa|msa|metro/i.test(l))).toBe(false);
  });
  it('LAUS: the only annual_basis rows are 2025, all marked bls_published_annual_average; the main file has no live 2026 value', () => {
    const rows = readJson('data/geo_indicators_workforce_bls_laus_annual_2010_2026.json') as Array<{ year: number; annual_basis?: string; suppressed?: boolean; value: number | null }>;
    const basis = rows.filter((r) => r.annual_basis);
    expect(basis.length).toBeGreaterThan(0);
    expect(new Set(basis.map((r) => r.year))).toEqual(new Set([2025]));
    expect(new Set(basis.map((r) => r.annual_basis))).toEqual(new Set(['bls_published_annual_average']));
    expect(rows.filter((r) => r.year === 2026 && !r.suppressed && r.value != null)).toEqual([]);
  });
  it('FCC Form 477: no series of that source reports a year after 2021', () => {
    const fcc = Object.entries(realDoc.indicators).filter(([, m]) => /FCC Form 477/.test(m.source ?? ''));
    expect(fcc.length).toBeGreaterThan(0);
    for (const [, m] of fcc) if (m.vintage) expect(Number(String(m.vintage).slice(-4))).toBeLessThanOrEqual(2021);
    const rows = readJson('data/geo_indicators_econdev_place_fcc477_county_place_2016_2021.json') as Array<{ year: number | string }>;
    expect(Math.max(...rows.map((r) => Number(r.year)))).toBe(2021);
  });
});

// ── R-2 a11: Phase 2 and 3 honest flags ──────────────────────────────────────────────────────────────────────────────────
describe('Phase 2 and 3 flags: matched on the source or topic on screen, each claim checked against the data', () => {
  const ALL = Object.entries(realDoc.indicators).filter(([, m]) => !m.hidden && !m.supersededBy);
  const withSource = (re: RegExp) => ALL.filter(([, m]) => re.test(m.source ?? '')).map(([k]) => k);
  const firesOn = (idList: string[]) => noteIds(coverageNotesFor({ ids: idList.slice(0, 40), registry }));
  const note = (id: string) => COVERAGE_NOTES.find((n) => n.id === id)!;
  const vintageStarts = (idList: string[]) => idList.map((k) => Number(String(realDoc.indicators[k].vintage ?? '').match(/\d{4}/)?.[0] ?? NaN));

  it('every new note has a plain-word title and no id, file name or emoji in its text', () => {
    for (const n of COVERAGE_NOTES.slice(6)) {
      expect(n.text).not.toMatch(/[a-z]+_[a-z0-9_]+|\.json|\.csv/);
      expect(n.text.length).toBeLessThan(700);
    }
  });

  it('cancer: a county series carries one window only (2019-2023 incidence, 2020-2024 deaths), as the note says', () => {
    const shard = readJson('data/geo_shards/county/31055.health.json') as { ind: string[][]; rows: Array<[number, number, number | string]> };
    const years = (id: string) => { const i = shard.ind.findIndex((x) => x[0] === id); return Array.from(new Set(shard.rows.filter((r) => r[0] === i).map((r) => r[2]))); };
    expect(years('cancer.incidence_count_5yr.all_sites')).toEqual(['2019-2023']);
    expect(years('cancer.mortality_count_5yr.all_sites')).toEqual(['2020-2024']);
    expect(note('cancer_county_single_window').text).toContain('2019-2023');
    expect(note('cancer_county_single_window').text).toContain('2020-2024');
    expect(firesOn(withSource(/U\.S\. Cancer Statistics/))).toContain('cancer_county_single_window');
    expect(firesOn(withSource(/American Community Survey 1-Year/))).not.toContain('cancer_county_single_window');
  });

  it('WONDER-only vital measures: shown with vital-statistics sources, not with ACS series', () => {
    const vital = withSource(/National Vital Statistics System|CDC WONDER/);
    expect(vital.length).toBeGreaterThan(50);
    expect(firesOn(vital)).toContain('wonder_only_vital_measures');
    expect(firesOn(withSource(/American Community Survey 5-Year Estimates \(api/))).not.toContain('wonder_only_vital_measures');
  });

  it('disability: every ACS disability series starts in 2012 or later, as the note says', () => {
    const b18 = withSource(/5-Year Estimates, table\(s\) [BC]18/);
    expect(b18.length).toBeGreaterThan(50);
    expect(Math.min(...vintageStarts(b18))).toBeGreaterThanOrEqual(2012);
    expect(firesOn(b18)).toContain('disability_acs_starts_2012');
    expect(note('disability_acs_starts_2012').text).toContain('2008-2012');
  });

  it('NSCH: every series starts in 2016 or later', () => {
    const nsch = withSource(/National Survey of Children's Health/);
    expect(nsch.length).toBeGreaterThan(50);
    expect(Math.min(...vintageStarts(nsch))).toBeGreaterThanOrEqual(2016);
    expect(firesOn(nsch)).toContain('nsch_starts_2016');
  });

  it('Medicaid: managed care and Marketplace series start in 2016; the note shows on the health insurance topic', () => {
    const mc = withSource(/Managed Care Enrollment|Health Insurance Exchanges/);
    expect(mc.length).toBeGreaterThan(5);
    expect(Math.min(...vintageStarts(mc))).toBeGreaterThanOrEqual(2016);
    expect(noteIds(coverageNotesFor({ domains: ['health_insurance'] }))).toEqual(['medicaid_thresholds_managed_care_marketplace']);
  });

  it('providers: NPI-registry and HRSA series show the licensure and AHRF flag', () => {
    const prov = withSource(/National Plan and Provider Enumeration System|Health Professional Shortage Area/);
    expect(prov.length).toBeGreaterThan(50);
    expect(firesOn(prov)).toContain('provider_licensure_ahrf_not_loaded');
  });

  it('environment: the topic brings the EJScreen and CEJST withdrawal; tract-only series bring the place and ZIP flag; no series is an EJScreen or CEJST series', () => {
    expect(noteIds(coverageNotesFor({ domains: ['environmental_health'] }))).toContain('ejscreen_cejst_withdrawn');
    expect(ALL.filter(([, m]) => /EJScreen|CEJST|Climate and Economic Justice/i.test(m.source ?? ''))).toEqual([]);
    const tractOnly = withSource(/Environmental Justice Index|National Risk Index|Social Vulnerability Index/);
    expect(tractOnly.length).toBeGreaterThan(50);
    expect(firesOn(tractOnly)).toContain('environment_tract_series_only');
  });

  it('KIDS COUNT: the note shows with the Annie E. Casey series', () => {
    const k = withSource(/KidsCount/);
    expect(k.length).toBeGreaterThan(5);
    expect(firesOn(k)).toContain('kids_count_not_loaded');
  });

  it('HUD QCT: the registry has no DDA series, and the QCT source names only the 2024, 2025 and 2027 lists the note names', () => {
    const qct = withSource(/Qualified Census Tracts/);
    expect(qct.length).toBeGreaterThan(0);
    expect(ALL.filter(([, m]) => /Difficult Development/i.test((m.source ?? '') + (m.label ?? '')))).toEqual([]);
    expect(realDoc.indicators[qct[0]].source).toMatch(/2024, 2025, 2027/);
    expect(note('hud_qct_dda_lists_partial').text).toContain('2024, 2025 and 2027');
    expect(firesOn(qct)).toContain('hud_qct_dda_lists_partial');
  });

  it('EDA and CRA: no series of either exists; the note shows with the place-based designation series', () => {
    expect(ALL.filter(([, m]) => /Economic Development Administration|Community Reinvestment Act|CRA aggregate/i.test(m.source ?? ''))).toEqual([]);
    expect(firesOn(withSource(/New Markets Tax Credit|Qualified Opportunity Zones/))).toContain('eda_cra_not_loaded');
  });

  it('ABS: every ABS series is labelled by the API release year (2017-2024), and the note says the reference year is not stated for each label', () => {
    const abs = withSource(/Annual Business Survey \(ABS\)/);
    expect(abs.length).toBeGreaterThan(10);
    for (const k of abs) expect(String(realDoc.indicators[k].vintage)).toMatch(/^2017-2024/);
    expect(firesOn(abs)).toContain('abs_year_label');
    expect(firesOn(withSource(/Business Dynamics Statistics/))).not.toContain('abs_year_label');
    expect(note('abs_year_label').text).toMatch(/reference year/);
  });

  it('CCD F-33: every finance series is labelled by the fall year, fiscal year minus 1, and the note gives the FY2024 = 2023 example', () => {
    const f33 = withSource(/School District Finance Survey \(F-33\)/);
    expect(f33.length).toBe(13);
    for (const k of f33) expect(String(realDoc.indicators[k].vintage)).toMatch(/fiscal year minus 1 \(FY2024 = 2023\)/);
    expect(firesOn(f33)).toContain('ccd_f33_year_label');
    expect(firesOn(withSource(/NCES Common Core of Data \(CCD\) via the Urban/))).not.toContain('ccd_f33_year_label');
    expect(note('ccd_f33_year_label').text).toContain('fiscal year 2024');
  });

  it('EDFacts: assessment series end with 2020-21 and graduation series with 2019-20, as the note says', () => {
    const assess = withSource(/EDFacts state assessment/);
    const acgr = withSource(/EDFacts adjusted cohort/);
    expect(assess.length).toBeGreaterThan(5);
    for (const k of assess) expect(String(realDoc.indicators[k].vintage)).toMatch(/to 2018-19 and 2020-21/);
    for (const k of acgr) expect(String(realDoc.indicators[k].vintage)).toMatch(/to 2019-20/);
    expect(firesOn([...assess, ...acgr])).toContain('edfacts_after_2020_21');
  });

  it('Nebraska Education Profile: the education topic brings the flag', () => {
    expect(noteIds(coverageNotesFor({ domains: ['education'] }))).toContain('nde_education_profile_not_loaded');
  });

  it('rural: the pooled rural series bring the derived-classification flag', () => {
    const rural = withSource(/aggregated by topic-rural-data/);
    expect(rural.length).toBeGreaterThan(0);
    expect(firesOn(rural)).toContain('rural_classification_derived');
  });
});

describe('<CoverageNotes />', () => {
  const render = async (props: React.ComponentProps<typeof CoverageNotes>) => {
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(<CoverageNotes {...props} />); });
    const out = { html: container.innerHTML, notes: Array.from(container.querySelectorAll('[data-coverage-note]')).map((p) => ({ id: p.getAttribute('data-coverage-note'), text: (p.textContent ?? '').replace(/\s+/g, ' ') })) };
    act(() => root.unmount()); container.remove(); return out;
  };
  it('prints each applicable note with its title and text from the file', async () => {
    const r = await render({ ids: ids('bls_laus_'), domains: ['workforce'], registry });
    expect(r.notes.map((n) => n.id)).toEqual(['laus_2025_annual_average', 'workforce_programs_not_published_via_api']);
    expect(r.notes[0].text).toContain('Unemployment (LAUS): 2025 is the BLS annual average, 2026 is blank:');
    expect(r.notes[1].text).toContain('ETA 203');
    expect(r.notes[1].text).toContain('not published via');
  });
  it('renders nothing when no note applies', async () => {
    expect((await render({ ids: ids('acs5_').slice(0, 5), domains: ['health'], level: 'county', registry })).html).toBe('');
  });
});

describe('every screen carries the flags', () => {
  const read = (rel: string) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
  it('Analyze, trends, Compare, Downloads and Results render <CoverageNotes />', () => {
    expect(read('components/analyze-client.tsx')).toMatch(/<CoverageNotes ids=\{toolIndicatorIds\} domains=/);
    expect(read('app/analyze/trends/trends-client.tsx')).toMatch(/<CoverageNotes ids=\{indicatorId \? \[indicatorId\] : \[\]\}/);
    expect(read('app/analyze/compare/compare-client.tsx')).toMatch(/<CoverageNotes ids=\{activeIds\} registry=\{registry\} \/>/);
    expect(read('components/downloads-client.tsx')).toMatch(/<CoverageNotes ids=\{pageGroups\.flatMap/);
    expect(read('components/results-client.tsx')).toMatch(/<CoverageNotes sources=\{coverageSources\} domains=\{coverageDomains\}/);
  });
  it('no page types the sentences', () => {
    for (const f of ['components/analyze-client.tsx', 'app/analyze/trends/trends-client.tsx', 'app/analyze/compare/compare-client.tsx', 'components/downloads-client.tsx', 'components/results-client.tsx', 'components/coverage-notes.tsx']) {
      expect(read(f)).not.toMatch(/May 2025 vintage|not published via the Department|Form 477 area table, which was last/);
    }
  });
});

// ── Results, rendered: the flag follows the source of the series on screen ───────────────────────────────────────────────
const REG_DOC: IndicatorRegistry = {
  schemaVersion: 1,
  indicators: {
    zz_laus_rate: { label: 'Zz Unemployment rate (LAUS)', domain: 'economics', unit: 'percent_0_100', decimals: 1, kind: 'share', direction: 'lower_better', comparableAcrossRaces: true, source: 'U.S. Bureau of Labor Statistics, Local Area Unemployment Statistics (LAUS), public data API' },
    zz_plain_rate: { label: 'Zz Plain rate', domain: 'economics', unit: 'percent_0_100', decimals: 1, kind: 'share', direction: 'lower_better', comparableAcrossRaces: true, source: 'U.S. Census Bureau, American Community Survey' },
  },
};
const cell = (id: string, label: string, race: string, value: number) => ({
  indicator_id: id, indicator: label, domain: 'economics', unit: 'percent_0_100', race_group: race, value, year: 2022, geography_id: '31005', geography_level: 'county', moe: 1,
});
const FIXTURE = encodeShard({ level: 'county', id: '31005', gid: '31005' }, [
  cell('zz_laus_rate', 'Zz Unemployment rate (LAUS)', 'all', 4), cell('zz_laus_rate', 'Zz Unemployment rate (LAUS)', 'white', 3.5), cell('zz_laus_rate', 'Zz Unemployment rate (LAUS)', 'black', 6),
]);
const FIXTURE_PLAIN = encodeShard({ level: 'county', id: '31005', gid: '31005' }, [
  cell('zz_plain_rate', 'Zz Plain rate', 'all', 4), cell('zz_plain_rate', 'Zz Plain rate', 'white', 3.5), cell('zz_plain_rate', 'Zz Plain rate', 'black', 6),
]);
const cache = new Map<string, unknown>();
const serve = (shard: unknown) => {
  (global as unknown as { fetch: unknown }).fetch = async (url: string) => {
    const u = String(url).split('?')[0];
    const notFound = { ok: false, status: 404, json: async () => { throw new Error('404'); } };
    if (u === '/data/indicator_registry.json') return { ok: true, status: 200, json: async () => REG_DOC };
    if (u === '/data/geo_shards/index.json') return { ok: true, status: 200, json: async () => ({ levels: { county: { '31005': { rows: 3 } } } }) };
    if (u === '/data/geo_shards/county/31005.json') return { ok: true, status: 200, json: async () => shard };
    if (u.startsWith('/data/geo_shards/')) return notFound;
    const file = path.join(PUBLIC, u);
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return notFound;
    if (!cache.has(file)) cache.set(file, JSON.parse(fs.readFileSync(file, 'utf8')));
    return { ok: true, status: 200, json: async () => cache.get(file) };
  };
};

async function mountResults() {
  const container = document.createElement('div'); document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(<ResultsClient geo="31005" geoType="county" geos={undefined} races={[]} domains={[]} fundingProgram="" />); });
  const deadline = Date.now() + 120_000;
  while (!container.querySelector('#results-headline') && Date.now() < deadline) await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
  await act(async () => { await new Promise((r) => setTimeout(r, 800)); });
  return { container, root };
}

describe('ResultsClient shows the flag for the sources on screen', () => {
  let m: { container: HTMLElement; root: Root };
  afterEach(() => { act(() => m.root.unmount()); m.container.remove(); });
  it('a LAUS-sourced series brings the LAUS note; an ordinary series brings none', async () => {
    serve(FIXTURE);
    m = await mountResults();
    expect(Array.from(m.container.querySelectorAll('[data-coverage-note]')).map((p) => p.getAttribute('data-coverage-note'))).toEqual(['laus_2025_annual_average']);
    expect(m.container.textContent).toContain('2026 is blank');
  }, 150_000);
  it('an ordinary series shows no coverage note', async () => {
    serve(FIXTURE_PLAIN);
    m = await mountResults();
    expect(m.container.querySelector('[data-testid="coverage-notes"]')).toBeNull();
  }, 150_000);
});

// ── stat-ui-1: why a figure is missing, on Analyze, trends and Downloads ───────────────────────────────────────────────
import { unpublishedFigureLine, groupsWithoutLine, type AvailabilityData } from '@/lib/cell-availability';

describe('unpublished figures say why (Analyze cards, trend lines)', () => {
  const data: AvailabilityData = {
    published: { ind_a: { county: { white: 10 }, state: { white: 4, black: 3 } } },
    suppressed: { ind_a: { county: { black: { suppressed: 5, reasons: { low_n: 5 } } } }, ind_b: { county: { aian: { suppressed: 2, reasons: { low_n: 2 } } } } },
  };
  it('a card line carries the pipeline reason, and falls back (null) when the files are not loaded or do not know the series', () => {
    expect(unpublishedFigureLine(data, 'ind_a', 'county', 'black', 'Douglas County, NE', 'Black')).toBe('Not published for Douglas County, NE for Black \u2014 Suppressed by the source (small numbers)');
    expect(unpublishedFigureLine(data, 'ind_a', 'county', 'asian', 'Douglas County, NE', 'Asian')).toMatch(/Not published by the source for this group$/);
    expect(unpublishedFigureLine(null, 'ind_a', 'county', 'black', 'Douglas County, NE', 'Black')).toBeNull();
    expect(unpublishedFigureLine(data, 'unknown_id', 'county', 'black', 'Douglas County, NE', 'Black')).toBeNull();
  });
  it('a trend lists each group without a line with its reason, and nothing for groups plotted or unknown', () => {
    const races = ['black', 'white', 'asian'];
    const out = groupsWithoutLine(data, 'ind_a', 'county', races, new Set(['white']), (r) => r.toUpperCase());
    expect(out.map((g) => [g.race, g.kind])).toEqual([['black', 'suppressed_small_numbers'], ['asian', 'not_published']]);
    expect(out[0].text).toBe('Suppressed by the source (small numbers)');
    expect(groupsWithoutLine(null, 'ind_a', 'county', races, new Set(), (r) => r)).toEqual([]);
    expect(groupsWithoutLine(data, 'zzz', 'county', races, new Set(), (r) => r)).toEqual([]);
  });
  it('the screens use them', () => {
    const read = (rel: string) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
    expect(read('components/analyze-client.tsx')).toMatch(/unpublishedFigureLine\(availability, id,/);
    expect(read('components/analyze-client.tsx')).toMatch(/\?\? `Not published for \$\{place\} for \$\{fLabel\} \(small group, suppressed or unreliable estimate\)`/);
    expect(read('app/analyze/trends/trends-client.tsx')).toMatch(/groupsWithoutLine\(availability, indicatorId, 'state'/);
    expect(read('app/analyze/trends/trends-client.tsx')).toMatch(/data-testid="trend-no-line"/);
    expect(read('components/downloads-client.tsx')).toMatch(/with no row in a file has no value to export/);
  });
});
