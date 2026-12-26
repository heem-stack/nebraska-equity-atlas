/**
 * @jest-environment node
 *
 * The REI reads ACS race series from public/data/geo_shards. stat-datawriter splits big shards into a core file plus parts (state: geo_shards/state-parts.json,
 * counties/places/ZIP areas: geo_shards/<level>-parts.json); a reader that opens only the core file silently loses rows. These tests pin that
 * rei-acs-shards.mjs reads core + parts (through readGeoShardRows) and that its staleness hash covers every part.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'public', 'data');
const SHARD_MODULE = path.join(ROOT, 'scripts', 'data-quality', 'rei-acs-shards.mjs').replace(/\\/g, '/');

/** run a snippet in a node ESM context with the REI shard module imported as m; the snippet prints one JSON value */
function runShardModule(body: string): any {
  const code = `import * as m from 'file:///${SHARD_MODULE}'; const out = await (async () => { ${body} })(); process.stdout.write(JSON.stringify(out));`;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }));
}

type Shard = { ind: unknown[][]; race: unknown[][]; rows: any[][]; [k: string]: unknown };
const readJson = (f: string): Shard => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));

/** independent merge for the expectation: decode each file with ITS OWN lookup tables, then keep (indicator id, race, year, value, suppression flag, meta) */
function decodeFile(f: string) {
  const s = readJson(f);
  return s.rows.map((r) => ({ iid: (s.ind[r[0]] as any)[0], race: (s.race[r[1]] as any)?.[0], year: r[2], v: r[3], supp: r[4], meta: r.length > 6 ? r[6] : null }));
}
function partFiles(shards: string, level: string, id: string): string[] {
  const man = path.join(shards, `${level}-parts.json`);
  if (!fs.existsSync(man)) return [];
  const m = JSON.parse(fs.readFileSync(man, 'utf8').replace(/^\uFEFF/, ''));
  return (m.parts ?? [])
    .filter((p: any) => level === 'state' || !p.ids || p.ids.includes(id))
    .map((p: any) => path.join(shards, level === 'state' ? p.file : p.file ? p.file.replace('{id}', id) : `${level}/${id}.${p.key}.json`));
}

