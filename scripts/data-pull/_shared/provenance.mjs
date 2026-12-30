// scripts/data-pull/_shared/provenance.mjs
// PULL-TIME BREADCRUMB: a pull script calls this once per origin request. It appends ONE line to a provenance file that lives outside public/data and
// outside the shards (so no shard schema or size changes): the key-free request, the vintage, the fetch time, a fingerprint of the response and the
// recipe id of the series. A later session (or the source-of-origin verifier) can then repeat the request and compare fingerprints.
//
//   import { defineRecipe } from './recipe-core.mjs';
//   import { createProvenance } from './provenance.mjs';
//   const recipe = defineRecipe({ series_id: 'my_series', source: {...}, request: {...}, ... });          // validated, carries recipe_id
//   const prov = createProvenance({ recipes: [recipe], script: 'scripts/data-pull/x/pull.mjs' });
//   const res = await fetch(urlWithKey);  const text = await res.text();                                   // key only ever in the outgoing request
//   prov.record({ url: urlWithKey, vintage: 2024, status: res.status, body: text, rows: nRows });           // the key is stripped here, before anything is written
//
// Location: <dir>/<source system>/<vintage>.jsonl, dir = env NEA_PROVENANCE_DIR or scripts/data-pull/provenance. A line is skipped when the same
// request already has the same response fingerprint on file (re-pulling unchanged data does not grow the file). Raw responses are NOT stored here;
// set NEA_RAW_ARCHIVE_DIR to also keep each response gzipped under <dir>/<source>/<vintage>/<request_key>.json.gz (durable location proposal: CONTRACT.md).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { CONTRACT_VERSION, fingerprint, hasCredential, requestKey, stripCredentials, validateRecipe } from './recipe-core.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_PROVENANCE_DIR = path.resolve(HERE, '..', 'provenance');
export const RECORD_VERSION = 1;

const safe = (s) => String(s).replace(/[^A-Za-z0-9._-]+/g, '_');

/** the record for one request (pure; no I/O) */
export function buildRecord({ recipes, script, runId, url, vintage, status = 200, body, rows = null, seriesIds = null, now = new Date() }) {
  const keyFree = stripCredentials(url);
  if (hasCredential(keyFree)) throw new Error('provenance: the request still carries a credential after stripping; refusing to record it');
  const rs = recipes || [];
  return {
    record_version: RECORD_VERSION,
    contract_version: CONTRACT_VERSION,
    recipe_ids: rs.map((r) => r.recipe_id),
    series_ids: seriesIds || rs.map((r) => r.series_id),
    source_system: rs[0]?.source?.system || 'unknown',
    request: keyFree,
    request_key: requestKey(url),
    vintage: String(vintage),
    fetched_at: now.toISOString(),
    http_status: status,
    response_sha256: fingerprint(body ?? ''),
    response_bytes: Buffer.byteLength(Buffer.isBuffer(body) ? body : String(body ?? ''), 'utf8'),
    row_count: rows,
    script: script || null,
    run_id: runId || null,
  };
}

export function createProvenance({ recipes = [], recipe = null, script = null, dir = null, runId = null } = {}) {
  const list = recipes.length ? recipes : recipe ? [recipe] : [];
  for (const r of list) { const errs = validateRecipe(r); if (errs.length) throw new Error(`provenance: invalid recipe ${r?.series_id}: ${errs.join('; ')}`); if (!r.recipe_id) throw new Error(`provenance: recipe ${r.series_id} has no recipe_id (use defineRecipe)`); }
  const root = dir || process.env.NEA_PROVENANCE_DIR || DEFAULT_PROVENANCE_DIR;
  const run = runId || new Date().toISOString();
  const seen = new Map();   // file -> Set('request_key|sha')
  const fileOf = (rec) => path.join(root, safe(rec.source_system), safe(rec.vintage) + '.jsonl');
  const loadSeen = (f) => {
    if (seen.has(f)) return seen.get(f);
    const s = new Set();
    if (fs.existsSync(f)) for (const line of fs.readFileSync(f, 'utf8').split('\n')) { if (!line) continue; try { const j = JSON.parse(line); s.add(j.request_key + '|' + j.response_sha256); } catch { /* skip a damaged line */ } }
    seen.set(f, s); return s;
  };
  return {
    dir: root,
    /** write the breadcrumb for one response; returns { written, record, file } (written false = identical response already on file) */
    record({ url, vintage, status = 200, body, rows = null, seriesIds = null }) {
      const rec = buildRecord({ recipes: list, script, runId: run, url, vintage, status, body, rows, seriesIds });
      const f = fileOf(rec);
      const s = loadSeen(f);
      const k = rec.request_key + '|' + rec.response_sha256;
      if (s.has(k)) return { written: false, record: rec, file: f };
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.appendFileSync(f, JSON.stringify(rec) + '\n');
      s.add(k);
      const arch = process.env.NEA_RAW_ARCHIVE_DIR;
      if (arch && body !== undefined && body !== null) {
        const af = path.join(arch, safe(rec.source_system), safe(rec.vintage), rec.request_key + '.json.gz');
        fs.mkdirSync(path.dirname(af), { recursive: true });
        if (!fs.existsSync(af)) fs.writeFileSync(af, zlib.gzipSync(Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8')));
      }
      return { written: true, record: rec, file: f };
    },
  };
}

/** every record of one source system (optionally one vintage) */
export function readProvenance({ dir = null, source, vintage = null }) {
  const root = dir || process.env.NEA_PROVENANCE_DIR || DEFAULT_PROVENANCE_DIR;
  const d = path.join(root, safe(source));
  if (!fs.existsSync(d)) return [];
  const out = [];
  for (const f of fs.readdirSync(d).filter((x) => x.endsWith('.jsonl')).sort()) {
    if (vintage !== null && f !== safe(vintage) + '.jsonl') continue;
    for (const line of fs.readFileSync(path.join(d, f), 'utf8').split('\n')) if (line) { try { out.push(JSON.parse(line)); } catch { /* skip */ } }
  }
  return out;
}
