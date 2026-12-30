/**
 * stat-ui (topic-race-counts-19): what a race group is CALLED on screen.
 *   1. Asian and Pacific Islander COMBINED series (USCS incidence / stage / pre-2018 mortality, Medicaid HCBS T-MSIS, NAEP before 2011)
 *      are served under the race key 'asian': the screen must say 'Asian and Pacific Islander combined'. Driven by
 *      lib/race-group-labels.json + registry metadata (id prefix, source) + the period of the figure, never typed into a page.
 *   2. 'Mixed/other' (and Multiracial, More than one race ...) is the ACS group 'Two or more races'; 'People of color' is
 *      never a group name.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';
import { encodeShard } from '@/lib/geo-shard';

jest.mock('@/components/results-choropleth-map', () => ({ __esModule: true, default: () => null }));
jest.mock('@/lib/data-registry', () => ({
  __esModule: true,
  ADDITIONAL_DATA_FILES: [{ url: '/data/zz_fixture_source_file.json', domain: 'health', shard: true }],
}));

import ResultsClient from '@/components/results-client';
import RaceGroupNote from '@/components/race-group-note';
import { exportRaceLabel } from '@/components/downloads-client';
import {
  RACE_GROUP_RULES,
  displayRaceName,
  periodStartYear,
  raceGroupMatch,
  raceGroupNotesFor,
  raceLabelFor,
  TWO_OR_MORE_RACES_LABEL,
  PEOPLE_OF_COLOR_COMPOSITE_LABEL,
  PEOPLE_OF_COLOR_DEFINED_LABEL,
  ASIAN_PACIFIC_ISLANDER_COMBINED_LABEL,
} from '@/lib/race-labels';
import { RACE_LABELS, getRaceLabel } from '@/lib/canonical/race';
import { createRegistry, type IndicatorRegistry } from '@/lib/indicator-registry';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const readJson = (rel: string) => JSON.parse(fs.readFileSync(path.join(PUBLIC, rel), 'utf8').replace(/^\uFEFF/, ''));
const realDoc = readJson('data/indicator_registry.json') as IndicatorRegistry;
const registry = createRegistry(realDoc);
const idsWith = (prefix: string) => Object.keys(realDoc.indicators).filter((k) => k.startsWith(prefix));
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('Two or more races', () => {
  it('every raw label for the multiracial group reads Two or more races', () => {
    for (const raw of ['Mixed/other', 'mixed/other', 'Mixed / Other', 'Multiracial', 'Multiracial NH', 'More than one race', 'Multiple races', 'Two or More Races', 'Other/Multiracial', 'Multiracial, non-Hispanic']) {
      expect(displayRaceName(raw)).toBe('Two or more races');
    }
    // the race key decides when the raw label is something else entirely (the files that label the key 'Mixed/other')
    expect(displayRaceName('Whatever the file said', 'multiracial')).toBe('Two or more races');
  });
  it('labels of other groups are left alone', () => {
    for (const raw of ['Asian American', 'Black', 'Other', 'Latino', 'White', 'Native American', 'Pacific Islander']) {
      expect(displayRaceName(raw)).toBe(raw);
    }
  });
  it('the canonical label table (Results chips, columns, forest plot, gap table) says it', () => {
    expect(RACE_LABELS.multiracial).toBe('Two or more races');
    expect(getRaceLabel('multiracial')).toBe('Two or more races');
    expect(raceLabelFor('multiracial')).toBe('Two or more races');
  });
  it('no label table anywhere names a group Mixed/other, Multiracial or People of color', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
        const rel = `${dir}/${e.name}`;
        if (e.isDirectory()) { walk(rel); continue; }
        if (!/\.(ts|tsx)$/.test(e.name)) continue;
        const src = read(rel);
        // a property that LABELS a race key: multiracial: '...' / people_of_color: '...' (quoted text, not a key or a colour)
        for (const m of src.matchAll(/\b(multiracial|multi|people_of_color|poc)\s*:\s*'([^']*)'/g)) {
          const v = m[2];
          if (/^#/.test(v) || v === 'multiracial' || v === 'multi' || v === 'people_of_color' || v === 'poc') continue;
          if (/mixed|multiracial|people of colou?r|^multi\.?$|^poc$/i.test(v)) offenders.push(`${rel}: ${m[0]}`);
        }
      }
    };
    for (const d of ['lib', 'components', 'app']) walk(d);
    expect(offenders).toEqual([]);
  });
  it('Analyze and Downloads show the group as Two or more races', () => {
    expect(read('components/analyze-client.tsx')).not.toMatch(/:\s*'Multiracial'/);
    expect(read('components/analyze-client.tsx')).toMatch(/multiracial: 'Two or more races'/);
    expect(read('components/downloads-client.tsx')).toMatch(/label: TWO_OR_MORE_RACES_LABEL/);
  });
});

describe('People of color is never a group name', () => {
  it('the composite has a neutral name and the canonical table uses it', () => {
    expect(PEOPLE_OF_COLOR_COMPOSITE_LABEL).toBe('Composite of groups of color (definition not published by the source)');
    expect(PEOPLE_OF_COLOR_DEFINED_LABEL).toBe('People of color (all groups other than non-Hispanic White, per source)');
    expect(RACE_LABELS.people_of_color).toBe(PEOPLE_OF_COLOR_COMPOSITE_LABEL);
    expect(displayRaceName('People of color')).toBe(PEOPLE_OF_COLOR_COMPOSITE_LABEL);
    expect(displayRaceName('x', 'people_of_color')).toBe(PEOPLE_OF_COLOR_COMPOSITE_LABEL);
  });
});

describe('the combined-group rules (lib/race-group-labels.json)', () => {
  it('are well formed and say what they are for', () => {
    expect(new Set(RACE_GROUP_RULES.map((r) => r.id)).size).toBe(RACE_GROUP_RULES.length);
    for (const r of RACE_GROUP_RULES) {
      expect(['asian', 'people_of_color']).toContain(r.race);
      if (r.race === 'asian') expect(r.label).toBe(ASIAN_PACIFIC_ISLANDER_COMBINED_LABEL);
      if (!r.fallback) expect((r.applies.idPrefixes?.length ?? 0) + (r.applies.source?.length ?? 0) + (r.applies.idPatterns?.length ?? 0)).toBeGreaterThan(0);
      expect(r.note.length).toBeGreaterThan(60);
      expect(r.evidence.length).toBeGreaterThan(20);
      expect(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(r.note)).toBe(false);
    }
  });
  it('every rule is anchored in the real registry (no dead rule)', () => {
    for (const r of RACE_GROUP_RULES.filter((x) => !x.fallback)) {
      const byPrefix = (r.applies.idPrefixes ?? []).some((p) => idsWith(p).length > 0);
      const bySource = (r.applies.source ?? []).some((s) => Object.values(realDoc.indicators).some((e) => (e.source ?? '').toLowerCase().includes(s.toLowerCase())));
      const byPattern = (r.applies.idPatterns ?? []).some((p) => Object.keys(realDoc.indicators).some((id) => new RegExp(p, 'i').test(id)));
      expect(byPrefix || bySource || byPattern).toBe(true);
    }
  });
  it('USCS incidence and stage: combined for every period', () => {
    const id = idsWith('cancer.incidence_rate_5yr.')[0] ?? idsWith('cancer.incidence_')[0];
    expect(id).toBeTruthy();
    expect(raceGroupMatch(id, 'asian', { registry, year: 2023 })?.certain).toBe(true);
    expect(raceGroupMatch(id, 'asian', { registry, year: '2019-2023' })?.certain).toBe(true);
    expect(raceGroupMatch(id, 'asian', { registry })?.certain).toBe(true);
    expect(raceLabelFor('asian', { indicatorId: id, registry, year: '2019-2023' })).toBe('Asian and Pacific Islander combined');
    const stage = idsWith('cancer.late_stage_')[0];
    expect(stage).toBeTruthy();
    expect(raceGroupMatch(stage, 'asian', { registry })?.certain).toBe(true);
  });
  it('USCS mortality: combined only for periods starting before 2018 (Asian alone is published from 2018)', () => {
    const id = idsWith('cancer.mortality_')[0];
    expect(id).toBeTruthy();
    expect(raceGroupMatch(id, 'asian', { registry, year: '2019-2023' })).toBeNull();
    expect(raceGroupMatch(id, 'asian', { registry, year: 2018 })).toBeNull();
    expect(raceGroupMatch(id, 'asian', { registry, year: '2014-2018' })?.certain).toBe(true);
    expect(raceGroupMatch(id, 'asian', { registry, year: 2016 })?.certain).toBe(true);
    // year unknown: the series is combined only in some years, so the label says so instead of claiming either
    const unknown = raceGroupMatch(id, 'asian', { registry });
    expect(unknown?.certain).toBe(false);
    expect(raceLabelFor('asian', { indicatorId: id, registry })).toBe('Asian (Asian and Pacific Islander combined before 2018)');
    expect(raceLabelFor('asian', { indicatorId: id, registry, year: '2019-2023' })).toBe('Asian');
  });
  it('NAEP: combined before 2011, Asian alone from 2011 (matched on the registry source)', () => {
    const naep = Object.entries(realDoc.indicators).find(([, e]) => /National Assessment of Educational Progress/.test(e.source ?? ''));
    expect(naep).toBeTruthy();
    const id = naep![0];
    expect(raceGroupMatch(id, 'asian', { registry, year: 2009 })?.certain).toBe(true);
    expect(raceGroupMatch(id, 'asian', { registry, year: 2010 })?.certain).toBe(true);
    expect(raceGroupMatch(id, 'asian', { registry, year: 2011 })).toBeNull();
    expect(raceGroupMatch(id, 'asian', { registry, year: 2024 })).toBeNull();
    expect(raceLabelFor('asian', { indicatorId: id, registry, year: 1996 })).toBe('Asian and Pacific Islander combined');
  });
  it('Medicaid HCBS (T-MSIS Analytic Files): combined in every year', () => {
    const taf = Object.entries(realDoc.indicators).find(([, e]) => /T-MSIS Analytic Files/.test(e.source ?? ''));
    expect(taf).toBeTruthy();
    expect(raceGroupMatch(taf![0], 'asian', { registry, year: 2021 })?.certain).toBe(true);
  });
  it('other groups, other series and a registry that cannot answer are never renamed', () => {
    const cancer = idsWith('cancer.incidence_')[0];
    expect(raceGroupMatch(cancer, 'black', { registry })).toBeNull();
    expect(raceGroupMatch(cancer, 'multiracial', { registry })).toBeNull();
    expect(raceGroupMatch('acs5_2024.uninsured', 'asian', { registry, year: 2023 })).toBeNull();
    expect(raceLabelFor('asian', { indicatorId: 'acs5_2024.uninsured', registry, year: 2023 })).toBe('Asian');
    expect(raceGroupMatch('zz_unknown', 'asian', { registry: { get: () => { throw new Error('boom'); } }, year: 2020 })).toBeNull();
    expect(raceGroupMatch(null, 'asian')).toBeNull();
    expect(raceGroupNotesFor(['zz_unknown'], { get: () => { throw new Error('boom'); } })).toEqual([]);
  });
  it('periodStartYear reads the first year of a period', () => {
    expect(periodStartYear(2018)).toBe(2018);
    expect(periodStartYear('2014-2018')).toBe(2014);
    expect(periodStartYear('2007-08 school year')).toBe(2007);
    expect(periodStartYear(null)).toBeNull();
    expect(periodStartYear('n/a')).toBeNull();
  });
});

describe('<RaceGroupNote />', () => {
  let root: Root; let container: HTMLElement;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });
  const render = async (ids: string[]) => { await act(async () => { root.render(<RaceGroupNote ids={ids} registry={registry} />); }); return container.innerHTML; };

  it('names the combined group for a cancer incidence series', async () => {
    await render([idsWith('cancer.incidence_')[0]]);
    const note = container.querySelector('[data-testid="race-group-note"]');
    expect(note).not.toBeNull();
    expect(note!.textContent).toContain('Asian and Pacific Islander combined');
    expect(note!.textContent).toContain('not Asian alone');
    expect(container.querySelectorAll('[data-race-group-note]').length).toBe(1);
  });
  it('names each combined series once, whatever the number of indicators', async () => {
    const many = [...idsWith('cancer.incidence_').slice(0, 5), ...idsWith('cancer.late_stage_').slice(0, 3)];
    await render(many);
    expect(Array.from(container.querySelectorAll('[data-race-group-note]')).map((p) => p.getAttribute('data-race-group-note'))).toEqual(['uscs_incidence_api_combined']);
  });
  it('renders nothing for a series that publishes Asian alone', async () => {
    expect(await render(['acs5_2024.uninsured'])).toBe('');
  });
  it('every screen that shows race groups carries it', () => {
    expect(read('components/analyze-client.tsx')).toMatch(/<RaceGroupNote ids=\{toolIndicatorIds\} \/>/);
    expect(read('app/analyze/trends/trends-client.tsx')).toMatch(/<RaceGroupNote ids=\{\[indicatorId\]\} registry=\{registry\} \/>/);
    expect(read('app/analyze/compare/compare-client.tsx')).toMatch(/<RaceGroupNote ids=\{activeIds\} registry=\{registry\} \/>/);
    expect(read('components/downloads-client.tsx')).toMatch(/<RaceGroupNote ids=\{pageGroups\.flatMap/);
    expect(read('components/results-client.tsx')).toMatch(/<RaceGroupNote races=\{\['asian', 'people_of_color'\]/);
  });
});

// ── Results, rendered ─────────────────────────────────────────────────────────────────────────────────────────────────
const REG_DOC: IndicatorRegistry = {
  schemaVersion: 1,
  indicators: {
    'cancer.incidence_rate_5yr.zz_all_sites': { label: 'Zz cancer incidence rate', domain: 'health', unit: 'rate_per_100k', decimals: 1, kind: 'rate', direction: 'lower_better', comparableAcrossRaces: true, source: 'CDC U.S. Cancer Statistics Data Visualizations (gis.cdc.gov/Cancer/USCS)' },
    zz_nea_rate: { label: 'Zz NEA rate', domain: 'health', unit: 'percent_0_100', decimals: 1, kind: 'share', direction: 'lower_better', comparableAcrossRaces: true, source: 'National Equity Atlas (PolicyLink and USC Equity Research Institute), Zz' },
    zz_plain_rate: { label: 'Zz Plain rate', domain: 'health', unit: 'percent_0_100', decimals: 1, kind: 'share', direction: 'lower_better', comparableAcrossRaces: true, source: 'U.S. Census Bureau, American Community Survey' },
  },
};
const cell = (id: string, label: string, race: string, raw: string, value: number) => ({
  indicator_id: id, indicator: label, domain: 'health', unit: id.startsWith('cancer') ? 'rate_per_100k' : 'percent_0_100', race_group: race, raceth_label: raw, value, year: 2022, geography_id: '31005', geography_level: 'county', moe: 1,
});
const rowsFor = (id: string, label: string) => [
  cell(id, label, 'all', 'All', 400), cell(id, label, 'white', 'White', 420), cell(id, label, 'black', 'Black', 450),
  cell(id, label, 'asian', 'Asian American', 300), cell(id, label, 'multiracial', 'Mixed/other', 380),
];
const FIXTURE_CANCER = encodeShard({ level: 'county', id: '31005', gid: '31005' }, rowsFor('cancer.incidence_rate_5yr.zz_all_sites', 'Zz cancer incidence rate'));
const pocRows = (id: string, label: string) => [...rowsFor(id, label), cell(id, label, 'people_of_color', 'People of color', 410)];
const FIXTURE_NEA = encodeShard({ level: 'county', id: '31005', gid: '31005' }, pocRows('zz_nea_rate', 'Zz NEA rate'));
const FIXTURE_UNDEFINED = encodeShard({ level: 'county', id: '31005', gid: '31005' }, pocRows('zz_plain_rate', 'Zz Plain rate'));
const FIXTURE_PLAIN = encodeShard({ level: 'county', id: '31005', gid: '31005' }, rowsFor('zz_plain_rate', 'Zz Plain rate'));
const fileCache = new Map<string, unknown>();
const serve = (shard: unknown) => {
  (global as unknown as { fetch: unknown }).fetch = async (url: string) => {
    const u = String(url).split('?')[0];
    const notFound = { ok: false, status: 404, json: async () => { throw new Error('404'); } };
    if (u === '/data/indicator_registry.json') return { ok: true, status: 200, json: async () => REG_DOC };
    if (u === '/data/geo_shards/index.json') return { ok: true, status: 200, json: async () => ({ levels: { county: { '31005': { rows: 5 } } } }) };
    if (u === '/data/geo_shards/county/31005.json') return { ok: true, status: 200, json: async () => shard };
    if (u.startsWith('/data/geo_shards/')) return notFound;
    const file = path.join(PUBLIC, u);
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return notFound;
    if (!fileCache.has(file)) fileCache.set(file, JSON.parse(fs.readFileSync(file, 'utf8')));
    return { ok: true, status: 200, json: async () => fileCache.get(file) };
  };
};
async function mountResults(races: string[] = ['asian', 'multiracial']) {
  const container = document.createElement('div'); document.body.appendChild(container);
  const rootEl = createRoot(container);
  await act(async () => { rootEl.render(<ResultsClient geo="31005" geoType="county" geos={undefined} races={races} domains={[]} fundingProgram="" />); });
  const deadline = Date.now() + 120_000;
  while (!container.querySelector('#results-headline') && Date.now() < deadline) await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
  await act(async () => { await new Promise((r) => setTimeout(r, 800)); });
  return { container, root: rootEl };
}

describe('ResultsClient names the groups', () => {
  let m: { container: HTMLElement; root: Root };
  afterEach(() => { act(() => m.root.unmount()); m.container.remove(); });

  it('a USCS series: the Asian cell and the note say Asian and Pacific Islander combined; Mixed/other reads Two or more races', async () => {
    serve(FIXTURE_CANCER);
    m = await mountResults();
    const text = m.container.textContent ?? '';
    expect(m.container.querySelector('[data-testid="race-group-note"]')?.textContent).toContain('Asian and Pacific Islander combined');
    const asianCell = m.container.querySelector('td[data-race-group="api-combined"]');
    expect(asianCell).not.toBeNull();
    expect(asianCell!.getAttribute('data-label')).toBe('Asian and Pacific Islander combined');
    expect(asianCell!.querySelector('[data-testid="race-group-cell-note"]')?.textContent).toBe('Asian and Pacific Islander combined');
    expect(text).toContain('Two or more races');
    expect(text).not.toMatch(/Mixed\/other|Mixed \/ Other|People of color/i);
  }, 150_000);

  it('with the Asian column off the table shows no Asian cell and no Asian note', async () => {
    serve(FIXTURE_CANCER);
    m = await mountResults([]);
    expect(m.container.querySelector('[data-testid="race-group-note"]')).toBeNull();
    expect(m.container.querySelector('td[data-race-group]')).toBeNull();
  }, 150_000);

  it('a series that publishes Asian alone is not renamed', async () => {
    serve(FIXTURE_PLAIN);
    m = await mountResults();
    expect(m.container.querySelector('[data-testid="race-group-note"]')).toBeNull();
    expect(m.container.querySelector('td[data-race-group]')).toBeNull();
    expect(m.container.textContent).toContain('Two or more races');
    expect(m.container.textContent).not.toMatch(/Mixed\/other/i);
  }, 150_000);
});

describe('ResultsClient names the composite and never ranks it', () => {
  let m: { container: HTMLElement; root: Root };
  afterEach(() => { act(() => m.root.unmount()); m.container.remove(); });
  it('a National Equity Atlas series carries the source definition; the Compare menu has no composite option', async () => {
    serve(FIXTURE_NEA);
    m = await mountResults(['people_of_color']);
    const cellEl = m.container.querySelector('td[data-race-group="composite"]');
    expect(cellEl).not.toBeNull();
    expect(cellEl!.getAttribute('data-label')).toBe(PEOPLE_OF_COLOR_DEFINED_LABEL);
    expect(m.container.querySelector('[data-race-group-note="poc_defined_national_equity_atlas"]')).not.toBeNull();
    const menu = Array.from(m.container.querySelectorAll('select option')).map((o) => o.textContent);
    expect(menu.some((t) => /people of colou?r|composite of groups/i.test(t ?? ''))).toBe(false);
  }, 150_000);
  it('a series without a published definition says so', async () => {
    serve(FIXTURE_UNDEFINED);
    m = await mountResults(['people_of_color']);
    expect(m.container.querySelector('td[data-race-group="composite"]')?.getAttribute('data-label')).toBe(PEOPLE_OF_COLOR_COMPOSITE_LABEL);
    expect(m.container.querySelector('[data-race-group-note="poc_definition_not_published"]')).not.toBeNull();
    expect(m.container.textContent).not.toMatch(/People of color(?! \(all groups)/);
  }, 150_000);
});

describe('Downloads: the group a file row names', () => {
  const row = (indicator_id: string, race_group: string, year = 2022) => ({ indicator_id, race_group, year });
  const cancer = idsWith('cancer.incidence_')[0];
  const naep = Object.entries(realDoc.indicators).find(([, e]) => /National Assessment of Educational Progress/.test(e.source ?? ''))![0];
  it('Mixed/other, Multiracial and the other spellings export as Two or more races', () => {
    for (const raw of ['Mixed/other', 'Multiracial', 'Multiracial NH', 'More than one race', 'Two or More Races']) {
      expect(exportRaceLabel(row('acs5_2024.uninsured', raw), registry)).toBe('Two or more races');
    }
  });
  it('People of color never exports as a group name', () => {
    expect(exportRaceLabel(row('acs5_2024.uninsured', 'People of color'), registry)).toBe(PEOPLE_OF_COLOR_COMPOSITE_LABEL);
  });
  it('a combined Asian and Pacific Islander series exports under its own name; Asian alone keeps its label', () => {
    expect(exportRaceLabel(row(cancer, 'Asian American', 2022), registry)).toBe('Asian and Pacific Islander combined');
    expect(exportRaceLabel(row(naep, 'Asian', 2009), registry)).toBe('Asian and Pacific Islander combined');
    expect(exportRaceLabel(row(naep, 'Asian', 2013), registry)).toBe('Asian');
    expect(exportRaceLabel(row('acs5_2024.uninsured', 'Asian American', 2022), registry)).toBe('Asian American');
  });
  it('other groups are untouched', () => {
    expect(exportRaceLabel(row(cancer, 'Black', 2022), registry)).toBe('Black');
    expect(exportRaceLabel(row(cancer, 'Latino', 2022), registry)).toBe('Latino');
  });
});

describe('the composite is named by what the SOURCE says it is', () => {
  const neaRegistered = Object.entries(realDoc.indicators).find(([, e]) => /National Equity Atlas/.test(e.source ?? ''))![0];
  const poc = (id: string) => raceLabelFor('people_of_color', { indicatorId: id, registry, year: 2022 });
  it('National Equity Atlas series (registry source, or the dated id of a series the registry no longer lists) carry the source definition', () => {
    expect(poc(neaRegistered)).toBe(PEOPLE_OF_COLOR_DEFINED_LABEL);
    expect(poc('nea_people_of_color_20230621')).toBe(PEOPLE_OF_COLOR_DEFINED_LABEL);
    expect(poc('nea_housing_burden_20230113')).toBe(PEOPLE_OF_COLOR_DEFINED_LABEL);
  });
  it('every other series says the definition is not published', () => {
    expect(poc('acs5_2024.uninsured')).toBe(PEOPLE_OF_COLOR_COMPOSITE_LABEL);
    // nea_economics_poverty was this test's example of a non-NEA series while the registry named Vera as its source; the 2026-12-27 registry
    // correction (S2, R-2) names the National Equity Atlas, so it now carries the source definition like every other NEA series.
    expect(poc('nea_economics_poverty')).toBe(PEOPLE_OF_COLOR_DEFINED_LABEL);
    expect(poc(idsWith('cancer.incidence_')[0])).toBe(PEOPLE_OF_COLOR_COMPOSITE_LABEL);
    expect(poc('zz_unknown')).toBe(PEOPLE_OF_COLOR_COMPOSITE_LABEL);
    expect(raceLabelFor('people_of_color')).toBe(PEOPLE_OF_COLOR_COMPOSITE_LABEL);
  });
  it('the notes say it overlaps the groups and is not ranked, per rule, only when the composite is on screen', () => {
    const defined = raceGroupNotesFor([neaRegistered], registry, { races: ['people_of_color'] });
    expect(defined.map((n) => n.id)).toEqual(['poc_defined_national_equity_atlas']);
    expect(defined[0].text).toMatch(/all groups other than non-Hispanic White/);
    expect(defined[0].text).toMatch(/not ranked/);
    const unpublished = raceGroupNotesFor(['acs5_2024.uninsured'], registry, { races: ['people_of_color'] });
    expect(unpublished.map((n) => n.id)).toEqual(['poc_definition_not_published']);
    expect(unpublished[0].text).toMatch(/overlaps the other groups/);
    // without the composite on screen no composite note is raised (and no Asian note without Asian)
    expect(raceGroupNotesFor([neaRegistered, 'acs5_2024.uninsured'], registry)).toEqual([]);
    expect(raceGroupNotesFor([idsWith('cancer.incidence_')[0]], registry, { races: ['people_of_color'] }).map((n) => n.id)).toEqual(['poc_definition_not_published']);
  });
  it('Downloads exports the composite under the same names', () => {
    const row = (indicator_id: string) => ({ indicator_id, race_group: 'People of color', year: 2022 });
    expect(exportRaceLabel(row('nea_housing_burden_20230113'), registry)).toBe(PEOPLE_OF_COLOR_DEFINED_LABEL);
    expect(exportRaceLabel(row('acs5_2024.uninsured'), registry)).toBe(PEOPLE_OF_COLOR_COMPOSITE_LABEL);
  });
});

describe('the composite is never ranked or put in a ratio as a group', () => {
  it('isComparisonGroup excludes it, and Results and Analyze use it for the forest plot, gap cards, disparity table and Compare menu', () => {
    const { isComparisonGroup } = jest.requireActual('@/lib/equity-gap');
    expect(isComparisonGroup('people_of_color')).toBe(false);
    expect(isComparisonGroup('black')).toBe(true);
    const results = read('components/results-client.tsx');
    expect((results.match(/isComparisonGroup\(r\)/g) ?? []).length).toBeGreaterThanOrEqual(4);
    expect(results).toMatch(/availableRaces\.filter\(r => r !== 'all' && r !== 'white' && isComparisonGroup\(r\)\)/);
    const analyze = read('components/analyze-client.tsx');
    expect(analyze).not.toMatch(/'other','poc','ne_state_avg'/);
  });
  it('the Racial Equity Index carries no composite group', () => {
    const rei = JSON.stringify(readJson('data/rei_scores.json'));
    expect(rei).not.toMatch(/people_of_color|"poc"/);
  });
});
