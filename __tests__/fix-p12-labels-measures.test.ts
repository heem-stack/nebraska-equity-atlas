/**
 * fix-p12-labels, problem B: since Phase 1.1 (lib/readable-label.ts) measures whose registry labels were generated from a source code
 * read alike and fall to "series n of N", and the ranking rule (lib/grant-builder-gaps.ts measureLabelCollisions) never ranks them.
 * The cure is a real name from the source's own documentation, applied through the registry generator
 * (scripts/data-quality/measure-label-sources.json -> build-registry.mjs), with provenance. A name that cannot be established stays numbered.
 */
import fs from 'fs';
import path from 'path';
import { createRegistry, type IndicatorRegistry } from '../lib/indicator-registry';
import { containsCodeToken, disambiguateMeasureLabels } from '../lib/readable-label';
import { buildShardGaps, measureLabelCollisions, type ShardRowLike } from '../lib/grant-builder-gaps';
import { decodeShard, type GeoShard } from '../lib/geo-shard';
import { resolveDomainAlias, resolveUiFilterSlug } from '../lib/canonical/domains';

const ROOT = path.join(__dirname, '..');
const DATA = path.join(ROOT, 'public', 'data');
const doc = JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8').replace(/^\uFEFF/, '')) as IndicatorRegistry;
const registry = createRegistry(doc);
interface Evidence { kind: string; table?: string; variable?: string; code?: string; source_label?: string; ref: string }
interface Entry { indicator_id: string; measure: string; label: string; direction?: string; evidence: Evidence }
interface Flag { indicator_id: string; measures: string[] | '*'; reason: string }
const src = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'data-quality', 'measure-label-sources.json'), 'utf8')) as { entries: Entry[]; flagged: Flag[] };
const regMeasures = (id: string) => (doc.indicators as unknown as Record<string, { measures?: Record<string, Record<string, unknown>> }>)[id]?.measures ?? {};

const flaggedWhole = new Set(src.flagged.filter((f) => f.measures === '*' && f.indicator_id !== '*').map((f) => f.indicator_id));
const RESTORED = ['nea_employment_20220725', 'nea_economics_poverty', 'nea_educational_attainment_20230217', 'nea_wages_15hr_20221122', 'nea_wages_median_20221021'];

describe('every override carries provenance and a reader name', () => {
  test('each entry names its source evidence and resolves to a real registry measure', () => {
    expect(src.entries.length).toBeGreaterThan(50);
    const bad: string[] = [];
    for (const e of src.entries) {
      const ok = e.label && e.evidence?.kind && e.evidence?.ref && (e.evidence.kind === 'project_report' || (e.evidence.table && e.evidence.variable));
      if (!ok) bad.push(`no provenance: ${e.indicator_id} ${e.measure}`);
      if (!regMeasures(e.indicator_id)[e.measure]) bad.push(`not in registry: ${e.indicator_id} ${e.measure}`);
      if (containsCodeToken(e.label) || /series \d/i.test(e.label)) bad.push(`code or numbering in label: ${e.label}`);
    }
    expect(bad).toEqual([]);
    expect(new Set(src.entries.map((e) => `${e.indicator_id}\0${e.measure}`)).size).toBe(src.entries.length);
  });

  test('every flagged item says why it could not be named', () => {
    expect(src.flagged.length).toBeGreaterThan(0);
    for (const f of src.flagged) expect(f.reason.length).toBeGreaterThan(20);
  });

  test('the generated registry carries each name and its provenance, and nothing is named without an entry', () => {
    const want = new Map(src.entries.map((e) => [`${e.indicator_id}\0${e.measure}`, e]));
    const bad: string[] = [];
    for (const [k, e] of want) {
      const m = regMeasures(e.indicator_id)[e.measure];
      if (m?.label !== e.label) bad.push(`label not applied: ${e.indicator_id} ${e.measure}`);
      if (typeof m?.labelSource !== 'string' || !(m.labelSource as string).length) bad.push(`no labelSource: ${e.indicator_id} ${e.measure}`);
      if (e.direction && m?.direction !== e.direction) bad.push(`direction not applied: ${e.indicator_id} ${e.measure}`);
      if (registry.label(e.indicator_id, e.measure) !== e.label) bad.push(`shown label differs: ${e.indicator_id} ${e.measure} -> ${registry.label(e.indicator_id, e.measure)}`);
      want.delete(k);
    }
    for (const [id, ind] of Object.entries(doc.indicators as unknown as Record<string, { measures?: Record<string, Record<string, unknown>> }>))
      for (const [m, o] of Object.entries(ind.measures ?? {})) if (o.labelSource && !src.entries.some((e) => e.indicator_id === id && e.measure === m)) bad.push(`labelSource without an entry: ${id} ${m}`);
    expect(bad).toEqual([]);
  });
});

