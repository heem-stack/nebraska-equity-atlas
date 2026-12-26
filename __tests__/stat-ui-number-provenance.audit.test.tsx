/**
 * stat-ui audit (report only unless STAT_UI_ASSERT=1): render every /analyze card for every focus race at Nebraska statewide and list
 * every printed number that cannot be traced to a value in the loaded data (canonical rows, tool data, supplemental data, HP2030
 * benchmarks, state shard), or to a pairwise ratio / difference of two values of the same indicator. Those are hand-typed constants.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';

jest.mock('next/dynamic', () => ({ __esModule: true, default: () => () => null }));
jest.mock('@/components/race-basis-note', () => ({ __esModule: true, default: () => null }));
jest.mock('@/lib/api', () => ({ fetchAvailableYears: async () => [2024, 2023] }));
import AnalyzeClient from '@/components/analyze-client';
import { geoShardBody } from './helpers/geo-shard-serve';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.setTimeout(900000);

const DATA = path.join(process.cwd(), 'public/data');
const readJson = (f: string) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
const canon = readJson('canonical_extended_allrace.json');
const toolData = readJson('analyze_tools_data.json');
const OUT = process.env.STAT_UI_OUT ?? 'C:/Users/meeha/gate-scratch/stat-verify/stat-ui/number-provenance.json';

const allowed = new Set<string>();
function addNum(v: number) {
  if (!Number.isFinite(v)) return;
  for (const dp of [0, 1, 2, 3]) {
    const s = Math.abs(v).toFixed(dp); allowed.add(s); allowed.add(Number(s).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp }));
    const p = (Math.abs(v) * 100).toFixed(dp); allowed.add(p);
    const k = (Math.abs(v) / 1000).toFixed(dp); allowed.add(k);
  }
  allowed.add(String(Math.abs(v)));
}
function walk(o: unknown, depth = 0) {
  if (typeof o === 'number') addNum(o);
  else if (Array.isArray(o)) o.forEach((x) => walk(x, depth + 1));
  else if (o && typeof o === 'object') for (const v of Object.values(o as object)) walk(v, depth + 1);
}
walk(toolData); walk(readJson('analyze_supplemental_data.json')); walk(readJson('hp2030_benchmarks.json')); walk(readJson('analyze_geo_options.json'));
for (const r of canon) if (typeof r.value === 'number') addNum(r.value);
// pairwise ratios/differences within an indicator
const by = new Map<string, number[]>();
for (const r of canon) if (typeof r.value === 'number' && r.geography_id === 'NE') (by.get(r.indicator_id) ?? by.set(r.indicator_id, []).get(r.indicator_id)!).push(r.value);
for (const vs of by.values()) for (const a of vs) for (const b of vs) { if (b) addNum(a / b); addNum(Math.abs(a - b)); if (b) addNum(1 - a / b); if (b) addNum((a / b) * 100); }
const sh = readJson('geo_shards/state/31.json');
for (const r of sh.rows) if (typeof r[3] === 'number') addNum(r[3]);

const TOKEN = /(?<![\w.])\$?-?\d[\d,]*(?:\.\d+)?/g;
const textOf = (el: Element) => el.innerHTML.replace(/<\/(span|div|tr|td|th|summary|li|p)>/g, ' </$1>').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

(process.env.STAT_UI_AUDIT === '1' ? test : test.skip)('number provenance scan (set STAT_UI_AUDIT=1; about 6 minutes)', async () => {
  (global as unknown as { fetch: unknown }).fetch = jest.fn(async (url: string) => {
    const u = decodeURIComponent(url);
    const gs = geoShardBody(u);
    if (gs !== undefined) return { ok: true, status: 200, json: async () => gs };
    const m = /geo_shards\/(state|county|place)\/([^/]+)\.json/.exec(u);
    if (m) return { ok: true, status: 200, json: async () => readJson(`geo_shards/${m[1]}/${m[2]}.json`) };
    if (/rei_scores/.test(u)) return { ok: true, status: 200, json: async () => readJson('rei_scores.json') };
    return { ok: true, status: 200, json: async () => ({}) };
  });
  const container = document.createElement('div'); document.body.appendChild(container);
  const root: Root = createRoot(container);
  const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  await act(async () => { root.render(<AnalyzeClient data={canon} countyData={[]} toolData={toolData} zctaGaps={{}} defaultDomain="all" />); });
  await flush(); await flush();
  const report: Record<string, Record<string, string[]>> = {};
  const outputs: Record<string, Record<string, string>> = {};
  for (const race of ['black', 'white', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial']) {
    const sel = container.querySelector<HTMLSelectElement>('#az-banner-focus-race')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(sel, race); sel.dispatchEvent(new Event('change', { bubbles: true })); });
    const cards = Array.from(container.querySelectorAll<HTMLElement>('.az-card'));
    for (const c of cards) {
      const badge = (c.querySelector('.az-num')?.textContent ?? '').split(' ')[0];
      const btn = c.querySelector<HTMLButtonElement>('button.az-run');
      if (!btn) continue;
      try { await act(async () => { btn.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); await flush(); } catch { continue; }
      const out = c.querySelector('.az-output'); if (!out) continue;
      const text = textOf(out);
      (outputs[badge] ??= {})[race] = text;
      const bad: string[] = [];
      for (const m of text.matchAll(TOKEN)) {
        const raw = m[0].replace(/^\$/, '').replace(/^-/, '');
        if (/^(19|20)\d{2}$/.test(raw)) continue;
        if (/^\d$/.test(raw) ) continue;
        if (allowed.has(raw) || allowed.has(raw.replace(/,/g, ''))) continue;
        const ctx = text.slice(Math.max(0, (m.index ?? 0) - 40), (m.index ?? 0) + 30);
        bad.push(`${raw} :: ...${ctx}...`);
      }
      if (bad.length) (report[badge] ??= {})[race] = Array.from(new Set(bad));
    }
  }
  fs.writeFileSync(OUT, JSON.stringify({ report, outputs }, null, 1));
  const n = Object.values(report).reduce((s, r) => s + Object.values(r).reduce((q, a) => q + a.length, 0), 0);
  console.log('untraced tokens', n, 'cards', Object.keys(report).length);
  act(() => root.unmount());
  if (process.env.STAT_UI_ASSERT === '1') expect(n).toBe(0);
});
