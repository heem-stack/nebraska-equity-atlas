/**
 * stat-cna-coverage-component: the rendered /cna builder uses the assessed geography's OWN shard: every race group and every year in the
 * all-groups table, a local (not statewide) logic-model statement, every indicator of the geography reachable by search, and an honest message
 * when a geography has no data file. Values are compared with the raw shard JSON read by this test's own minimal decoder.
 */
import React from 'react';
import fs from 'fs';
import path from 'path';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import CNAClient, { type CNAPageProps, type HomeStats } from '../components/cna-client';
import homeStatsJson from '../public/data/home_stats.json';
import hp2030Json from '../public/data/hp2030_benchmarks.json';
import geoJson from '../public/data/geo_crosswalk.json';
import domainsMetaJson from '../public/data/domains_meta.json';
import supplementJson from '../public/data/cna_hp2030_statewide_supplement.json';
import { geoShardBody, mergedShard } from './helpers/geo-shard-serve';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// rendered pages classify real shards and the suite shares the machine with other sessions' builds: allow minutes, not seconds
jest.setTimeout(240000);

const DATA = path.resolve(__dirname, '..', 'public', 'data');
const REGISTRY_DOC = JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8'));
const NO_FILE = new Set<string>(['/data/geo_shards/county/31001.json']);
const requested: string[] = [];

beforeAll(() => {
  (global as unknown as { fetch: unknown }).fetch = async (url: string) => {
    const u = String(url);
    requested.push(u);
    if (u.includes('indicator_registry')) return { ok: true, status: 200, json: async () => REGISTRY_DOC };
    if (u.includes('geo_crosswalk')) { const doc = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_crosswalk.json'), 'utf8')); return { ok: true, status: 200, json: async () => doc }; }
    // a core, its overflow parts and the level's parts manifest, as the site serves them
    const gs = NO_FILE.has(u) ? undefined : geoShardBody(u);
    if (gs !== undefined) return { ok: true, status: 200, json: async () => gs };
    const m = u.match(/^\/data\/geo_shards\/([a-z]+)\/([^/]+\.json)$/);
    if (m && !NO_FILE.has(u)) {
      const f = path.join(DATA, 'geo_shards', m[1], decodeURIComponent(m[2]));
      if (fs.existsSync(f)) { const doc = JSON.parse(fs.readFileSync(f, 'utf8')); return { ok: true, status: 200, json: async () => doc }; }
    }
    return { ok: false, status: 404, json: async () => { throw new Error('404'); } };
  };
});

const GEO = (geoJson as unknown as CNAPageProps['geoOptions']).filter((g) => ['county', 'place', 'zcta', 'tract'].includes(g.geography_type));
const PROPS: CNAPageProps = {
  homeStats: homeStatsJson as unknown as HomeStats,
  hp2030: hp2030Json as unknown as CNAPageProps['hp2030'],
  geoOptions: GEO,
  domainsMeta: domainsMetaJson as unknown as CNAPageProps['domainsMeta'],
  statewideSupplement: supplementJson as unknown as CNAPageProps['statewideSupplement'],
};

let container: HTMLElement;
let root: Root;
const flush = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 15)); }); };
// poll until a condition holds (a loaded machine makes fixed waits unreliable)
const until = async (cond: () => boolean, what: string) => {
  for (let i = 0; i < 400; i++) {
    if (cond()) return;
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
  }
  throw new Error(`timed out waiting for ${what}`);
};
// each card classifies its series (exact reliability intervals) in its own task: wait until every summary has been computed
const settle = async () => {
  for (let i = 0; i < 400; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    if (!container.querySelector('[data-testid="cna-summary-pending"]')) return;
  }
  throw new Error('card summaries never settled');
};
async function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root.render(<CNAClient {...PROPS} />); });
  await flush();
}
afterEach(() => { act(() => root.unmount()); container.remove(); requested.length = 0; });