describe('the measures read differently, so they can be ranked', () => {
  test('the two reported groups', () => {
    expect(registry.label('nea_employment_20220725', 'pEMP_ipums__emp_meas01_4')).toBe('Unemployment rate');
    expect(registry.label('nea_employment_20220725', 'pEMP_ipums__emp_meas01_1')).toBe('Labor force participation rate');
    expect(registry.label('nea_educational_attainment_20230217', 'pEduAttain_25to64_ipums__ed_acs05_1')).toBe('Adults 25 to 64 with less than a high school diploma');
    expect(registry.label('nea_educational_attainment_20230217', 'pEduAttain_25to64_ipums__ed_acs05_5')).toBe("Adults 25 to 64 with a bachelor's degree or higher");
  });

  test('no restored indicator has two comparable measures that share a label', () => {
    const bad: string[] = [];
    for (const id of RESTORED) {
      const seen = new Map<string, string>();
      for (const m of Object.keys(regMeasures(id))) {
        const meta = registry.get(id, m);
        if (!meta || meta.comparableAcrossRaces !== true) continue;
        const prev = seen.get(meta.label);
        if (prev) bad.push(`${id}: ${prev} and ${m} both read "${meta.label}"`);
        seen.set(meta.label, m);
      }
    }
    expect(bad).toEqual([]);
  });

  test('measures whose reading differs by direction carry their own direction', () => {
    const dir = (id: string, m: string) => registry.get(id, m)?.direction;
    expect(dir('nea_employment_20220725', 'pEMP_ipums__emp_meas01_4')).toBe('lower_better');
    expect(dir('nea_employment_20220725', 'pEMP_ipums__emp_meas01_3')).toBe('lower_better');
    expect(dir('nea_employment_20220725', 'pEMP_ipums__emp_meas01_2')).toBe('higher_better');
    expect(dir('nea_educational_attainment_20230217', 'pEduAttain_25to64_ipums__ed_acs05_1')).toBe('lower_better');
    expect(dir('nea_educational_attainment_20230217', 'pEduAttain_25to64_ipums__ed_acs05_5')).toBe('higher_better');
    for (const n of [2, 3, 4]) expect(dir('nea_educational_attainment_20230217', `pEduAttain_25to64_ipums__ed_acs05_${n}`)).toBe('neutral');
  });

  test('no indicator is half named: comparable measures either all read differently or are all unnamed', () => {
    // measureLabelCollisions only blocks an id whose labels are ALL identical; a partly named id would rank two alike-labelled measures
    const bad: string[] = [];
    for (const [id, ind] of Object.entries(doc.indicators as unknown as Record<string, { measures?: Record<string, Record<string, unknown>> }>)) {
      if (!ind.measures) continue;
      const labels: string[] = [];
      for (const m of Object.keys(ind.measures)) {
        const meta = registry.get(id, m);
        if (meta && !meta.hidden && !meta.composition && meta.comparableAcrossRaces === true && ['rate', 'share', 'median', 'mean', 'per_capita'].includes(meta.measureType ?? 'rate') && ['percent_0_100', 'proportion', 'usd', 'rate_per_100k', 'rate'].includes(meta.unit)) labels.push(meta.label);
      }
      const distinct = new Set(labels).size;
      if (flaggedWhole.has(id)) continue; // flagged as unresolved in the data file (reported there): not part of this guard
      if (labels.length > 1 && distinct > 1 && distinct < labels.length) bad.push(`${id}: ${labels.length} comparable measures, ${distinct} distinct labels`);
    }
    expect(bad).toEqual([]);
  });
});

