/**
 * Live re-test fixes for /cna (Release 1, commit 94c0359):
 *  - geography: a statewide option, and the page says plainly what is and is not geography-specific
 *  - logic-model auto-fill scopes the statewide ratio to Nebraska and is not cut off
 *  - every control has an accessible name; the step buttons are tabs
 *  - HP2030 targets are formatted by unit
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import CNAClient, { type CNAPageProps, type HomeStats } from '../components/cna-client';
import homeStatsJson from '../public/data/home_stats.json';
import hp2030Json from '../public/data/hp2030_benchmarks.json';
import geoJson from '../public/data/geo_crosswalk.json';
import domainsMetaJson from '../public/data/domains_meta.json';
import supplementJson from '../public/data/cna_hp2030_statewide_supplement.json';
import fs from 'fs';
import path from 'path';

// the setup step mounts ~2,000 geography options (counties, places, ZIP code areas, tracts): allow for a loaded machine
jest.setTimeout(30000);
(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const REGISTRY_DOC = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'data', 'indicator_registry.json'), 'utf8'));
beforeAll(() => {
  (global as unknown as { fetch: unknown }).fetch = async (url: string) => {
    if (String(url).includes('indicator_registry')) return { ok: true, status: 200, json: async () => REGISTRY_DOC };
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
async function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root.render(<CNAClient {...PROPS} />); });
  await act(async () => { await Promise.resolve(); });
}
afterEach(() => { act(() => root.unmount()); container.remove(); });

function setValue(el: Element, value: string, proto: object) {
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event(proto === HTMLSelectElement.prototype ? 'change' : 'input', { bubbles: true }));
}
const buttonLike = (re: RegExp) => Array.from(container.querySelectorAll('button')).find((b) => re.test(b.textContent ?? '')) as HTMLButtonElement;

function accessibleName(el: Element): string {
  const aria = el.getAttribute('aria-label');
  if (aria) return aria.trim();
  const by = el.getAttribute('aria-labelledby');
  if (by) return by.split(/\s+/).map((id) => container.querySelector(`[id="${id}"]`)?.textContent ?? '').join(' ').trim();
  const id = el.getAttribute('id');
  if (id) {
    const l = container.querySelector(`label[for="${id}"]`);
    if (l) return (l.textContent ?? '').trim();
  }
  return (el.closest('label')?.textContent ?? '').trim();
}

async function fillSetup(geoId?: string) {
  const geo = geoId ?? GEO.find((g) => g.geography_type === 'county')!.geography_id;
  await act(async () => {
    setValue(container.querySelector('input[placeholder^="e.g., Douglas"]')!, 'Test Org', HTMLInputElement.prototype);
    setValue(container.querySelector('select:not([disabled])')!, geo, HTMLSelectElement.prototype);
  });
}
async function toStep(re: RegExp) {
  await act(async () => { buttonLike(re).click(); });
  await act(async () => { await Promise.resolve(); });
}
async function scorePoverty() {
  const sliders = Array.from(container.querySelectorAll('input[type="range"]')) as HTMLInputElement[];
  await act(async () => {
    setValue(sliders[0], '9', HTMLInputElement.prototype);
  });
  const sliders2 = Array.from(container.querySelectorAll('input[type="range"]')) as HTMLInputElement[];
  await act(async () => { setValue(sliders2[1], '10', HTMLInputElement.prototype); });
}

describe('/cna live re-test fixes', () => {
  it('(7) offers a statewide geography and says what is statewide-only', async () => {
    await mount();
    const select = container.querySelector('select:not([disabled])') as HTMLSelectElement;
    const opts = Array.from(select.options).map((o) => o.textContent ?? '');
    expect(opts).toContain('Nebraska (statewide)');
    const text = container.textContent ?? '';
    expect(text).toMatch(/statewide/i);
    expect(text).toMatch(/Nebraska statewide/);
    // every Atlas geography level is selectable: counties, places, ZIP code areas and census tracts
    expect(container.querySelector('optgroup[label^="ZIP code areas"]')).not.toBeNull();
    expect(container.querySelector('optgroup[label^="Census tracts"]')).not.toBeNull();
    // choosing the statewide option is enough to continue
    await fillSetup('nebraska_statewide');
    expect(buttonLike(/Next: Prioritize/).disabled).toBe(false);
  });

  it('(8) auto-fill scopes the statewide ratio to Nebraska and is not cut off', async () => {
    await mount();
    await fillSetup();
    await toStep(/Next: Prioritize/);
    await scorePoverty();
    await toStep(/Next: PEARL|Continue to PEARL|PEARL/);
    await toStep(/Next: Logic Model/);
    const problem = (Array.from(container.querySelectorAll('textarea')) as HTMLTextAreaElement[])[0].value;
    expect(problem).toMatch(/Nebraska statewide/);
    expect(problem).toMatch(/not a .* measurement/);
    expect(problem).not.toMatch(/…\s*$/);
    expect(problem.length).toBeGreaterThan(200);
    expect(problem).toMatch(/[.)\]]$/);
    // the box is tall enough to show the whole statement, not just its first lines
    const box = (Array.from(container.querySelectorAll('textarea')) as HTMLTextAreaElement[])[0];
    expect(box.rows).toBeGreaterThanOrEqual(Math.min(18, Math.ceil(problem.length / 32)));
  });

  it('(9) every Setup control has an accessible name, and the steps are tabs', async () => {
    await mount();
    const controls = Array.from(container.querySelectorAll('input, select, textarea')) as HTMLElement[];
    // org name, geography, assessment year and the other editable fields; Focal/Reference are read-only text now
    expect(controls.length).toBeGreaterThanOrEqual(4);
    for (const c of controls) expect(accessibleName(c)).not.toBe('');
    const tablist = container.querySelector('[role="tablist"]');
    expect(tablist).not.toBeNull();
    const tabs = Array.from(tablist!.querySelectorAll('[role="tab"]'));
    expect(tabs.length).toBe(5);
    expect(tabs.filter((t) => t.getAttribute('aria-selected') === 'true').length).toBe(1);
  });

  it('(9) every BPRS slider is named after its indicator, and every PEARL radio after its question', async () => {
    await mount();
    await fillSetup();
    await toStep(/Next: Prioritize/);
    const sliders = Array.from(container.querySelectorAll('input[type="range"]')) as HTMLInputElement[];
    expect(sliders.length).toBe(40);
    for (const s of sliders) {
      const n = accessibleName(s);
      expect(n).toMatch(/Magnitude|Community concern/i);
      expect(n.length).toBeGreaterThan(20);
    }
    // a slider also announces its value in words
    expect(sliders[0].getAttribute('aria-valuetext')).toMatch(/not rated|of 10/);
    await scorePoverty();
    await toStep(/PEARL/);
    const radios = Array.from(container.querySelectorAll('input[type="radio"]')) as HTMLInputElement[];
    expect(radios.length).toBeGreaterThan(0);
    for (const r of radios) expect(accessibleName(r)).toMatch(/Propriety|Economics|Acceptability|Resources|Legality/);
  });

  it('(10) HP2030 targets are formatted by unit', async () => {
    await mount();
    await fillSetup();
    await toStep(/Next: Prioritize/);
    const text = container.textContent ?? '';
    expect(text).toContain('HP2030 target: 8% by 2030'); // SDOH-01 (was typed 7.5)
    expect(text).toContain('HP2030 target: 7.6% by 2030'); // AHS-01 (was 7.7)
    expect(text).toContain('HP2030 target: 90.7% by 2030'); // AH-08 (was AH-R01 90.0)
    // the White non-Hispanic parity values are benchmarks, never called an HP2030 target and never given a year
    const hpJson = hp2030Json as unknown as Record<string, { target: number }>;
    const usd = (n: number) => '$' + n.toLocaleString('en-US');
    expect(text).toContain('Benchmark (not an HP2030 objective): ' + usd(hpJson['economics.median_household_income_2023'].target));
    expect(text).toContain('Benchmark (not an HP2030 objective): ' + usd(hpJson['economics.acs_ne_median_home_value_black_vs_white_2023'].target));
    expect(text).not.toMatch(/HP2030 target: \$/);
    expect(text).not.toMatch(/HP2030 target: \d+(\.\d+)? by/);
    expect(text).not.toMatch(/by null|NaN|undefined/);
    // an indicator with no numeric target says so instead of printing one
    expect(text).toContain('No numeric target is published for this indicator');
  });

  it('an unverified Black/White pair (HUD PIT homelessness rate) carries its caveat on the card', async () => {
    await mount();
    await fillSetup();
    await toStep(/Next: Prioritize/);
    const flags = Array.from(container.querySelectorAll('[data-testid="cna-unverified"]')).map((n) => n.textContent ?? '');
    expect(flags.length).toBeGreaterThanOrEqual(1); // HUD PIT (HMDA, graduation, LILA now come from the served shard)
    expect(flags.join(' ')).toMatch(/not independently verified against its source/i);
  });

  it('the BPRS card never prints a Nebraska rate the guards withheld (descriptions keep the objective only)', async () => {
    await mount();
    await fillSetup();
    await toStep(/Next: Prioritize/);
    const text = container.textContent ?? '';
    // the poverty description in hp2030_benchmarks.json ends with "Nebraska Black rate 24.1%; gap ..." — that is not shown as a description
    expect(text).not.toMatch(/gap from target = \+/);
  });

  it('(R3-5) BPRS sliders run 1 to 10 like the text says, and an unrated slider is not silently rated', async () => {
    await mount();
    await fillSetup();
    await toStep(/Next: Prioritize/);
    const sliders = () => Array.from(container.querySelectorAll('input[type="range"]')) as HTMLInputElement[];
    expect(sliders().length).toBe(40);
    for (const s of sliders()) {
      expect(s.min).toBe('1');
      expect(s.max).toBe('10');
      expect(s.step).toBe('1');
    }
    const labelOf = (s: HTMLInputElement) => container.querySelector(`label[for="${s.id}"]`)!.textContent ?? '';
    expect(labelOf(sliders()[0])).toMatch(/not rated/i);
    expect(sliders()[0].getAttribute('aria-valuetext')).toMatch(/not rated/i);
    // rating magnitude does NOT quietly rate concern as 5
    await act(async () => { setValue(sliders()[0], '9', HTMLInputElement.prototype); });
    expect(labelOf(sliders()[0])).toMatch(/9\/10/);
    expect(labelOf(sliders()[1])).toMatch(/not rated/i);
    // a person who wants "1" can say so without moving the thumb: releasing the pointer on it commits 1
    await act(async () => { sliders()[1].dispatchEvent(new Event('pointerup', { bubbles: true })); });
    expect(labelOf(sliders()[1])).toMatch(/1\/10/);
    expect(sliders()[1].getAttribute('aria-valuetext')).toBe('1 of 10');
    // and so does pressing the low-end keys on the unrated thumb from the keyboard
    await act(async () => { sliders()[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })); });
    expect(labelOf(sliders()[2])).toMatch(/1\/10/);
  });

  it('(R3-6) the focal and reference groups are real selects over all eight race groups (default Black vs White), never disabled', async () => {
    await mount();
    expect(container.querySelector('select[disabled]')).toBeNull();
    const focal = container.querySelector('#cna-focal') as HTMLSelectElement;
    const ref = container.querySelector('#cna-reference') as HTMLSelectElement;
    expect(focal.tagName).toBe('SELECT');
    expect(ref.tagName).toBe('SELECT');
    expect(focal.value).toBe('black');
    expect(ref.value).toBe('white');
    const names = (s: HTMLSelectElement) => Array.from(s.options).map((o) => o.value);
    for (const g of ['white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other']) {
      expect(names(focal)).toContain(g);
      expect(names(ref)).toContain(g);
    }
    // each is named by its visible label
    expect(accessibleName(focal) + accessibleName(ref)).toMatch(/Focal/i);
    expect(accessibleName(ref)).toMatch(/Reference/i);
  });

  it('(R3-7) the step tabs are at least 44px tall', async () => {
    await mount();
    const tabs = Array.from(container.querySelectorAll('[role="tab"]')) as HTMLElement[];
    expect(tabs.length).toBe(5);
    for (const t of tabs) expect(parseFloat(t.style.minHeight)).toBeGreaterThanOrEqual(44);
  });
});
