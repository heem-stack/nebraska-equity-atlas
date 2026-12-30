/**
 * R-2 a10: Analyze reaches the Phase 2 and Phase 3 topics. lib/analyze-topics.ts says which registry series belong to which topic and
 * which one or two measures head each topic. Real registry, real manifests, real state shard: a rename or a re-registration fails here.
 */
import fs from 'fs';
import path from 'path';
import { ANALYZE_TOPICS, topicOf, topicsForDomain, topicSeriesIds } from '@/lib/analyze-topics';
import { mergedShard } from './helpers/geo-shard-serve';
import type { GeoShard } from '@/lib/geo-shard';

const DATA = path.join(process.cwd(), 'public/data');
const registry = JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8').replace(/^\uFEFF/, '')).indicators as Record<string, { domain: string; hidden?: boolean; supersededBy?: string; comparableAcrossRaces?: boolean; unit?: string }>;
const visible = Object.keys(registry).filter((id) => !registry[id].hidden && !registry[id].supersededBy);
const MAN = path.join(process.cwd(), 'scripts/data-pull/manifests');
const manifestIds = (re: RegExp): Set<string> => {
  const out = new Set<string>();
  for (const f of fs.readdirSync(MAN).filter((x) => re.test(x))) {
    for (const id of Object.keys(JSON.parse(fs.readFileSync(path.join(MAN, f), 'utf8')))) if (registry[id] && !registry[id].hidden && !registry[id].supersededBy) out.add(id);
  }
  return out;
};
const TOPIC_MANIFESTS: Record<string, RegExp> = {
  births: /^vital_births_indicator_metadata/,
  deaths: /^(health_vital_deaths_.*|health_nchs_cvd)_indicator_metadata/,
  cancer: /^cancer.*_indicator_metadata/,
  'providers-ems': /^providers_ems_indicator_metadata/,
  'disability-dd': /^disability_.*_indicator_metadata/,
  medicaid: /^health_insurance_medicaid_indicator_metadata/,
  environment: /^environment_indicator_metadata/,
  education: /^education_.*_indicator_metadata/,
  demographics: /^demographics_indicator_metadata/,
  workforce: /^workforce_jobs_.*_indicator_metadata/,
  'econ-dev': /^econ_dev_.*_indicator_metadata/,
};

describe('the topic list', () => {
  it('names the 7 Phase 2 and 4 Phase 3 topics, each with a plain label and a one-sentence blurb', () => {
    expect(ANALYZE_TOPICS.map((t) => t.id)).toEqual(['births', 'deaths', 'cancer', 'providers-ems', 'disability-dd', 'medicaid', 'environment', 'education', 'demographics', 'workforce', 'econ-dev']);
    for (const t of ANALYZE_TOPICS) {
      expect(t.label.length).toBeGreaterThan(5);
      expect(t.blurb.length).toBeGreaterThan(30);
      expect(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(t.label + t.blurb)).toBe(false);
    }
  });
  it('each Analyze domain page shows its own topics; "all" shows every topic; a domain with none shows none', () => {
    const ids = (d: string) => topicsForDomain(d).map((t) => t.id);
    expect(ids('health')).toEqual(['births', 'deaths', 'cancer', 'providers-ems', 'disability-dd', 'environment']);
    expect(ids('health_insurance')).toEqual(['medicaid']);
    expect(ids('education')).toEqual(['education']);
    expect(ids('demographics')).toEqual(['demographics']);
    expect(ids('workforce_development')).toEqual(['workforce']);
    expect(ids('economics')).toEqual(['econ-dev']);
    expect(ids('all')).toHaveLength(11);
    expect(ids('civic')).toEqual([]);
  });
});

describe('which registry series belong to which topic', () => {
  it('a series belongs to at most one topic; topicSeriesIds and topicOf agree', () => {
    const seen = new Map<string, string>();
    for (const t of ANALYZE_TOPICS) for (const id of topicSeriesIds(t.id, registry)) {
      expect(seen.get(id)).toBeUndefined();
      seen.set(id, t.id);
      expect(topicOf(id, registry[id].domain)).toBe(t.id);
    }
  });
  for (const t of ANALYZE_TOPICS) {
    // education, demographics and workforce are the whole registry domain (earlier releases' series too), so only the manifest's recall is a test there
    const byDomain = ['education', 'demographics', 'workforce'].includes(t.id);
    it(`${t.id}: at least ${byDomain ? '93' : '97'}% of the manifest's visible series are in the topic${byDomain ? '' : ', and at least 97% of the topic\'s series are in the manifest'}`, () => {
      const man = manifestIds(TOPIC_MANIFESTS[t.id]);
      const mine = new Set(topicSeriesIds(t.id, registry));
      expect(man.size).toBeGreaterThan(50);
      const both = [...mine].filter((x) => man.has(x)).length;
      expect(both / man.size).toBeGreaterThanOrEqual(byDomain ? 0.93 : 0.97);
      if (!byDomain) expect(both / mine.size).toBeGreaterThanOrEqual(0.97);
    });
  }
  it('a hidden or superseded series is never listed', () => {
    const all = new Set(ANALYZE_TOPICS.flatMap((t) => topicSeriesIds(t.id, registry)));
    for (const id of all) { expect(registry[id].hidden).toBeFalsy(); expect(registry[id].supersededBy).toBeFalsy(); }
    expect(all.size).toBeGreaterThan(4000);
  });
});

describe('the headline measures', () => {
  // Nebraska's rows are its core shard plus the overflow parts the manifest lists (lib/geo-shard.ts loadStateRows)
  const stateFiles: GeoShard[] = [mergedShard<GeoShard>('state', '31')];
  const partsFile = path.join(DATA, 'geo_shards', 'state-parts.json');
  if (fs.existsSync(partsFile)) {
    for (const p of (JSON.parse(fs.readFileSync(partsFile, 'utf8')).parts ?? []) as Array<{ file: string }>) stateFiles.push(JSON.parse(fs.readFileSync(path.join(DATA, 'geo_shards', p.file), 'utf8')));
  }
  const published = (id: string, race: string): boolean => stateFiles.some((state) => {
    // a series can be listed more than once in a shard's dictionary (one entry per source file): every entry counts
    const idx = new Set(state.ind.map((x, i) => (x[0] === id ? i : -1)).filter((i) => i >= 0));
    const r = state.race.findIndex((x) => x[0] === race);
    return idx.size > 0 && r >= 0 && state.rows.some((row) => idx.has(row[0]) && row[1] === r && row[3] != null && row[4] === 0);
  });
  it('every topic but demographics has one or two; each is a visible series of that topic, comparable across races, with a published Black and White figure for Nebraska', () => {
    const bad: string[] = [];
    for (const t of ANALYZE_TOPICS) {
      if (t.id === 'demographics') { expect(t.headline).toEqual([]); continue; }
      expect(t.headline.length).toBeGreaterThanOrEqual(1);
      expect(t.headline.length).toBeLessThanOrEqual(2);
      for (const id of t.headline) {
        if (!registry[id]) { bad.push(`${id}: not in the registry`); continue; }
        if (topicOf(id, registry[id].domain) !== t.id) bad.push(`${id}: not in topic ${t.id}`);
        if (registry[id].comparableAcrossRaces !== true) bad.push(`${id}: not comparable across races`);
        for (const race of ['black', 'white']) if (!published(id, race)) bad.push(`${id}: no published ${race} figure for Nebraska`);
      }
    }
    expect(bad).toEqual([]);
  });
});