describe('the ranked Top Equity Gaps list on the real state shard', () => {
  const domainOf = (raw: string) => resolveUiFilterSlug(resolveDomainAlias(raw));
  const stateCore = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_shards', 'state', '31.json'), 'utf8')) as GeoShard;
  const parts: { key: string; file?: string; ids?: string[] }[] = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_shards', 'state-parts.json'), 'utf8')).parts ?? [];
  const merged = (() => {
    const files = [stateCore, ...parts.filter((p) => !p.ids || p.ids.includes('31')).map((p) => JSON.parse(fs.readFileSync(path.join(DATA, 'geo_shards', (p.file ?? `state/{id}.${p.key}.json`).replace(/\{id\}/g, '31')), 'utf8')) as GeoShard)];
    const out = { ...stateCore, ind: [] as unknown[], race: [] as unknown[], meas: [] as unknown[], rows: [] as unknown[][] };
    const seen: Record<'ind' | 'race' | 'meas', Map<string, number>> = { ind: new Map(), race: new Map(), meas: new Map() };
    const slot = (t: 'ind' | 'race' | 'meas', e: unknown): number => { const k = JSON.stringify(e); let i = seen[t].get(k); if (i === undefined) { i = out[t].length; out[t].push(e); seen[t].set(k, i); } return i; };
    for (const x of files) {
      const im = (x.ind as unknown[]).map((e) => slot('ind', e));
      const rm = (x.race as unknown[]).map((e) => slot('race', e));
      const mm = ((x.meas ?? []) as unknown[]).map((e) => slot('meas', e));
      for (const r of x.rows as unknown as unknown[][]) { const n = r.slice(); n[0] = im[r[0] as number]; n[1] = rm[r[1] as number]; if (n[5] != null && (n[5] as number) >= 0) n[5] = mm[n[5] as number]; out.rows.push(n); }
    }
    return out as unknown as GeoShard;
  })();
  const rows = decodeShard(merged) as unknown as ShardRowLike[];
  const domains = ['economics', 'education', 'workforce_development'];
  const vsStateAvg = buildShardGaps({ rows, referenceRows: rows, domains, domainOf, primaryRaceKey: 'black', comparisonRaceKey: 'ne_state_avg', registry, scope: 'statewide' });
  // educational attainment has no all-races row, so it can only be compared group against group
  const vsWhite = buildShardGaps({ rows, referenceRows: rows, domains, domainOf, primaryRaceKey: 'black', comparisonRaceKey: 'white', registry, scope: 'statewide' });
  const gaps = [...vsStateAvg, ...vsWhite];

  test('restored indicators are ranked again, each under its own name', () => {
    const ids = new Set(gaps.map((g) => g.indicator_id));
    const missing = RESTORED.filter((id) => !ids.has(id));
    expect(missing).toEqual([]);
    for (const g of gaps) expect(g.label).not.toMatch(/series \d+ of \d+/);
    const titles = gaps.filter((g) => g.indicator_id === 'nea_employment_20220725').map((g) => g.label);
    expect(titles).toContain('Unemployment rate');
  });

  test('a lower-is-better measure of a higher-is-better indicator is judged the right way round', () => {
    const un = vsStateAvg.find((g) => g.indicator_id === 'nea_employment_20220725' && g.label === 'Unemployment rate');
    expect(un?.direction).toBe('lower_better');
  });

  test('unresolved measures stay numbered and unranked (working poor)', () => {
    const wp = 'nea_working_poor_20221207';
    expect(gaps.some((g) => g.indicator_id === wp)).toBe(false);
    const blocked = measureLabelCollisions(rows, registry);
    expect([...blocked].some((k) => k.startsWith(`${wp}\u0000`))).toBe(true);
    const items = Object.keys(regMeasures(wp)).filter((m) => registry.get(wp, m)?.comparableAcrossRaces === true).map((m) => ({ key: m, measure: m, label: registry.label(wp, m) }));
    expect(items.length).toBeGreaterThan(1);
    const shown = [...disambiguateMeasureLabels(items).values()];
    expect(shown.every((s) => /series \d+ of \d+$/.test(s))).toBe(true);
    for (const s of shown) expect(containsCodeToken(s)).toBe(false);
  });
});
