/** topic-race-counts: the audit reader must see every row of a core + parts split shard (stat-datawriter splits big county and place shards; state is already split). The helper splits the real core by its own two biggest domains because the real Douglas core no longer holds health/economics rows.. */
import path from 'path';
import { execFileSync } from 'child_process';

const ROOT = path.resolve(__dirname, '..');
test('a core + parts split of the Douglas county shard reads back to exactly the unsplit rows', () => {
  const out = JSON.parse(execFileSync(process.execPath, ['scripts/audits/race-counts/test-split.mjs'], { cwd: ROOT, encoding: 'utf8' }).trim().split('\n').pop()!);
  expect(out.pieces).toBeGreaterThan(1);
  expect(out.rows).toBeGreaterThan(1000);
  expect(out.equal).toBe(true);
  expect(out.files).toContain('county/31055.json'); expect(out.files.length).toBe(out.pieces); expect(out.files.filter((x: string) => /^county\/31055\.[a-z_]+\.json$/.test(x)).length).toBe(out.pieces - 1);
  expect(out.unsplit_real_equal).toBe(true);
});
