/**
 * stat-ui: the SEO geo pages (lib/seo-geo.ts) read every geography as its core shard PLUS the overflow parts the level's manifest names
 * (geo_shards/<level>-parts.json), and the part files are never treated as geographies. Fixture: the REAL Douglas County shard (31055) is split
 * into a core and two part files in a temp tree by the datawriter's own splitter (scripts/data-pull/wiring/lib/state-parts.mjs, run in a child node
 * process because Jest cannot load ESM) with a county-parts.json manifest, exactly the layout county parts will ship in. No network, no key.
 *
 * "The unsplit shard" is the real county core MERGED with the real county parts (public/data/geo_shards/county/31055.json is itself only a core
 * since county parts went live: its economics, health and education rows live in 31055.economy/.health/.education.json). The fixture merges them
 * once, writes that whole shard to a temp file and splits THAT, so the comparison still starts from every row Douglas has. An independent oracle
 * (resolved rows of the real core + each real part file, no seo-geo merge code) checks the merge itself.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decodeShard, getFindings, partFilesFor, readShardWithParts, shardIdsOnDisk } from '@/lib/seo-geo';

const ROOT = path.resolve(__dirname, '..');
const REAL = path.join(ROOT, 'public', 'data', 'geo_shards');
const url = (...p: string[]) => 'file:///' + path.join(ROOT, ...p).replace(/\\/g, '/');

let tree = '';
let wholeDir = '';
let wholeFile = '';

function splitDouglas(root: string, parts: number): void {
  const code = `
    import fs from 'node:fs'; import path from 'node:path';
    import { splitStateShard } from ${JSON.stringify(url('scripts', 'data-pull', 'wiring', 'lib', 'state-parts.mjs'))};
    const root = ${JSON.stringify(root)};
    const src = JSON.parse(fs.readFileSync(${JSON.stringify(wholeFile)}, 'utf8'));
    const domains = [...new Set(src.ind.map((i) => i[2]))];
    const n = ${parts};
    const cfg = { parts: Array.from({ length: n }, (_, k) => ({ key: 'p' + (k + 1), domains: domains.filter((_, di) => di % (n + 1) === k + 1) })).filter((p) => p.domains.length) };
    const outs = splitStateShard(src, cfg);
    fs.mkdirSync(path.join(root, 'county'), { recursive: true });
    for (const o of outs) fs.writeFileSync(path.join(root, 'county', o.key ? '31055.' + o.key + '.json' : '31055.json'), JSON.stringify(o.shard));
    fs.writeFileSync(path.join(root, 'county-parts.json'), JSON.stringify({ v: 1, parts: cfg.parts.filter((p) => outs.some((o) => o.key === p.key)).map((p) => ({ key: p.key, ids: ['31055'], domains: p.domains })) }));
    console.log(JSON.stringify({ outs: outs.length }));
  `;
  const out = execFileSync(process.execPath, ['--max-old-space-size=1024', '--input-type=module', '-e', code], { encoding: 'utf8', maxBuffer: 1 << 28 });
  expect(JSON.parse(out.trim().split('\n').pop() as string).outs).toBeGreaterThan(1);
}

/** every row with its dictionary entries resolved, so rows from a merged shard and from the unsplit shard compare regardless of index order */
function resolved(sh: any): string[] {
  return sh.rows
    .map((r: any[]) => JSON.stringify([sh.ind[r[0]][0], sh.ind[r[0]][1], sh.ind[r[0]][2], sh.ind[r[0]][3], sh.src?.[sh.ind[r[0]][4]], sh.race[r[1]], r[2], r[3], r[4] > 1 ? sh.why[r[4] - 2] : r[4], r[5] > 0 ? sh.meas[r[5]] : '', r[6] ?? null]))
    .sort();
}