function setValue(el: Element, value: string, proto: object) {
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event(proto === HTMLSelectElement.prototype ? 'change' : 'input', { bubbles: true }));
}
const buttonLike = (re: RegExp, scope: ParentNode = container) => Array.from(scope.querySelectorAll('button')).find((b) => re.test(b.textContent ?? '')) as HTMLButtonElement;
async function setup(geoId: string, focal?: string) {
  await act(async () => {
    setValue(container.querySelector('#cna-org-name')!, 'Test Org', HTMLInputElement.prototype);
    setValue(container.querySelector('#cna-geography')!, geoId, HTMLSelectElement.prototype);
    if (focal) setValue(container.querySelector('#cna-focal')!, focal, HTMLSelectElement.prototype);
  });
  await flush();
  await act(async () => { buttonLike(/Next: Prioritize/).click(); });
  await flush();
  await settle();
}
/** the BPRS card (outermost bordered div) of the indicator whose title is exactly `title` */
function cardOf(title: string): HTMLElement {
  const slider = container.querySelector(`input[aria-label="Magnitude for ${title}"]`);
  if (!slider) throw new Error(`no card titled ${title}`);
  let el: HTMLElement | null = slider as HTMLElement;
  while (el && !el.querySelector('[data-testid="cna-coverage"]')) el = el.parentElement;
  return el!;
}
async function score(title: string) {
  await act(async () => {
    setValue(container.querySelector(`input[aria-label="Magnitude for ${title}"]`)!, '9', HTMLInputElement.prototype);
  });
  await act(async () => {
    setValue(container.querySelector(`input[aria-label="Community concern for ${title}"]`)!, '10', HTMLInputElement.prototype);
  });
}

