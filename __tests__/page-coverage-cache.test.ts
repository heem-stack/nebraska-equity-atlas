/**
 * @jest-environment node
 *
 * The incremental scan cache must be INVISIBLE: scanning from cached per-shard summaries gives exactly the aggregates of a full parse,
 * a changed shard is re-parsed, and a SCAN_VERSION or key change invalidates the summary.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { openData, scanShards, type Level, type Scan } from '../scripts/audits/page-coverage/harness';

const ROOT = path.join(__dirname, '..');
const data = openData(ROOT);
const ANCHORS = [{ level: 'state' as Level, id: '31' }, { level: 'county' as Level, id: '31005' }, { level: 'place' as Level, id: 'city_omaha' }, { level: 'zcta' as Level, id: '68104' }];
const OPTS = { perLevel: 3, anchors: ANCHORS };

/** order-independent serialisation of everything a Scan holds */
function canon(s: Scan): string {
  const ind = [...s.ind.values()].sort((a, b) => a.id.localeCompare(b.id)).map((a) => ({
    id: a.id, label: a.label, domain: a.domain, perLevel: a.perLevel, races: [...a.races].sort(), years: [...a.years].sort(),
    cells: [...a.cells].sort((x, y) => x[0] - y[0]),
  }));
  return JSON.stringify({ ind, geos: [...s.geos].sort((a, b) => (a.level + a.id).localeCompare(b.level + b.id)), raceLabels: [...s.raceLabels].sort(), rowsByLevel: s.rowsByLevel, geosScanned: s.geosScanned });
}

describe('incremental scan cache', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-cache-test-'));
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('cold, warm and uncached scans are identical; the warm scan parses nothing', () => {
    const uncached = scanShards(data, OPTS, undefined, { dir: path.join(dir, 'unused'), verify: true });
    const cold = scanShards(data, OPTS, undefined, { dir });
    const warm = scanShards(data, OPTS, undefined, { dir });
    expect(cold.stats.misses).toBeGreaterThan(0);
    expect(warm.stats.misses).toBe(0);
    expect(warm.stats.hits).toBe(cold.stats.misses);
    expect(canon(cold)).toBe(canon(uncached));
    expect(canon(warm)).toBe(canon(uncached));
  }, 120_000);

  test('a stale key (changed shard) is re-parsed, not served', () => {
    const f = path.join(dir, 'state', '31.json');
    const j = JSON.parse(fs.readFileSync(f, 'utf8')); j.key = 'tampered'; fs.writeFileSync(f, JSON.stringify(j));
    const again = scanShards(data, { levels: ['state'] }, undefined, { dir });
    expect(again.stats.misses).toBe(1);
    expect(JSON.parse(fs.readFileSync(f, 'utf8')).key).not.toBe('tampered');
  });

  test('onHeavy fires once, only after enough misses', () => {
    const d2 = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-cache-heavy-'));
    let calls = 0;
    scanShards(data, OPTS, undefined, { dir: d2, onHeavy: () => { calls++; }, heavyAfter: 2 });
    scanShards(data, OPTS, undefined, { dir: d2, onHeavy: () => { calls++; }, heavyAfter: 2 });
    fs.rmSync(d2, { recursive: true, force: true });
    expect(calls).toBe(1);
  }, 120_000);
});