beforeAll(() => {
  // the whole Douglas shard: the real core + the real parts the manifest names, merged by seo-geo, written as a plain unsplit shard (no manifest beside it)
  const realCore = path.join(REAL, 'county', '31055.json');
  wholeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'seo-geo-whole-'));
  fs.mkdirSync(path.join(wholeDir, 'county'));
  wholeFile = path.join(wholeDir, 'county', '31055.json');
  fs.writeFileSync(wholeFile, JSON.stringify(readShardWithParts('county', '31055', realCore)));
  tree = fs.mkdtempSync(path.join(os.tmpdir(), 'seo-geo-parts-'));
  splitDouglas(tree, 2);
});
afterAll(() => {
  fs.rmSync(tree, { recursive: true, force: true });
  fs.rmSync(wholeDir, { recursive: true, force: true });
});

describe('seo-geo reads a split county as core + parts', () => {
  const realCore = path.join(REAL, 'county', '31055.json');
  const realFile = () => wholeFile;
  const splitFile = () => path.join(tree, 'county', '31055.json');

  test('the whole shard is the real core plus every real part (an oracle that does not use seo-geo\'s merge): same rows, dictionary entries resolved', () => {
    const files = [realCore, ...partFilesFor(REAL, 'county', '31055')];
    expect(files.length).toBeGreaterThan(1); // county parts are live: the real core alone is not Douglas
    const union = files.flatMap((f) => resolved(JSON.parse(fs.readFileSync(f, 'utf8')))).sort();
    const whole = JSON.parse(fs.readFileSync(realFile(), 'utf8'));
    expect(whole.rows.length).toBe(union.length);
    expect(resolved(whole)).toEqual(union);
  });

  test('the fixture really is split: the core alone has fewer rows than the whole shard', () => {
    const whole = JSON.parse(fs.readFileSync(realFile(), 'utf8'));
    const core = JSON.parse(fs.readFileSync(splitFile(), 'utf8'));
    expect(core.rows.length).toBeLessThan(whole.rows.length);
    expect(partFilesFor(tree, 'county', '31055').length).toBeGreaterThanOrEqual(1);
  });

  test('Douglas rows read from core + parts equal the unsplit shard (every dictionary entry resolved)', () => {
    const whole = JSON.parse(fs.readFileSync(realFile(), 'utf8'));
    const merged = readShardWithParts('county', '31055', splitFile());
    expect(merged.rows.length).toBe(whole.rows.length);
    expect(resolved(merged)).toEqual(resolved(whole));
  });

  test('the Douglas SEO table (figures, vintage, counts, domains, admission) is identical to the unsplit shard', () => {
    const whole = decodeShard('county', '31055', realFile());
    const split = decodeShard('county', '31055', splitFile());
    expect(whole.dataPoints).toBeGreaterThan(100);
    expect(split).toEqual(whole);
  });

  test('the findings the Douglas page prints are identical to the unsplit shard', () => {
    const whole = decodeShard('county', '31055', realFile());
    const split = decodeShard('county', '31055', splitFile());
    expect(getFindings('Douglas', split.table, 'county')).toEqual(getFindings('Douglas', whole.table, 'county'));
  });

  test('a core-only read would have dropped figures (the failure this guards against)', () => {
    const whole = decodeShard('county', '31055', realFile());
    // the live site's Douglas page reads core + parts too: the real tree decodes to the same table as the merged whole shard
    expect(decodeShard('county', '31055', realCore).dataPoints).toBe(whole.dataPoints);
    const coreOnlyTree = fs.mkdtempSync(path.join(os.tmpdir(), 'seo-geo-core-'));
    try {
      fs.mkdirSync(path.join(coreOnlyTree, 'county'));
      fs.copyFileSync(splitFile(), path.join(coreOnlyTree, 'county', '31055.json')); // no manifest: the core is everything
      const coreOnly = decodeShard('county', '31055', path.join(coreOnlyTree, 'county', '31055.json'));
      expect(coreOnly.dataPoints).toBeLessThan(whole.dataPoints);
    } finally {
      fs.rmSync(coreOnlyTree, { recursive: true, force: true });
    }
  });

  test('a part the manifest names for this county but missing on disk throws (never a shorter table)', () => {
    const t = fs.mkdtempSync(path.join(os.tmpdir(), 'seo-geo-missing-'));
    try {
      splitDouglas(t, 2);
      fs.rmSync(partFilesFor(t, 'county', '31055')[0]);
      expect(() => decodeShard('county', '31055', path.join(t, 'county', '31055.json'))).toThrow();
    } finally {
      fs.rmSync(t, { recursive: true, force: true });
    }
  });

  test('a county outside a part\'s ids reads its core only', () => {
    expect(partFilesFor(tree, 'county', '31001')).toEqual([]);
    expect(partFilesFor(tree, 'county', '31055').length).toBeGreaterThanOrEqual(1);
  });

  test('a part with a {id} file template and no ids resolves per geography', () => {
    const t = fs.mkdtempSync(path.join(os.tmpdir(), 'seo-geo-tpl-'));
    try {
      fs.writeFileSync(path.join(t, 'place-parts.json'), JSON.stringify({ v: 1, parts: [{ key: 'health', file: 'place/{id}.health.json', domains: ['health'] }] }));
      expect(partFilesFor(t, 'place', 'city_st._paul')).toEqual([path.join(t, 'place', 'city_st._paul.health.json')]);
    } finally {
      fs.rmSync(t, { recursive: true, force: true });
    }
  });
});

