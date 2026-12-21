#!/usr/bin/env node
/**
 * gen-registry.mjs -- generate lib/data-registry.ts text and the ALL_DATA_FILES block FROM the manifest (R2 / ADR-002).
 * Additive. It NEVER writes lib/data-registry.ts or components/results-client.tsx: outputs go to --out-dir
 * (default <os tmp>/nea-gen-registry) and the CLI refuses any --out-dir that would place its files on those two paths.
 *
 *   node scripts/data-pull/wiring/gen-registry.mjs --seed [--registry <ts>] [--results <tsx>] [--out-dir <dir>] [--with-stats]
 *        parse today's registry + ALL_DATA_FILES into <out-dir>/sources.json (the seed manifest)
 *   node scripts/data-pull/wiring/gen-registry.mjs [--manifest <sources.json>] [--out-dir <dir>] [--eol preserve|lf|crlf]
 *        write <out-dir>/data-registry.ts and <out-dir>/ALL_DATA_FILES.block.tsx
 *   node scripts/data-pull/wiring/gen-registry.mjs --check [--manifest <m>] [--registry <ts>] [--results <tsx>]
 *        generate in memory and compare with the current files; exit 0 identical, 1 different (prints the first difference)
 *
 * Exit codes: 0 ok | 1 --check found a difference | 10 manifest invalid / current files not parseable | 30 usage / crash.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ManifestError, atomicWriteFile, extractLegacyBlock, generateLegacyBlock, generateRegistryText, readManifest, seedManifest,
  serializeManifest, validateManifest,
} from './lib/manifest.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const VALUE = new Set(['manifest', 'out-dir', 'registry', 'results', 'eol', 'data-dir']);

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new Error(`unexpected argument: ${a}`);
    const n = a.slice(2);
    if (VALUE.has(n)) { const v = argv[++i]; if (v === undefined || v.startsWith('--')) throw new Error(`--${n} needs a value`); o[n] = v; } else o[n] = true;
  }
  return o;
}

const rel = (p) => { const r = path.relative(ROOT, p); return r.startsWith('..') ? path.basename(p) : r.replace(/\\/g, '/'); };
const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
const PROTECTED = [path.join(ROOT, 'lib', 'data-registry.ts'), path.join(ROOT, 'components', 'results-client.tsx')];
function assertNotProtected(p) {
  const rp = real(p).toLowerCase();
  for (const x of PROTECTED) if (rp === real(x).toLowerCase()) throw new Error(`refusing to write ${p}: gen-registry.mjs never writes ${path.relative(ROOT, x)} (cutover is a manual step, see README-wave-v2.md)`);
}

function firstDiff(a, b) {
  const A = a.split('\n'); const B = b.split('\n');
  for (let i = 0; i < Math.max(A.length, B.length); i++) if (A[i] !== B[i]) return `line ${i + 1}:\n  current:   ${JSON.stringify(A[i])?.slice(0, 200)}\n  generated: ${JSON.stringify(B[i])?.slice(0, 200)}`;
  return 'no line difference (terminators differ)';
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const regPath = path.resolve(o.registry ?? path.join(ROOT, 'lib', 'data-registry.ts'));
  const resPath = path.resolve(o.results ?? path.join(ROOT, 'components', 'results-client.tsx'));
  const outDir = path.resolve(o['out-dir'] ?? path.join(os.tmpdir(), 'nea-gen-registry'));
  const eol = o.eol ?? 'preserve';
  if (!['preserve', 'lf', 'crlf'].includes(eol)) throw new Error('--eol must be preserve|lf|crlf');

  if (o.seed) {
    const manifest = seedManifest({ registryText: fs.readFileSync(regPath, 'utf8'), resultsText: fs.readFileSync(resPath, 'utf8'), registryPath: rel(regPath), resultsPath: rel(resPath) });
    if (o['with-stats']) {
      // read-only: size from stat; sha256 only where the live shard index recorded one (hash at the last shard build)
      const dataDir = path.resolve(o['data-dir'] ?? path.join(ROOT, 'public', 'data'));
      let hashes = {}; let from = null;
      try { const idx = JSON.parse(fs.readFileSync(path.join(dataDir, 'geo_shards', 'index.json'), 'utf8')); hashes = idx.sourceHashes ?? {}; from = `geo_shards/index.json generatedAt ${idx.generatedAt}`; } catch { /* no index */ }
      for (const s of manifest.sources) {
        try { s.bytes = fs.statSync(path.join(dataDir, s.file)).size; } catch { /* missing source stays null */ }
        if (hashes[s.file]) s.sha256 = hashes[s.file];
      }
      manifest.seededFrom.hashesFrom = from;
    }
    const errs = validateManifest(manifest);
    if (errs.length) throw new ManifestError(`seeded manifest is invalid:\n  ${errs.slice(0, 10).join('\n  ')}`);
    const target = path.join(outDir, 'sources.json');
    assertNotProtected(target);
    atomicWriteFile(target, serializeManifest(manifest));
    console.log(`seeded ${manifest.sources.length} sources (${manifest.sources.filter((s) => s.wiring === 'registry').length} registry, ${manifest.sources.filter((s) => s.wiring === 'legacy').length} legacy) -> ${target}`);
    return 0;
  }

  const manifest = readManifest(path.resolve(o.manifest ?? path.join(outDir, 'sources.json')));
  const regText = generateRegistryText(manifest, { eol });
  const block = generateLegacyBlock(manifest);

  if (o.check) {
    const curReg = fs.readFileSync(regPath, 'utf8');
    const curBlock = extractLegacyBlock(fs.readFileSync(resPath, 'utf8')).lines.join('\n');
    let diff = 0;
    if (regText !== curReg) { diff++; console.error(`registry differs (${regText.length} generated vs ${curReg.length} current bytes), first ${firstDiff(curReg, regText)}`); }
    if (block !== curBlock) { diff++; console.error(`ALL_DATA_FILES block differs, first ${firstDiff(curBlock, block)}`); }
    console.log(diff ? `CHECK FAILED (${diff} artifact(s) differ)` : `CHECK OK: registry (${regText.length} bytes) and ALL_DATA_FILES block (${block.length} bytes) are byte-identical to the current files`);
    return diff ? 1 : 0;
  }

  const a = path.join(outDir, 'data-registry.ts'); const b = path.join(outDir, 'ALL_DATA_FILES.block.tsx');
  assertNotProtected(a); assertNotProtected(b);
  atomicWriteFile(a, regText); atomicWriteFile(b, block + '\n');
  console.log(`wrote ${a} (${regText.length} bytes) and ${b} (${block.length} bytes); nothing under lib/ or components/ was touched`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((c) => process.exit(c), (e) => { console.error(e instanceof ManifestError ? `ERROR: ${e.message}` : e.stack ?? e); process.exit(e instanceof ManifestError ? 10 : 30); });
}
