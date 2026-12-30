/**
 * Guard (R-2 a23): no served geo shard may be version 2 while a v1-only decoder still sits on a path that reads it.
 *
 * lib/geo-shard.ts decodeShard() refuses v2 on purpose. Three readers reach shards through loadGeoRowsDetailed / loadGeoRows,
 * whose loadShardFile() decodes v2 through decodeShardAny. Two readers still call the v1-only decodeShard() on a shard object:
 *   lib/compare-data.ts      shardToCompareRows
 *   lib/analyze-geo-shard.ts decodedRows
 * Today every served shard is v1, so those two are latent. This test fails the day a v2 shard is published unless both
 * have been switched to decodeShardAny, so the change cannot ship half-done.
 */
import fs from 'fs';
import path from 'path';

const ROOT = path.join(__dirname, '..');

/** shard files under <dataDir>/geo_shards whose first bytes say "v":2 (the files are written with "v" first) */
export function servedV2Shards(dataDir: string): string[] {
  const base = path.join(dataDir, 'geo_shards');
  const found: string[] = [];
  const buf = Buffer.alloc(24);
  const walk = (dir: string): void => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) { walk(p); continue; }
      if (!ent.name.endsWith('.json')) continue;
      const fd = fs.openSync(p, 'r');
      try {
        const n = fs.readSync(fd, buf, 0, buf.length, 0);
        if (/^\s*\{\s*"v"\s*:\s*2\b/.test(buf.toString('utf8', 0, n))) found.push(path.relative(base, p));
      } finally { fs.closeSync(fd); }
    }
  };
  if (fs.existsSync(base)) walk(base);
  return found;
}

const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/** reader files that still decode a shard object with the v1-only decodeShard() and never mention decodeShardAny */
export function v1OnlyDecoders(): string[] {
  const out: string[] = [];
  for (const rel of ['lib/compare-data.ts', 'lib/analyze-geo-shard.ts']) {
    const src = read(rel);
    if (/\bdecodeShard\(/.test(src) && !/decodeShardAny/.test(src)) out.push(rel);
  }
  for (const rel of ['components/downloads-client.tsx', 'components/grant-builder-client.tsx', 'components/results-client.tsx']) {
    const src = read(rel);
    if (/\bdecodeShard\(/.test(src) && !/decodeShardAny/.test(src)) out.push(rel);
    if (!/loadGeoRowsDetailed/.test(src)) out.push(`${rel} (does not read through loadGeoRowsDetailed)`);
  }
  return out;
}

/** what blocks publishing a v2 shard from dataDir: empty when none is v2, else the v1-only decoders still in place */
export function guardViolations(dataDir: string): string[] {
  return servedV2Shards(dataDir).length > 0 ? v1OnlyDecoders() : [];
}

describe('v2 shard guard', () => {
  test('the loader every other reader uses decodes v2 (so only direct decodeShard callers are at risk)', () => {
    const src = read('lib/geo-shard.ts');
    expect(src).toMatch(/\.v === 2\)[^\n]*decodeShardAny/);
  });

  test('guard finds a v2 file and ignores v1 files (fixture directory)', () => {
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'v2guard-'));
    try {
      fs.mkdirSync(path.join(dir, 'geo_shards', 'county'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'geo_shards', 'county', '31001.json'), '{"v":1,"level":"county"}');
      expect(servedV2Shards(dir)).toEqual([]);
      fs.writeFileSync(path.join(dir, 'geo_shards', 'county', '31003.json'), '{"v":2,"level":"county"}');
      expect(servedV2Shards(dir)).toEqual([path.join('county', '31003.json')]);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  test('a served v2 shard is reported against both v1-only decoders (fixture directory)', () => {
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'v2guard-'));
    try {
      fs.mkdirSync(path.join(dir, 'geo_shards', 'county'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'geo_shards', 'county', '31003.json'), '{"v":2,"level":"county"}');
      expect(guardViolations(dir)).toEqual(expect.arrayContaining(['lib/compare-data.ts', 'lib/analyze-geo-shard.ts']));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  test('the real public/data: no served shard is v2 while a v1-only decoder remains', () => {
    expect(guardViolations(path.join(ROOT, 'public', 'data'))).toEqual([]);
  });
});
