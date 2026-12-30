// source-verify / lib / served-ex.mjs   (Wave 2A)
// Extract of the served rows of a set of series with EVERYTHING a non-Census backend needs: the measure dimension, the source file of the row and the
// row's extra fields (period, moe, quality_flag, numerator, denominator, ...). Same reader as served-meas.mjs (core + parts), cached per
// (series set, levels, shard signatures); read-only, writes only under the scratch folder.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import { shardIds, shardSig, SHARD_DIR } from '../../census-verify/lib/served.mjs';
import { ROOT, SCRATCH_DIR, atomicWrite } from './paths.mjs';

const DIR = path.join(SCRATCH_DIR, 'extract-ex');
let _reader = null;
async function reader() { return (_reader ??= await import(pathToFileURL(path.join(ROOT, 'scripts', 'data-pull', 'wiring', 'lib', 'state-parts.mjs')).href)); }

function signature(idSet, levels) {
  const h = crypto.createHash('sha1');
  h.update([...idSet].sort().join(',') + '|' + levels.join(',') + '|ex1\n');
  for (const level of levels) for (const id of shardIds(level).sort()) h.update(`${level}/${id}:${shardSig(level, id)}\n`);
  return h.digest('hex');
}

/** decoded rows of one shard (the raw reader hands a callback the parsed core / part file) */
function decode(sh) {
  return sh.rows.map((r) => {
    const ind = sh.ind[r[0]]; const raw = r[4]; const ex = r[6] || null;
    return { id: ind[0], race: sh.race[r[1]][0], year: r[2], value: r[3], s: raw === 0 ? 0 : raw >= 2 ? 2 : 1, why: raw >= 2 ? sh.why[raw - 2] : null, meas: sh.meas ? (sh.meas[r[5]] ?? '') : '', ex, src: path.basename(sh.src[ind[4]] || ''), gid: sh.gid };
  });
}

/**
 * -> Map(level -> Map(year -> Map(id -> rows[])))  with rows { gid, race, meas, value, s, why, moe, src, ex }. `tag` names the cache file.
 * s: 0 not suppressed, 1 suppressed (no reason), 2 suppressed with a reason (why). Rows with an `ex` object keep it whole (jsonl field 11).
 */
export async function loadServedEx({ idSet, extractSet = idSet, levels, tag, log = () => {} }) {
  // extractSet: the (stable) superset the cache file is built for, so narrower runs (--series=) reuse it; idSet: what this run keeps in memory
  fs.mkdirSync(DIR, { recursive: true });
  const sig = signature(extractSet, levels);
  const file = path.join(DIR, `${tag}.jsonl`); const sigFile = path.join(DIR, `${tag}.sig`);
  let fresh = false;
  try { fresh = fs.existsSync(file) && fs.readFileSync(sigFile, 'utf8') === sig; } catch { /* rebuild */ }
  if (!fresh) {
    const { readGeoShardRows } = await reader();
    const t0 = Date.now(); const out = fs.openSync(file + '.tmp', 'w'); let n = 0, buf = '';
    for (const level of levels) {
      for (const sid of shardIds(level)) {
        const rows = readGeoShardRows(SHARD_DIR, level, sid, decode);
        for (const r of rows) {
          if (!extractSet.has(r.id)) continue;
          buf += JSON.stringify([level, r.year, r.id, r.gid, r.race, r.meas, r.value, r.s, r.why, r.ex && typeof r.ex.moe === 'number' ? r.ex.moe : null, r.src, r.ex]) + '\n'; n++;
          if (buf.length > 1 << 20) { fs.writeSync(out, buf); buf = ''; }
        }
      }
      log(`extract-ex ${level} done (${n} rows, ${Math.round((Date.now() - t0) / 1000)}s)`);
    }
    if (buf) fs.writeSync(out, buf);
    fs.closeSync(out); fs.renameSync(file + '.tmp', file); atomicWrite(sigFile, sig);
  }
  const byLevel = new Map();
  const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    const [level, year, id, gid, race, meas, value, s, why, moe, src, ex] = JSON.parse(line);
    if (!idSet.has(id)) continue;
    const L = byLevel.get(level) ?? byLevel.set(level, new Map()).get(level);
    const Y = L.get(year) ?? L.set(year, new Map()).get(year);
    (Y.get(id) ?? Y.set(id, []).get(id)).push({ gid, race, meas, value, s, why, moe, src, ex });
  }
  return byLevel;
}
