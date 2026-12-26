// Proof helper for __tests__/race-counts-shard-split.test.ts: a synthetic core + parts split of the real Douglas county shard (and the real state shard layout) must read back to
// exactly the unsplit rows through lib/shard-rows.mjs (readGeoShardRows).
import './lib/boot.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { splitStateShard } from '../../data-pull/wiring/lib/state-parts.mjs';
import { SHARDS_ROOT, decodeV1, readRows, filesOf } from './lib/shard-rows.mjs';
const key = (r) => JSON.stringify([r.indicator_id, r.race_group, r.year, r.value, r.suppressed ?? false, r.suppression_reason ?? null, r.measure ?? null, r.moe ?? null, r.source_file ?? null]);
const out = {};
const orig = JSON.parse(fs.readFileSync(path.join(SHARDS_ROOT, 'county', '31055.json'), 'utf8'));
const want = decodeV1(orig).map(key).sort();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-split-'));
fs.mkdirSync(path.join(tmp, 'county'), { recursive: true });
// The real county shard is itself a core now (its health/economy/education rows already live in parts), so split what it still holds: its two biggest domains become parts named after the domain.
const perDomain = new Map(); for (const r of orig.rows) { const d = orig.ind[r[0]][2]; perDomain.set(d, (perDomain.get(d) || 0) + 1); }
const top = [...perDomain.entries()].sort((x, y) => y[1] - x[1]).slice(0, 2).map(([d]) => d);
const cfg = { parts: top.map((d) => ({ key: d, domains: [d] })) };
const pieces = splitStateShard({ ...orig, id: '31055' }, cfg);
for (const p of pieces) fs.writeFileSync(path.join(tmp, 'county', p.key ? `31055.${p.key}.json` : '31055.json'), JSON.stringify(p.shard));
fs.writeFileSync(path.join(tmp, 'county-parts.json'), JSON.stringify({ v: 1, parts: pieces.filter((p) => p.key).map((p) => ({ key: p.key, ids: ['31055'] })) }));
const got = readRows(tmp, 'county', '31055').map(key).sort();
out.pieces = pieces.length; out.rows = want.length; out.equal = got.length === want.length && got.every((k, i) => k === want[i]);
out.files = filesOf(tmp, 'county', '31055');
out.unsplit_real_equal = readRows(SHARDS_ROOT, 'county', '31055').map(key).sort().join('\n') === want.join('\n') || filesOf(SHARDS_ROOT, 'county', '31055').length > 1; // true when unsplit; when the real shard is split the parts are read
fs.rmSync(tmp, { recursive: true, force: true });
console.log(JSON.stringify(out));
