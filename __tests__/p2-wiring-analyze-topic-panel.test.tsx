/**
 * R-2 a10: the topic panel on the Analyze pages. Real registry, real shards. Nothing is fetched until a reader opens a topic; an opened topic shows
 * its headline measures for the selected geography (same year, per race group, with the reliability mark) and every measure of the topic once.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';

import AnalyzeTopicPanel from '@/components/analyze-topic-panel';
import { resetTopicRowsCache } from '@/lib/analyze-topic-data';
import { ANALYZE_TOPICS, topicSeriesIds } from '@/lib/analyze-topics';
import { geoShardBody, stubEmptyPlace } from './helpers/geo-shard-serve';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DATA = path.join(process.cwd(), 'public/data');
const registryDoc = JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8').replace(/^\uFEFF/, ''));
jest.setTimeout(120000);

const fetched: string[] = [];
let container: HTMLDivElement;
let root: Root;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

async function mount(props: { domain: string; geoId?: string; geoName?: string | null }) {
  resetTopicRowsCache();
  fetched.length = 0;
  (global as unknown as { fetch: unknown }).fetch = jest.fn(async (url: string) => {
    const u = decodeURIComponent(url);
    fetched.push(u);
    if (/indicator_registry\.json/.test(u)) return { ok: true, status: 200, json: async () => registryDoc };
    const gs = geoShardBody(u);
    if (gs !== undefined) return { ok: true, status: 200, json: async () => gs };
    return { ok: false, status: 404, json: async () => ({}) };
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root.render(<AnalyzeTopicPanel domain={props.domain} geoId={props.geoId ?? 'NE'} geoName={props.geoName ?? null} />); });
  await flush();
}
afterEach(() => { if (root) act(() => root.unmount()); container?.remove(); (root as unknown) = undefined; });

const section = (id: string) => container.querySelector<HTMLElement>(`[data-topic="${id}"]`)!;
const toggle = (id: string) => section(id).querySelector<HTMLButtonElement>('button[data-topic-toggle]')!;
async function open(id: string) {
  await act(async () => { toggle(id).dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  for (let i = 0; i < 40 && !section(id).querySelector('[data-topic-body="ready"], [data-topic-body="failed"]'); i++) await act(async () => { await new Promise((r) => setTimeout(r, 100)); });
}
const text = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ');

describe('the panel on an Analyze domain page', () => {
  it('Health lists its six topics, each closed, and fetches nothing until a topic is opened', async () => {
    await mount({ domain: 'health' });
    const ids = Array.from(container.querySelectorAll('[data-topic]')).map((e) => e.getAttribute('data-topic'));
    expect(ids).toEqual(['births', 'deaths', 'cancer', 'providers-ems', 'disability-dd', 'environment']);
    for (const id of ids) expect(toggle(id!).getAttribute('aria-expanded')).toBe('false');
    expect(fetched).toEqual([]);
    expect(text(section('births'))).toContain('Births and infant health');
  });
  it('a domain with no topic renders nothing', async () => {
    await mount({ domain: 'civic' });
    expect(container.innerHTML).toBe('');
  });
  it('every toggle is a 44 px target', async () => {
    await mount({ domain: 'health_insurance' });
    expect(toggle('medicaid').style.minHeight).toBe('44px');
  });
});

describe('an opened topic, Nebraska', () => {
  it('Births: the two headline measures with Black and White figures from the same year, the race basis, every measure once, and the links', async () => {
    await mount({ domain: 'health' });
    await open('births');
    const body = section('births');
    expect(toggle('births').getAttribute('aria-expanded')).toBe('true');
    expect(fetched.some((u) => /indicator_registry\.json/.test(u))).toBe(true);
    expect(fetched.some((u) => /geo_shards\/state\/31\.json/.test(u))).toBe(true);
    expect(fetched.some((u) => /geo_shards\/(county|place|zcta|tract)\//.test(u))).toBe(false);
    const figs = Array.from(body.querySelectorAll<HTMLElement>('[data-headline]'));
    expect(figs.map((f) => f.getAttribute('data-headline'))).toEqual(['nea_births_chr_lbw_pct', 'nea_births_chr_infant_death_rate']);
    const lbw = figs[0];
    expect(text(lbw)).toContain('Low birth weight births');
    const groups = Array.from(lbw.querySelectorAll('tbody tr th')).map((th) => text(th));
    expect(groups.slice(0, 2)).toEqual(['Black', 'White']);
    expect(Array.from(lbw.querySelectorAll('tbody tr td')).every((td) => /\d/.test(td.textContent ?? ''))).toBe(true);
    expect(lbw.querySelectorAll('[data-year]').length).toBe(1);
    expect(body.querySelector('[data-testid="race-basis-note"]')).not.toBeNull();
    expect(text(body)).toMatch(/Nebraska/);
    const links = Array.from(body.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(links).toEqual(expect.arrayContaining(['/results', '/analyze/compare', '/downloads']));
    const expected = new Set(topicSeriesIds('births', registryDoc.indicators).map((id) => registryDoc.indicators[id].label)).size;
    expect(text(body.querySelector('[data-all-toggle]')!)).toContain(`${expected} measures`);
    await act(async () => { body.querySelector<HTMLButtonElement>('[data-all-toggle]')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const items = Array.from(body.querySelectorAll('[data-all-list] li')).map((li) => li.textContent);
    expect(items).toHaveLength(expected);
    expect(new Set(items).size).toBe(items.length);
    expect(items.some((s) => /\(nea |_[a-z]+_/.test(s ?? ''))).toBe(false);
  });
  it('Demographics has no headline measure and says so; its list is still there', async () => {
    await mount({ domain: 'demographics' });
    await open('demographics');
    const body = section('demographics');
    expect(body.querySelectorAll('[data-headline]')).toHaveLength(0);
    expect(text(body)).toMatch(/counts and shares of who lives where/);
    expect(body.querySelector('[data-all-toggle]')).not.toBeNull();
  });
});

describe('an opened topic, a county and a place with no figure', () => {
  it('Douglas County reads the county shard, not the state shard, and names the county', async () => {
    await mount({ domain: 'education', geoId: '31055', geoName: 'Douglas County, NE' });
    await open('education');
    expect(fetched.some((u) => /geo_shards\/county\/31055\.json/.test(u))).toBe(true);
    expect(fetched.some((u) => /geo_shards\/state\//.test(u))).toBe(false);
    expect(text(section('education'))).toContain('Douglas County, NE');
  });
  it('a place whose shard has no value for a headline measure says it is not published for that place, with no figure', async () => {
    stubEmptyPlace('city_archer', 'City:Archer', 'Archer');
    await mount({ domain: 'health_insurance', geoId: 'City:Archer', geoName: 'Archer, NE' });
    await open('medicaid');
    const figs = Array.from(section('medicaid').querySelectorAll<HTMLElement>('[data-headline]'));
    expect(figs).toHaveLength(2);
    for (const f of figs) {
      expect(text(f)).toMatch(/Not published for Archer, NE/);
      expect(f.querySelectorAll('tbody tr')).toHaveLength(0);
    }
  });
  it('a shard that cannot be fetched says so and offers a retry; it never shows an empty table as "no data"', async () => {
    await mount({ domain: 'workforce_development', geoId: '31999', geoName: 'Nowhere County, NE' });
    await open('workforce');
    const body = section('workforce');
    expect(body.querySelector('[data-topic-body="failed"]')).not.toBeNull();
    expect(text(body)).toMatch(/could not be loaded/i);
    expect(body.querySelector('button[data-retry]')).not.toBeNull();
  });
});

describe('the panel knows every topic of its page', () => {
  it('"all" lists all 11 topics', async () => {
    await mount({ domain: 'all' });
    expect(container.querySelectorAll('[data-topic]')).toHaveLength(ANALYZE_TOPICS.length);
  });
});
