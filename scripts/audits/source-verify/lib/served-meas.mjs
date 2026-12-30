// source-verify / lib / served-meas.mjs   (Wave 1C)
// Extract of the served rows of a set of series INCLUDING the measure dimension (sector, sex, age group, education, ...), which the shared extract in
// census-verify/lib/served.mjs drops. Reads the shard tree through the same reader (core + parts), cached per (series set, levels, shard signatures)
// so a rerun costs one signature pass. Read-only; writes only under the scratch folder.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { readShard, shardIds, shardSig } from '../../census-verify/lib/served.mjs';
import { SCRATCH_DIR, atomicWrite } from './paths.mjs';

const DIR = path.join(SCRATCH_DIR, 'extract-meas');

/** the signature of the shards of `levels` plus the id set */
function signature(idSet, levels) {
  const h = crypto.createHash('sha1');
  h.update([...idSet].sort().join(',') + '|' + levels.join(',') + '\n');
  for (const level of levels) for (const id of shardIds(level).sort()) h.update(`${level}/${id}:${shardSig(level, id)}\n`);
  return h.digest('hex');
}

/**
 * -> Map(level -> Map(year -> Map(id -> rows[])))  with rows { gid, race, meas, value, s, why, moe }. `tag` names the cache file.
 * s: 0 not suppressed, 1 suppressed (no reason), 2 suppressed with a reason (why).
 */
export async function loadServedMeas({ idSet, levels, tag, log = () => {} }) {
  fs.mkdirSync(DIR, { recursive: true });
  const sig = signature(idSet, levels);
  const file = path.join(DIR, `${tag}.jsonl`);
  const sigFile = path.join(DIR, `${tag}.sig`);
  let fresh = false;
  try { fresh = fs.existsSync(file) && fs.readFileSync(sigFile, 'utf8') === sig; } catch { /* rebuild */ }
  if (!fresh) {
    const t0 = Date.now();
    const out = fs.openSync(file + '.tmp', 'w');
    let n = 0, buf = '';
    for (const level of levels) {
      for (const sid of shardIds(level)) {
        const { rows } = readShard(level, sid);
        for (const r of rows) {
          if (!idSet.has(r.id)) continue;
          buf += JSON.stringify([level, r.year, r.id, r.gid, r.race, r.meas || '', r.value, r.s, r.why, r.moe]) + '\n'; n++;
          if (buf.length > 1 << 20) { fs.writeSync(out, buf); buf = ''; }
        }
      }
      log(`extract-meas ${level} done (${n} rows, ${Math.round((Date.now() - t0) / 1000)}s)`);
    }
    if (buf) fs.writeSync(out, buf);
    fs.closeSync(out);
    fs.renameSync(file + '.tmp', file);
    atomicWrite(sigFile, sig);
  }
  const byLevel = new Map();
  const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    const [level, year, id, gid, race, meas, value, s, why, moe] = JSON.parse(line);
    const L = byLevel.get(level) ?? byLevel.set(level, new Map()).get(level);
    const Y = L.get(year) ?? L.set(year, new Map()).get(year);
    const a = Y.get(id) ?? Y.set(id, []).get(id);
    a.push({ gid, race, meas, value, s, why, moe });
  }
  return byLevel;
}