describe('REI ACS shard reader and split shards', () => {
  const shards = path.join(DATA, 'geo_shards');

  test('a county split into core + parts reads the same rows as the unsplit shard (Douglas)', () => {
    const douglas = path.join(shards, 'county', '31055.json');
    expect(fs.existsSync(douglas)).toBe(true);
    // Whatever the real layout is today (single file or core + parts), the reference is ONE unsplit file built here: the core followed by every part
    // the manifest names, each decoded with ITS OWN lookup tables and re-encoded with a single union table. Reading order is core first, then parts in manifest order.
    const files = [douglas, ...partFiles(shards, 'county', '31055')];
    const base = readJson(douglas);
    const indTable: unknown[][] = [];
    const raceTable: unknown[][] = [];
    const indOf = new Map<string, number>();
    const raceOf = new Map<string, number>();
    const rows: any[][] = [];
    for (const f of files) {
      const sh = readJson(f);
      for (const r of sh.rows) {
        const ind = sh.ind[r[0]] as any[];
        const race = sh.race[r[1]] as any[];
        if (!indOf.has(ind[0])) { indOf.set(ind[0], indTable.length); indTable.push(ind); }
        if (!raceOf.has(race[0])) { raceOf.set(race[0], raceTable.length); raceTable.push(race); }
        rows.push([indOf.get(ind[0]), raceOf.get(race[0]), ...r.slice(2)]);
      }
    }
    const unsplitShard: Shard = { ...base, ind: indTable, race: raceTable, rows };
    expect(rows.length).toBeGreaterThan(0);

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rei-split-'));
    try {
      const t = tmp.replace(/\\/g, '/');
      // (a) the unsplit file alone, no manifest
      fs.mkdirSync(path.join(tmp, 'unsplit', 'geo_shards', 'county'), { recursive: true });
      fs.writeFileSync(path.join(tmp, 'unsplit', 'geo_shards', 'county', '31055.json'), JSON.stringify(unsplitShard));
      // (b) the real core file alone (what a reader that ignores the parts would see)
      fs.mkdirSync(path.join(tmp, 'coreonly', 'geo_shards', 'county'), { recursive: true });
      fs.writeFileSync(path.join(tmp, 'coreonly', 'geo_shards', 'county', '31055.json'), JSON.stringify(base));
      const reread = (dir: string) => runShardModule(`return m.readAcsGeo('${dir}', 'county', '31055');`);
      const realSplit = reread(DATA.replace(/\\/g, '/')); // the real shards, read through core + parts
      const unsplit = reread(`${t}/unsplit`);
      const coreOnly = reread(`${t}/coreonly`);
      expect(Object.keys(unsplit).length).toBeGreaterThan(0);
      expect(realSplit).toEqual(unsplit);
      // when Douglas is split for real, reading only the core file would lose data (the test is only meaningful then)
      if (files.length > 1) expect(Object.keys(coreOnly).length).toBeLessThan(Object.keys(unsplit).length);
      // the hash file list names the core, the manifest and every part
      const listed = runShardModule(`return m.shardFilesFor('${DATA.replace(/\\/g, '/')}', 'county', '31055');`).map((f: string) => path.basename(f));
      expect(listed[0]).toBe('31055.json');
      expect(listed).toContain('county-parts.json');
      for (const f of files.slice(1)) expect(listed).toContain(path.basename(f));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('the staleness hash covers the split manifest of every level the REI reads and every part (adding or removing a manifest changes it)', () => {
    const UTIL = path.join(ROOT, 'scripts', 'data-quality', 'rei-build-util.mjs').replace(/\\/g, '/');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rei-hash-'));
    try {
      const t = tmp.replace(/\\/g, '/');
      const cases: [string, string][] = [['state', '31'], ['county', '31055'], ['place', 'city_omaha'], ['zcta', '68124']];
      for (const [lv, id] of cases) {
        fs.mkdirSync(path.join(tmp, 'geo_shards', lv), { recursive: true });
        fs.writeFileSync(path.join(tmp, 'geo_shards', lv, `${id}.json`), '{}');
      }
      const hashOf = (lv: string, id: string): string =>
        runShardModule(`const u = await import('file:///${UTIL}'); return u.hashFiles(m.shardFilesFor('${t}', '${lv}', '${id}'));`);
      const names = (lv: string, id: string): string[] =>
        runShardModule(`return m.shardFilesFor('${t}', '${lv}', '${id}');`).map((f: string) => path.basename(f));
      for (const [lv, id] of cases) {
        expect(names(lv, id)).toContain(`${lv}-parts.json`); // listed even when the manifest does not exist yet
        const before = hashOf(lv, id);
        const man = path.join(tmp, 'geo_shards', `${lv}-parts.json`);
        const partRel = lv === 'state' ? 'state/31.x.json' : `${lv}/${id}.x.json`;
        fs.writeFileSync(man, JSON.stringify({ v: 1, parts: [{ key: 'x', file: partRel, ids: [id] }] }));
        fs.writeFileSync(path.join(tmp, 'geo_shards', partRel), '{}');
        const added = hashOf(lv, id);
        expect(added).not.toBe(before); // adding a manifest changes the hash
        expect(names(lv, id)).toHaveLength(3); // core, manifest, part
        fs.writeFileSync(path.join(tmp, 'geo_shards', partRel), '{"a":1}');
        expect(hashOf(lv, id)).not.toBe(added); // changing a part changes it
        fs.unlinkSync(man);
        fs.unlinkSync(path.join(tmp, 'geo_shards', partRel));
        expect(hashOf(lv, id)).toBe(before); // removing the manifest restores the unsplit hash
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('every REI ACS id and the group population are found for the state, whether or not the state shard is split', () => {
    const got = runShardModule(`const o = m.readAcsGeo('${DATA.replace(/\\/g, '/')}', 'state', '31'); return { ids: Object.keys(o), ACS: m.ACS_INDICATORS };`);
    expect([...got.ids].sort()).toEqual([...got.ACS].sort());
    // independent expectation: values rebuilt here from core + parts, first copy wins
    const files = [path.join(shards, 'state', '31.json'), ...partFiles(shards, 'state', '31')];
    const want = new Map<string, number>();
    for (const r of files.flatMap(decodeFile)) {
      if (!got.ACS.includes(r.iid) || r.race !== 'white' || r.year !== 2022 || r.supp || r.v == null) continue;
      if (!want.has(r.iid)) want.set(r.iid, r.v);
    }
    const out = runShardModule(`const o = m.readAcsGeo('${DATA.replace(/\\/g, '/')}', 'state', '31'); const r = {}; for (const [k, y] of Object.entries(o)) if (y[2022]?.white) r[k] = y[2022].white.v; return r;`);
    expect(Object.keys(out).length).toBe(want.size);
    for (const [k, v] of want) expect(out[k]).toBe(v);
  });

  test('for real split manifests the REI reader returns the same rows as a core + parts merge', () => {
    for (const level of ['county', 'place', 'zcta']) {
      const man = path.join(shards, `${level}-parts.json`);
      if (!fs.existsSync(man)) continue; // not split (yet)
      const m = JSON.parse(fs.readFileSync(man, 'utf8').replace(/^\uFEFF/, ''));
      for (const p of m.parts ?? []) {
        for (const id of (p.ids ?? []).slice(0, 3)) {
          const files = [path.join(shards, level, `${id}.json`), ...partFiles(shards, level, id)];
          expect(files.length).toBeGreaterThan(1);
          const out = runShardModule(`const o = m.readAcsGeo('${DATA.replace(/\\/g, '/')}', '${level}', '${id}'); return Object.keys(o).sort();`);
          const ids = new Set(files.flatMap(decodeFile).filter((r) => r.race === 'white' && !r.supp && r.v != null && Number(r.year) >= 2010).map((r) => r.iid));
          const acs = runShardModule(`return m.ACS_INDICATORS;`) as string[];
          expect(out).toEqual(acs.filter((i) => ids.has(i)).sort());
        }
      }
    }
  });
});
