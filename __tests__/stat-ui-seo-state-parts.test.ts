/** stat-ui: the SEO state table reads the Nebraska core shard AND its overflow parts (geo_shards/state-parts.json), so splitting the state shard loses no figure. */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { encodeShard } from '@/lib/geo-shard';
import { decodeShard } from '@/lib/seo-geo';

const key = { level: 'state', id: '31', gid: '31' };
const r = (indicator_id: string, race_group: string, value: number) => ({ indicator_id, domain: 'economics', geography_id: '31', geography_level: 'state', race_group, value, year: 2024 });

function build(withManifest: boolean, partFile = 'state/31.health.json', writePart = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seo-state-'));
  fs.mkdirSync(path.join(dir, 'state'));
  const core = encodeShard(key, [r('acs5_b01001_population', 'all', 1000), r('acs5_b01001_population', 'black', 90)]);
  const part = encodeShard({ ...key, id: '31.health' }, [r('acs_poverty_rate_v2', 'all', 10.5), r('acs_poverty_rate_v2', 'black', 25.5)]);
  fs.writeFileSync(path.join(dir, 'state', '31.json'), JSON.stringify(core));
  if (writePart) fs.writeFileSync(path.join(dir, partFile), JSON.stringify(part));
  if (withManifest) fs.writeFileSync(path.join(dir, 'state-parts.json'), JSON.stringify({ v: 1, core: '31', parts: [{ key: '31.health', file: partFile, domains: ['health'] }] }));
  return path.join(dir, 'state', '31.json');
}

describe('decodeShard state with parts', () => {
  it('without a manifest the core is everything', () => {
    const t = decodeShard('state', '31', build(false));
    expect(t.table.acs_total_population?.all).toBe(1000);
    expect(t.table.acs_poverty_rate).toBeUndefined();
  });
  it('with a manifest the part rows are in the table (poverty comes from the part)', () => {
    const t = decodeShard('state', '31', build(true));
    expect(t.table.acs_total_population?.black).toBe(90);
    expect(t.table.acs_poverty_rate).toMatchObject({ all: 10.5, black: 25.5 });
  });
  it('a part named in the manifest but missing on disk throws instead of returning a shorter table', () => {
    expect(() => decodeShard('state', '31', build(true, 'state/31.health.json', false))).toThrow();
  });
});