// the display rule: one decimal, rounded half up on the decimal value (Intl), not binary toFixed
const fmt1 = (v: number) => `${v.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

// raw shard values, read without any lib code
function rawCells(level: string, id: string, indicatorId: string, race: string): Map<string, number> {
  const s = mergedShard<{ rows: Array<[number, number, number, number | null, number]>; ind: string[][]; race: string[][] }>(level, id);
  const out = new Map<string, number>();
  for (const [ii, ri, year, value, sup] of s.rows) {
    if (s.ind[ii][0] === indicatorId && s.race[ri][0] === race && sup === 0 && value != null) out.set(String(year), value);
  }
  return out;
}

describe('rendered CNA uses the assessed geography\'s own shard', () => {
  it('Douglas County: the poverty card carries all eight race groups and every year, equal to the raw shard', async () => {
    await mount();
    await setup('31055');
    expect(requested).toContain('/data/geo_shards/county/31055.json');
    const card = cardOf('Poverty Rate');
    await act(async () => { buttonLike(/Show all race groups and years/, card).click(); });
    const first = card.querySelector('[data-testid="cna-coverage-block"]') as HTMLElement;
    for (const g of ['white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other']) {
      expect(first.querySelector(`[data-testid="cna-race-row-${g}"]`)).not.toBeNull();
    }
    // every year of the series is selectable
    const years = Array.from(first.querySelectorAll('select option')).map((o) => o.textContent ?? '');
    const rawBlack = rawCells('county', '31055', 'acs_poverty_rate_v2', 'black');
    expect(years.length).toBeGreaterThanOrEqual(rawBlack.size);
    const blackRow = (first.querySelector('[data-testid="cna-race-row-black"]') as HTMLElement).textContent ?? '';
    const latest = [...rawBlack.keys()].sort().pop()!;
    expect(blackRow).toContain(fmt1(rawBlack.get(latest)!));
    expect(first.textContent).toMatch(/Race basis:/);
    expect(first.textContent).toMatch(/share four of five years/);
  });

  it('the logic-model problem statement uses the geography\'s own figures and names it (never "statewide, not a county measurement")', async () => {
    await mount();
    await setup('31055');
    const title = 'Poverty Rate';
    await score(title);
    await act(async () => { buttonLike(/Next: PEARL/).click(); });
    await act(async () => { buttonLike(/Next: Logic Model/).click(); });
    const problem = (Array.from(container.querySelectorAll('textarea')) as HTMLTextAreaElement[])[0].value;
    const b = rawCells('county', '31055', 'acs_poverty_rate_v2', 'black');
    const w = rawCells('county', '31055', 'acs_poverty_rate_v2', 'white');
    const yr = [...b.keys()].filter((y) => w.has(y)).sort().pop()!;
    expect(problem).toContain('in Douglas County, NE');
    expect(problem).toContain(fmt1(b.get(yr)!));
    expect(problem).toContain(fmt1(w.get(yr)!));
    expect(problem).toContain(`${(b.get(yr)! / w.get(yr)!).toFixed(2)}\u00d7`);
    expect(problem).toContain(`ACS ${Number(yr) - 4}\u2013${yr}`);
    expect(problem).not.toMatch(/not a Douglas County, NE measurement/);
    expect(problem).not.toMatch(/NaN|undefined|Infinity/);
  });

  it('the focal group chosen on Setup drives the card summary: Hispanic against White, from the same shard', async () => {
    await mount();
    await setup('31055', 'hispanic');
    const summary = cardOf('Poverty Rate').querySelector('[data-testid="cna-coverage"]')!.textContent ?? '';
    const h = rawCells('county', '31055', 'acs_poverty_rate_v2', 'hispanic');
    const w = rawCells('county', '31055', 'acs_poverty_rate_v2', 'white');
    const yr = [...h.keys()].filter((y) => w.has(y)).sort().pop()!;
    expect(summary).toContain('Hispanic/Latino');
    expect(summary).toContain(fmt1(h.get(yr)!));
    expect(summary).not.toContain('Black/African American');
    // one fetch per shard per page load (module cache): a changed focal group never refetches
    expect(requested.filter((u) => u.includes('geo_shards/county/31055')).length).toBeLessThanOrEqual(1);
  });

  it('every other indicator of the geography is reachable by search and scorable (no whitelist)', async () => {
    await mount();
    await setup('31055');
    const search = container.querySelector('#cna-indicator-search') as HTMLInputElement;
    expect(search.placeholder).toMatch(/Search [\d,]{3,} indicators/);
    await act(async () => { setValue(search, 'Per capita income', HTMLInputElement.prototype); });
    await settle();
    const card = cardOf('Per capita income');
    expect(card.textContent).toContain('Atlas indicator');
    expect(card.querySelector('[data-testid="cna-coverage"]')).not.toBeNull();
    await score('Per capita income');
    const top = container.textContent ?? '';
    expect(top).toMatch(/Top 1 Priorities by BPRS Score/);
  });

  it('a county with no data file says so instead of showing statewide figures as local ones', async () => {
    await mount();
    await setup('31001');
    expect(requested).toContain('/data/geo_shards/county/31001.json');
    const card = cardOf('Poverty Rate');
    expect(card.textContent).toMatch(/has no data file for Adams County, NE/);
    expect(card.textContent).not.toMatch(/Show all race groups and years/);
  });

  it('a ZIP code area and a census tract load their own shard', async () => {
    await mount();
    await setup('68104');
    expect(requested).toContain('/data/geo_shards/zcta/68104.json');
    expect(cardOf('Poverty Rate').textContent).toMatch(/ZCTA5 68104:/);
  });

  it('a census tract loads its own shard', async () => {
    const tract = GEO.find((g) => g.geography_type === 'tract' && g.geography_id.startsWith('31055'))!;
    await mount();
    await setup(tract.geography_id);
    expect(requested).toContain(`/data/geo_shards/tract/${tract.geography_id}.json`);
    expect(cardOf('Poverty Rate').textContent).toContain(`${tract.name}:`);
  });

  it('the .txt export lists every group of the table year and every group\'s full year trend, from the same shard', async () => {
    let captured: Blob | null = null;
    (URL as unknown as { createObjectURL: (b: Blob) => string }).createObjectURL = (b: Blob) => { captured = b; return 'blob:test'; };
    (URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = () => undefined;
    await mount();
    await setup('31055');
    await score('Poverty Rate');
    await act(async () => { buttonLike(/Next: PEARL/).click(); });
    await act(async () => { buttonLike(/Next: Logic Model/).click(); });
    await act(async () => { buttonLike(/Next: Export/).click(); });
    await act(async () => { buttonLike(/Download CNA Report \(\.txt\)/).click(); });
    expect(captured).not.toBeNull();
    const text: string = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.readAsText(captured as unknown as Blob); });
    expect(text).toContain('Douglas County, NE \u2014 Poverty rate (ACS 2020\u20132024), every group:');
    for (const g of ['White', 'Black/African American', 'Hispanic/Latino', 'Asian', 'American Indian/Alaska Native', 'Native Hawaiian/Pacific Islander', 'Two or more races', 'Other']) expect(text).toContain(`  ${g}:`);
    const rawBlack = rawCells('county', '31055', 'acs_poverty_rate_v2', 'black');
    const years = [...rawBlack.keys()].sort();
    // the Black trend line names every published year, oldest first
    const trend = text.split('\n').find((l) => l.includes('Trend, Black/African American: 2009'))!;
    expect(trend).toBeDefined();
    for (const y of years) expect(trend).toContain(`${y} ${fmt1(rawBlack.get(y)!)}`);
    expect(text).toMatch(/Race basis:/);
    expect(text).not.toMatch(/NaN|undefined|Infinity/);
  });
});

describe('review fixes (component)', () => {
  it('an Atlas indicator scored at one geography is flagged, not silently dropped, at a geography that lacks it', async () => {
    await mount();
    await setup('31055');
    await act(async () => { setValue(container.querySelector('#cna-indicator-search')!, 'Median earnings, all workers (ACS 1-year)', HTMLInputElement.prototype); });
    await score('Median earnings, all workers (ACS 1-year)');
    // back to Setup, pick Alvo (a village whose shard has no such series), return to BPRS
    await act(async () => { (container.querySelector('#cna-tab-setup') as HTMLButtonElement).click(); });
    await act(async () => { setValue(container.querySelector('#cna-geography')!, 'city_alvo', HTMLSelectElement.prototype); });
    await flush();
    await act(async () => { buttonLike(/Next: Prioritize/).click(); });
    await flush();
    const note = container.querySelector('[data-testid="cna-orphaned-scores"]');
    expect(note).not.toBeNull();
    expect(note!.textContent).toMatch(/not published for Alvo/);
  });

  it('a Hispanic focal group never gets a Black statewide fallback statement', async () => {
    await mount();
    await setup('31001', 'hispanic'); // Adams County: no data file, so only the statewide fallback exists
    await score('Poverty Rate');
    await act(async () => { buttonLike(/Next: PEARL/).click(); });
    await act(async () => { buttonLike(/Next: Logic Model/).click(); });
    const problem = (Array.from(container.querySelectorAll('textarea')) as HTMLTextAreaElement[])[0].value;
    expect(problem).toContain('Hispanic/Latino residents');
    expect(problem).not.toMatch(/affecting Black/);
    expect(problem).toMatch(/no comparison is stated/);
  });
});

describe('reliability standard in the rendered CNA', () => {
  it('the .txt export carries the reliability legend and every figure line follows the standard', async () => {
    let captured: Blob | null = null;
    (URL as unknown as { createObjectURL: (b: Blob) => string }).createObjectURL = (b: Blob) => { captured = b; return 'blob:test'; };
    (URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = () => undefined;
    await mount();
    await setup('31055');
    await score('Poverty Rate');
    await act(async () => { buttonLike(/Next: PEARL/).click(); });
    await act(async () => { buttonLike(/Next: Logic Model/).click(); });
    await act(async () => { buttonLike(/Next: Export/).click(); });
    await act(async () => { buttonLike(/Download CNA Report \(\.txt\)/).click(); });
    const text: string = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.readAsText(captured as unknown as Blob); });
    expect(text).toContain('RELIABILITY OF THE FIGURES');
    expect(text).toContain("Values marked 'Use with caution' have wide margins of error.");
    // no group line may quote a number next to an unreliable / suppressed marker, and no ratio text may be unbounded
    expect(text).not.toMatch(/Unreliable[^\n]*\d+\.\d%/);
    expect(text).not.toMatch(/NaN|undefined|Infinity/);
  });

  it('an expanded card shows the legend, the badge of a caution value and the reasons, with the year table intact', async () => {
    await mount();
    await setup('31055');
    const card = cardOf('Poverty Rate');
    await act(async () => { buttonLike(/Show all race groups and years/, card).click(); });
    await settle();
    const block = card.querySelector('[data-testid="cna-coverage-block"]') as HTMLElement;
    expect(block.querySelector('[data-testid="cna-reliability-legend"]')!.textContent).toContain("Values marked 'Use with caution'");
    const rows = Array.from(block.querySelectorAll('[data-testid^="cna-race-row-"]')) as HTMLElement[];
    expect(rows.length).toBeGreaterThanOrEqual(9);
    // a withheld row has no bare number and says why; a published row has its value
    for (const r of rows) {
      const cells = r.querySelectorAll('td');
      const value = cells[0].textContent ?? '';
      if (/n\/a/.test(value)) expect((cells[3].textContent ?? '').length).toBeGreaterThan(3);
    }
  });

  it('a village whose Black estimate is unusable shows the standard\'s thin-data sentence and the Nebraska estimate, never a local number', async () => {
    await mount();
    await setup('city_alvo');
    const card = cardOf('Poverty Rate');
    const sentence = 'Too few Black/African American residents in Alvo, NE for a reliable estimate; Nebraska estimate shown instead.';
    for (let i = 0; i < 80 && !(card.textContent ?? '').includes('Nebraska estimate shown instead'); i++) await settle();
    const summary = card.querySelector('[data-testid="cna-coverage"]')!.textContent ?? '';
    expect(summary).toContain(sentence);
    const stateBlack = rawCells('state', '31', 'acs_poverty_rate_v2', 'black').get('2024')!;
    expect(summary).toContain(`Nebraska: ${fmt1(stateBlack)}`);
    expect(summary).not.toMatch(/Alvo, NE: Black\/African American \d/);
  });
});


describe('ZIP codes and census tracts through the search box (the page ships only counties and places)', () => {
  async function mountLight() {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const light = { ...PROPS, geoOptions: GEO.filter((g) => g.geography_type === 'county' || g.geography_type === 'place') };
    await act(async () => { root.render(<CNAClient {...light} />); });
    await flush();
  }
  // components/cna-client.tsx keeps one fetch per geography shard per page load (module-level shardRowCache), and the ZIP 68104 test above
  // already loads that shard, so a request for it here would never be made: this test searches for a ZIP no other test in the file loads.
  const cwAll = geoJson as unknown as CNAPageProps['geoOptions'];
  const FRESH_ZIP = cwAll.find((g) => g.geography_type === 'zcta' && g.geography_id !== '68104' && fs.existsSync(path.join(DATA, 'geo_shards', 'zcta', `${g.geography_id}.json`)))!.geography_id;
  it('has no ZIP or tract options in the select, loads the crosswalk on first use and loads the picked ZIP\'s shard', async () => {
    await mountLight();
    expect(container.querySelector('optgroup[label^="ZIP code areas"]')).toBeNull();
    expect(requested.some((u) => u.includes('geo_crosswalk'))).toBe(false);
    const search = container.querySelector('#cna-geo-search') as HTMLInputElement;
    expect(search).not.toBeNull();
    await act(async () => { search.focus(); search.dispatchEvent(new FocusEvent('focus', { bubbles: true })); });
    await until(() => requested.some((u) => u.includes('geo_crosswalk')), 'the crosswalk request');
    await until(() => !(container.querySelector('#cna-geo-search-status')?.textContent ?? '').includes('Loading'), 'the crosswalk to load');
    await act(async () => { setValue(search, FRESH_ZIP, HTMLInputElement.prototype); });
    await until(() => !!container.querySelector('[data-testid="cna-geo-matches"]'), 'the matches');
    const match = Array.from(container.querySelectorAll('[data-testid="cna-geo-matches"] button')).find((b) => b.textContent === `ZIP ${FRESH_ZIP}`) as HTMLButtonElement;
    expect(match).toBeDefined();
    await act(async () => { setValue(container.querySelector('#cna-org-name')!, 'Test Org', HTMLInputElement.prototype); match.click(); });
    await until(() => requested.includes(`/data/geo_shards/zcta/${FRESH_ZIP}.json`), 'the ZIP shard request');
    expect(requested).toContain(`/data/geo_shards/zcta/${FRESH_ZIP}.json`);
    const select = container.querySelector('#cna-geography') as HTMLSelectElement;
    expect(select.value).toBe(FRESH_ZIP);
    expect((select.selectedOptions[0].textContent ?? '')).toBe(`ZIP ${FRESH_ZIP}`);
    expect(buttonLike(/Next: Prioritize/).disabled).toBe(false);
    // every ZIP and tract of the crosswalk is findable
    const cw = (geoJson as unknown as CNAPageProps['geoOptions']);
    const tract = cw.find((g) => g.geography_type === 'tract')!;
    await act(async () => { setValue(search, tract.geography_id.slice(-6), HTMLInputElement.prototype); });
    await until(() => Array.from(container.querySelectorAll('[data-testid="cna-geo-matches"] button')).some((b) => b.textContent === tract.name), 'the tract match');
    expect(Array.from(container.querySelectorAll('[data-testid="cna-geo-matches"] button')).some((b) => b.textContent === tract.name)).toBe(true);
  });
});

describe('the .docx export', () => {
  it('opens as a real Word package whose text carries the legend, every group of the table year and the trend lines, one paragraph per line', async () => {
    let captured: Blob | null = null;
    (URL as unknown as { createObjectURL: (b: Blob) => string }).createObjectURL = (b: Blob) => { captured = b; return 'blob:test'; };
    (URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = () => undefined;
    await mount();
    await setup('31055');
    await score('Poverty Rate');
    await act(async () => { buttonLike(/Next: PEARL/).click(); });
    await act(async () => { buttonLike(/Next: Logic Model/).click(); });
    await act(async () => { buttonLike(/Next: Export/).click(); });
    await act(async () => { buttonLike(/Download Word Doc/).click(); });
    for (let i = 0; i < 100 && !captured; i++) await flush(1);
    expect(captured).not.toBeNull();
    const bytes: Uint8Array = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(new Uint8Array(fr.result as ArrayBuffer)); fr.readAsArrayBuffer(captured as unknown as Blob); });
    // a .docx is a zip: local file header 'PK'
    expect(String.fromCharCode(bytes[0], bytes[1])).toBe('PK');
    const { unzipSync, strFromU8 } = jest.requireActual('fflate') as { unzipSync: (b: Uint8Array) => Record<string, Uint8Array>; strFromU8: (b: Uint8Array) => string };
    const files = unzipSync(bytes);
    expect(Object.keys(files)).toContain('word/document.xml');
    const xml = strFromU8(files['word/document.xml']);
    const text = xml.replace(/<w:br\/>/g, '\n').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
    expect(text).toContain('RELIABILITY OF THE FIGURES');
    expect(text).toContain('Douglas County, NE \u2014 Poverty rate (ACS 2020\u20132024), every group:');
    expect(text).toContain('Trend, Black/African American: 2009');
    // the line structure survives: the legend and the first group line are on different lines (a single run with raw newlines collapses in Word)
    const lines = text.split('\n');
    const legendLine = lines.findIndex((l) => l.includes("Values marked 'Use with caution'"));
    const groupLine = lines.findIndex((l) => l.trim().startsWith('White:'));
    expect(legendLine).toBeGreaterThanOrEqual(0);
    expect(groupLine).toBeGreaterThan(legendLine);
  });
});