describe('part files are never geographies', () => {
  test('shardIdsOnDisk lists the cores and skips the part files, even for place ids that contain a dot', () => {
    const t = fs.mkdtempSync(path.join(os.tmpdir(), 'seo-geo-ids-'));
    try {
      fs.mkdirSync(path.join(t, 'place'));
      for (const f of ['city_omaha', 'city_omaha.health', 'city_st._paul', 'city_st._paul.health', 'city_lincoln']) fs.writeFileSync(path.join(t, 'place', `${f}.json`), '{}');
      fs.writeFileSync(path.join(t, 'place-parts.json'), JSON.stringify({ v: 1, parts: [{ key: 'health', ids: ['city_omaha', 'city_st._paul'], domains: ['health'] }] }));
      expect(shardIdsOnDisk(t, 'place').sort()).toEqual(['city_lincoln', 'city_omaha', 'city_st._paul']);
    } finally {
      fs.rmSync(t, { recursive: true, force: true });
    }
  });

  test('with no manifest every file is a geography (a dotted place id such as city_st._paul stays listed)', () => {
    const t = fs.mkdtempSync(path.join(os.tmpdir(), 'seo-geo-ids2-'));
    try {
      fs.mkdirSync(path.join(t, 'place'));
      for (const f of ['city_omaha', 'city_st._paul']) fs.writeFileSync(path.join(t, 'place', `${f}.json`), '{}');
      expect(shardIdsOnDisk(t, 'place').sort()).toEqual(['city_omaha', 'city_st._paul']);
    } finally {
      fs.rmSync(t, { recursive: true, force: true });
    }
  });

  test('the live tree: state lists only Nebraska, and no level lists a part file of its manifest', () => {
    expect(shardIdsOnDisk(REAL, 'state')).toEqual(['31']);
    for (const level of ['state', 'county', 'place', 'zcta']) {
      const manifestFile = path.join(REAL, `${level}-parts.json`);
      if (!fs.existsSync(manifestFile)) continue;
      const ids = new Set(shardIdsOnDisk(REAL, level));
      for (const p of JSON.parse(fs.readFileSync(manifestFile, 'utf8')).parts ?? []) {
        const base = path.basename(String(p.file ?? '')).replace(/\.json$/, '');
        if (base && !base.includes('{id}')) expect(ids.has(base)).toBe(false);
      }
    }
  });

  test('geo_shards/index.json never lists a part file as a geography', () => {
    const index = JSON.parse(fs.readFileSync(path.join(REAL, 'index.json'), 'utf8'));
    for (const level of Object.keys(index.levels)) {
      const manifestFile = path.join(REAL, `${level}-parts.json`);
      if (!fs.existsSync(manifestFile)) continue;
      const partIds = new Set<string>();
      for (const id of Object.keys(index.levels[level])) {
        for (const f of partFilesFor(REAL, level, id)) partIds.add(path.basename(f).replace(/\.json$/, ''));
      }
      for (const id of Object.keys(index.levels[level])) expect(partIds.has(id)).toBe(false);
    }
    // state: Nebraska is one geography whose index entry totals core + parts
    expect(Object.keys(index.levels.state)).toEqual(['31']);
  });

  test('the sitemap and /nebraska list geographies through getCities/getCounties/getZips, which read shardIdsOnDisk and the crosswalk, never the raw directory', () => {
    const src = fs.readFileSync(path.join(ROOT, 'lib', 'seo-geo.ts'), 'utf8');
    expect(src).toMatch(/withoutPlaceAliasTwins\(shardIdsOnDisk\(SHARD_DIR, 'place'\)\)/);
    expect(src).not.toMatch(/readdirSync\(path\.join\(SHARD_DIR, 'place'\)\)/);
    // counties come from the crosswalk and ZIPs from the geometry file, so a part file in those directories cannot become a page
    expect(src).toMatch(/r\.geography_type === 'county' && \/\^31\\d\{3\}\$\/\.test\(r\.geography_id\)/);
    expect(src).toMatch(/readJson<[^>]*>\('nebraska-zips\.geojson'\)/);
  });

  test('the progress cache and the index fingerprint change when any level\'s parts manifest or part file changes', () => {
    const src = fs.readFileSync(path.join(ROOT, 'lib', 'seo-geo.ts'), 'utf8');
    expect(src).toMatch(/partFilesFor\(SHARD_DIR, level, id\)\.map\(fileStamp\)/);
    expect(src).toMatch(/for \(const lvl of \['state', 'county', 'place', 'zcta'\]\) parts\.push\(fileStamp\(path\.join\(SHARD_DIR, `\$\{lvl\}-parts\.json`\)\)\)/);
  });
});

