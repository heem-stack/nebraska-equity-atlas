/**
 * @jest-environment node
 *
 * PAGE-COVERAGE GATE (topic-page-coverage session). Fast, sampled mode for CI; the exhaustive mode is
 *   node scripts/audits/page-coverage/run.mjs --check            (all 2,038 shards, a few minutes; fails on any regression of the recorded baseline)
 *   node scripts/audits/page-coverage/run.mjs --update-baseline  (record a higher floor after an exhaustive run; never lowers a metric)
 * and the rendered check is __tests__/page-coverage-render.test.tsx (PAGE_COVERAGE_RENDER=1).
 *
 * What fails here:
 *  - a sitemap URL that does not resolve; a county without a /nebraska page
 *  - a registry indicator that is not in downloads_meta (not downloadable) or whose registry `files` are missing on disk
 *  - a registry indicator with data that no page can reach: not in the Compare catalog, and not named as unavailable
 *  - a shard indicator that is not in the registry (no label/unit/direction)
 *  - a catalog file that does not exist
 *  - a topic chip total that differs from the registry; home headline that differs from the registry
 *  - an Analyze domain page whose default domain has no tool
 *  - any recorded-baseline metric that is independent of sampling dropping below its floor
 * The covered numbers themselves are the baseline, so adding data (Phase 2-3 topics) can only raise them.
 */
import fs from 'fs';
import path from 'path';
import { openData, scanShards, runAll, gapKey, GATED, evalSitemap, evalSeoGeo, evalDownloadsFiles, evalAnalyzePages, evalSearchHomeRace, evalIndicatorReach, type Level } from '../scripts/audits/page-coverage/harness';
import { buildCatalog } from '@/lib/compare-data';

const ROOT = path.join(__dirname, '..');
const data = openData(ROOT);
const BASE_DOC = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'audits', 'page-coverage', 'baseline.json'), 'utf8'));
const BASE = BASE_DOC.metrics as Record<string, { value: number; higherIsBetter: boolean }>;
const KNOWN = new Set<string>(BASE_DOC.knownGaps ?? []);
const newGaps = (gaps: Array<import('../scripts/audits/page-coverage/harness').Gap>) => gaps.filter((g) => GATED.has(g.klass) && !KNOWN.has(gapKey(g))).map((g) => `${g.klass} ${g.page_type} ${g.page} ${g.indicator}: ${g.reason}`);
const ANCHORS = [{ level: 'state' as Level, id: '31' }, { level: 'county' as Level, id: '31055' }, { level: 'county' as Level, id: '31005' }, { level: 'place' as Level, id: 'city_omaha' }, { level: 'zcta' as Level, id: '68104' }];
const FULL = process.env.PAGE_COVERAGE_FULL === '1';

describe('page coverage gate', () => {
  const reg = data.reg;
  const visible = reg.ids().filter((id) => { const m = reg.get(id); return m && !m.supersededBy && !m.hidden; });

  test('every sitemap URL resolves and the count did not drop', () => {
    const r = evalSitemap(data);
    expect(r.gaps).toEqual([]);
    expect(r.metrics.find((m) => m.key === 'sitemap.url_count')!.value).toBeGreaterThanOrEqual(BASE['sitemap.url_count'].value);
  });

  test('every county shard has a /nebraska page and no listed place or ZIP page fails the quality gate', () => {
    const r = evalSeoGeo(data);
    expect(newGaps(r.gaps)).toEqual([]); // the 18 thin pages already in the sitemap are the recorded known gaps (baseline.json knownGaps)
    expect(r.metrics.find((m) => m.key === 'seo_geo.counties_with_page')!.value).toBeGreaterThanOrEqual(BASE['seo_geo.counties_with_page'].value);
  });

  test('every visible registry indicator is downloadable and its files exist', () => {
    const dl = new Set<string>(data.downloads.indicators.map((i: { id: string }) => i.id));
    expect(visible.filter((id) => !dl.has(id))).toEqual([]);
    const missing: string[] = [];
    for (const id of visible) {
      const files: string[] = (reg.get(id) as { files?: string[] }).files ?? [];
      if (files.length && !files.some((f) => fs.existsSync(path.join(ROOT, 'public', 'data', f)))) missing.push(`${id}: ${files[0]}`);
    }
    expect(missing).toEqual([]);
    expect(evalDownloadsFiles(data).gaps).toEqual([]);
  });

  test('every registry indicator with levels is selectable in Compare, the rest are named as unavailable', () => {
    const cat = buildCatalog(reg, data.downloads.indicators);
    const lv = new Map<string, number>(data.downloads.indicators.map((i: any) => [i.id, Object.values<number>(i.levels ?? {}).reduce((a, b) => a + b, 0)]));
    const unavailable = new Set(cat.unavailable.map((u) => u.id));
    const pooled = new Set(cat.pooledAreaOnly.map((u) => u.id)); // exist only for pooled areas (region level): named on the page, never offered per place
    const lost = visible.filter((id) => !cat.servableIds.has(id) && !unavailable.has(id) && !pooled.has(id));
    expect(lost).toEqual([]);
    // the picker offers only indicators with a published row (downloads_meta `published`); one with rows but none published must be named unavailable, not silently absent
    expect(visible.filter((id) => (lv.get(id) ?? 0) > 0 && !cat.servableIds.has(id) && !unavailable.has(id) && !pooled.has(id))).toEqual([]);
    expect([...pooled].filter((id) => !(data.downloads.indicators as Array<{ id: string }>).some((d) => d.id === id))).toEqual([]); // and every pooled-area series is downloadable
  });

  test('sampled shards: every shard indicator is registered, Results does not drop a series, downloads_meta levels agree', () => {
    const scan = scanShards(data, { perLevel: FULL ? undefined : 6, anchors: ANCHORS });
    const r = evalIndicatorReach(data, scan);
    expect(r.facts.unregistered).toBe(0);
    // any WRONG / NOT_WIRED gap that is not a recorded known gap is a new silent drop
    expect(newGaps(r.gaps)).toEqual([]);
  }, 300_000);

  test('topic chips, home headline and search geography types agree with the registry', () => {
    const scan = scanShards(data, { levels: ['state'] });
    const r = evalSearchHomeRace(data, scan);
    expect(r.gaps.filter((g) => g.page_type === 'search' || g.page_type === 'home').map((g) => g.reason)).toEqual([]);
    expect(r.metrics.find((m) => m.key === 'search.levels_with_geo_type')!.value).toBe(5);
  });

  test('every Analyze domain page opens on at least one tool', () => {
    const r = evalAnalyzePages(ROOT);
    expect(r.gaps.filter((g) => g.reason.includes('default domain')).map((g) => g.reason)).toEqual([]);
    expect(newGaps(r.gaps)).toEqual([]); // the banner geography picker gaps (places, ZIPs, tracts) are recorded known gaps
  });

  test('baseline metrics that do not depend on sampling have not regressed', () => {
    const res = runAll(data, { levels: ['state'], maxSeoPages: 1 });
    const now = Object.fromEntries(res.metrics.map((m) => [m.key, m.value]));
    const independent = /^(sitemap\.|analyze\.|search\.|reach\.downloads_indicators|reach\.registry_visible|downloads\.catalog|seo_geo\.counties)/;
    const bad: string[] = [];
    for (const [k, b] of Object.entries(BASE)) {
      if (!independent.test(k) || now[k] == null) continue;
      if (b.higherIsBetter ? now[k] < b.value : now[k] > b.value) bad.push(`${k}: ${now[k]} vs floor ${b.value}`);
    }
    expect(bad).toEqual([]);
  }, 300_000);
});
