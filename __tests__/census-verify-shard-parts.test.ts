/**
 * census-verify reads shards through the core + parts reader (scripts/data-pull/wiring/lib/state-parts.mjs readGeoShardRows) so that split county/place/state
 * shards (geo_shards/<level>-parts.json) are never read half. Fixture: the REAL Douglas County shard (31055) is split into core + part files in a temp tree
 * exactly like the datawriter's split (splitStateShard + a county-parts.json manifest); the rows read back must equal the unsplit shard. No network, no key.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const url = (...p: string[]) => 'file:///' + path.join(ROOT, ...p).replace(/\\/g, '/');

function run(code: string): any {
  const prelude = `import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { readShard, decodeShardRows, shardIds, shardFilesOf, SHARD_DIR } from ${JSON.stringify(url('scripts', 'audits', 'census-verify', 'lib', 'served.mjs'))};
import { readGeoShardRows, splitStateShard } from ${JSON.stringify(url('scripts', 'data-pull', 'wiring', 'lib', 'state-parts.mjs'))};`;
  const out = execFileSync(process.execPath, ['--max-old-space-size=1024', '--input-type=module', '-e', `${prelude}\n${code}`], { encoding: 'utf8', maxBuffer: 1 << 28 });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

describe('census-verify shard reader (core + parts)', () => {
  test('Douglas County rows read from a split tree equal the unsplit shard', () => {
    const r = run(`
      const src = JSON.parse(fs.readFileSync(path.join(SHARD_DIR, 'county', '31055.json'), 'utf8'));
      const domains = [...new Set(src.ind.map((i) => i[2]))];
      const half = domains.slice(0, Math.max(1, Math.floor(domains.length / 2)));
      const cfg = { parts: [{ key: 'partone', domains: half }] };
      const outs = splitStateShard(src, cfg);
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-parts-'));
      fs.mkdirSync(path.join(root, 'county'), { recursive: true });
      for (const o of outs) fs.writeFileSync(path.join(root, 'county', o.key ? '31055.' + o.key + '.json' : '31055.json'), JSON.stringify(o.shard));
      fs.writeFileSync(path.join(root, 'county-parts.json'), JSON.stringify({ v: 1, parts: [{ key: 'partone', ids: ['31055'], domains: half }] }));
      const split = readGeoShardRows(root, 'county', '31055', decodeShardRows);
      const whole = decodeShardRows(src);
      const norm = (rows) => rows.map((x) => JSON.stringify([x.id, x.race, x.year, x.value, x.s, x.why, x.meas, x.moe, x.src, x.gid])).sort();
      const a = norm(split), b = norm(whole);
      fs.rmSync(root, { recursive: true, force: true });
      console.log(JSON.stringify({ parts: outs.length, whole: whole.length, split: split.length, equal: JSON.stringify(a) === JSON.stringify(b) }));
    `);
    expect(r.parts).toBeGreaterThan(1);
    expect(r.whole).toBeGreaterThan(1000);
    expect(r.split).toBe(r.whole);
    expect(r.equal).toBe(true);
  });

  test('readShard on the live tree returns every row of the core file and shardIds never lists a part file', () => {
    const r = run(`
      const ids = shardIds('county');
      const core = JSON.parse(fs.readFileSync(path.join(SHARD_DIR, 'county', '31055.json'), 'utf8'));
      const rs = readShard('county', '31055');
      const files = shardFilesOf('county', '31055');
      console.log(JSON.stringify({ hasDouglas: ids.includes('31055'), noPartIds: ids.every((i) => !/\\.[a-z_]+$/.test(i)), coreRows: core.rows.length, readRows: rs.rows.length, files: files.length, gid: rs.gid === core.gid }));
    `);
    expect(r.hasDouglas).toBe(true);
    expect(r.noPartIds).toBe(true);
    expect(r.readRows).toBeGreaterThanOrEqual(r.coreRows);   // equal when unsplit, core + parts when split
    expect(r.gid).toBe(true);
  });
});