describe('the ui-verify audits read core + parts', () => {
  const dir = path.join(ROOT, 'scripts', 'audits', 'ui-verify');
  test('every audit that reads shards goes through geo-shard-io.mjs (readGeoShardRows) and none reads a shard file directly', () => {
    for (const f of ['seo-year-mix.mjs', 'topcode-scan.mjs', 'gate-drop-scan.mjs', 'format-roundtrip-audit.mjs', 'unit-scale-audit.mjs']) {
      const src = fs.readFileSync(path.join(dir, f), 'utf8');
      expect(src).toMatch(/from '\.\/geo-shard-io\.mjs'/);
      expect(src).not.toMatch(/readdirSync\(/);
      expect(src).not.toMatch(/JSON\.parse\(fs\.readFileSync\(path\.join\(dir/);
    }
    expect(fs.readFileSync(path.join(dir, 'geo-shard-io.mjs'), 'utf8')).toMatch(/readGeoShardRows\(root, level, id, decodeRaw\)/);
  });

  test('geo-shard-io reads Douglas from a split tree identically to the unsplit shard, and lists no part file', () => {
    const code = `
      import fs from 'node:fs'; import path from 'node:path';
      import { shardIds, readRows } from ${JSON.stringify(url('scripts', 'audits', 'ui-verify', 'geo-shard-io.mjs'))};
      const whole = readRows('county', '31055', ${JSON.stringify(REAL)});
      const split = readRows('county', '31055', ${JSON.stringify(tree)});
      const norm = (rows) => rows.map((r) => JSON.stringify(r)).sort();
      console.log(JSON.stringify({ whole: whole.length, split: split.length, equal: JSON.stringify(norm(whole)) === JSON.stringify(norm(split)), ids: shardIds('county', ${JSON.stringify(tree)}) }));
    `;
    const out = execFileSync(process.execPath, ['--max-old-space-size=1024', '--input-type=module', '-e', code], { encoding: 'utf8', maxBuffer: 1 << 28 });
    const r = JSON.parse(out.trim().split('\n').pop() as string);
    expect(r.whole).toBeGreaterThan(1000);
    expect(r.split).toBe(r.whole);
    expect(r.equal).toBe(true);
    expect(r.ids).toEqual(['31055']);
  });
});
