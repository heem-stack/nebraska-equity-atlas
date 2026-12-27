/**
 * fix-p12-labels, problem A: the /analyze/compare indicator picker told same-titled indicators apart by spelling their registry id
 * ("Child poverty rate (nea sj acs pct child poverty)"). The disambiguator must come from registry metadata a reader understands
 * (source, data years, geography reach), never from the id, and every member of a same-titled group must get one.
 */
import fs from 'fs';
import path from 'path';
import { createRegistry, type IndicatorRegistry } from '../lib/indicator-registry';
import { buildCatalog, type DownloadsIndicatorLike } from '../lib/compare-data';
import { containsCodeToken } from '../lib/readable-label';

const DATA = path.join(__dirname, '..', 'public', 'data');
const registryDoc = JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8').replace(/^\uFEFF/, '')) as IndicatorRegistry;
const registry = createRegistry(registryDoc);
const dl = JSON.parse(fs.readFileSync(path.join(DATA, 'downloads_meta.json'), 'utf8')) as { indicators: DownloadsIndicatorLike[] };
const { entries } = buildCatalog(registry, dl.indicators);

const idTokens = (id: string) => new Set(id.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
/** the trailing "(...)" group of a label, or null */
const tail = (label: string): string | null => /\s\(([^()]*)\)$/.exec(label)?.[1] ?? null;

describe('real registry: no picker label spells a registry id', () => {
  test('the three reported labels are gone', () => {
    const all = entries.map((e) => e.label).join('\n');
    expect(all).not.toMatch(/nea sj acs pct child poverty/i);
    expect(all).not.toMatch(/nea health chr in\b/i);
    expect(all).not.toMatch(/Children in poverty \(education race\)/i);
  });

  test('a disambiguating suffix is never made of the entry\'s own id words', () => {
    const bad: string[] = [];
    for (const e of entries) {
      const t = tail(e.label);
      if (!t) continue;
      if (registry.label(e.id).includes(`(${t})`)) continue; // part of the registry title itself
      const words = t.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
      const ids = idTokens(e.id);
      if (words.length && words.every((w) => ids.has(w))) bad.push(`${e.id} | ${e.label}`);
    }
    expect(bad).toEqual([]);
  });

  test('a disambiguating suffix carries no code token and is not "variant n"', () => {
    const bad: string[] = [];
    for (const e of entries) {
      const t = tail(e.label);
      if (!t || registry.label(e.id).includes(`(${t})`)) continue;
      if (containsCodeToken(t) || /^variant \d+$/i.test(t)) bad.push(`${e.id} | ${e.label}`);
    }
    expect(bad).toEqual([]);
  });

  test('the poverty entries are told apart by source or data years', () => {
    const labels = (ids: string[]) => ids.map((id) => entries.find((e) => e.id === id)?.label);
    const got = labels(['nea_sj_acs_pct_child_poverty', 'nea_health_chr_children_in_poverty', 'education.children_poverty_race']);
    expect(got.every(Boolean)).toBe(true);
    expect(new Set(got).size).toBe(3);
    expect(got[0]).toMatch(/^Child poverty rate/);
    expect(got[1]).toMatch(/^Children in poverty \(.*2025/);
    expect(got[2]).toMatch(/^Children in poverty \(.*2024/);
  });

  test('no two entries of a domain share a label', () => {
    const seen = new Map<string, string>();
    const dup: string[] = [];
    for (const e of entries) {
      const k = `${e.domain}|${e.label}`;
      if (seen.has(k)) dup.push(`${seen.get(k)} / ${e.id} | ${e.label}`);
      seen.set(k, e.id);
    }
    expect(dup).toEqual([]);
  });

  test('every member of a same-titled group is told apart, including the one whose id had the fewest words', () => {
    // "Adults with diabetes" next to "Adults with diabetes (prevalence)" used to leave the first one bare
    const diab = entries.filter((e) => /^Adults with diabetes/.test(e.label));
    expect(diab.length).toBeGreaterThanOrEqual(2);
    expect(diab.every((e) => /\(.+\)$/.test(e.label))).toBe(true);
  });
});

describe('cascade on a small registry (deterministic)', () => {
  type Ind = Record<string, unknown>;
  const reg = (inds: Record<string, Ind>) =>
    createRegistry({ indicators: Object.fromEntries(Object.entries(inds).map(([id, e]) => [id, { domain: 'health', unit: 'percent_0_100', ...e }])) } as unknown as IndicatorRegistry);
  const dls = (ids: string[], levels: Record<string, number> = { state: 5 }): DownloadsIndicatorLike[] => ids.map((id) => ({ id, levels, published: levels }));
  const labelsOf = (r: ReturnType<typeof reg>, ids: string[], d = dls(ids)) => buildCatalog(r, d).entries.map((e) => e.label).sort();

  test('source first, cleaned of table ids', () => {
    const r = reg({
      a_one: { label: 'Rate of x', source: 'U.S. Census Bureau, American Community Survey 5-year estimates', vintage: '2024' },
      b_two: { label: 'Rate of x', source: 'ACS 5-year B05003', vintage: '2024' },
    });
    const out = labelsOf(r, ['a_one', 'b_two']);
    expect(out).toEqual(['Rate of x (ACS 5-year)', 'Rate of x (American Community Survey 5-year estimates)']);
    for (const l of out) expect(l).not.toMatch(/a one|b two|B05003/);
  });

  test('same source: data years tell them apart', () => {
    const r = reg({
      a_one: { label: 'Rate of y', source: 'CDC BRFSS', vintage: '2011-2021' },
      b_two: { label: 'Rate of y', source: 'CDC BRFSS', vintage: '2022-2025' },
    });
    expect(labelsOf(r, ['a_one', 'b_two'])).toEqual(['Rate of y (2011–2021 data)', 'Rate of y (2022–2025 data)']);
  });

  test('a member with no source is separated by source plus years, never by its id', () => {
    const r = reg({
      a_one: { label: 'Rate of z', source: 'Source A', vintage: '2024' },
      b_two: { label: 'Rate of z', vintage: '2024' },
      c_three: { label: 'Rate of z', source: 'Source C', vintage: '2025' },
    });
    const out = labelsOf(r, ['a_one', 'b_two', 'c_three']);
    expect(new Set(out).size).toBe(3);
    for (const l of out) expect(l).not.toMatch(/\b(one|two|three)\b/i);
  });

  test('geography reach separates entries the source and years do not', () => {
    const r = reg({
      a_one: { label: 'Rate of w', source: 'S', vintage: '2024' },
      b_two: { label: 'Rate of w', source: 'S', vintage: '2024' },
    });
    const d: DownloadsIndicatorLike[] = [{ id: 'a_one', levels: { state: 1 }, published: { state: 1 } }, { id: 'b_two', levels: { state: 1, county: 9, tract: 9 }, published: { state: 1, county: 9, tract: 9 } }];
    const out = labelsOf(r, ['a_one', 'b_two'], d);
    expect(out).toEqual(['Rate of w (down to census tracts)', 'Rate of w (statewide only)']);
  });

  test('"variant n" only when no metadata separates the entries', () => {
    const r = reg({ a_one: { label: 'Rate of v', source: 'S', vintage: '2024' }, b_two: { label: 'Rate of v', source: 'S', vintage: '2024' } });
    expect(labelsOf(r, ['a_one', 'b_two'])).toEqual(['Rate of v (variant 1)', 'Rate of v (variant 2)']);
  });
});
