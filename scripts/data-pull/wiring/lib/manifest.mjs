/**
 * manifest.mjs -- schema, reader/writer and the "seed from today's truth" parsers for
 * public/data/manifest/sources.json (R2 / ADR-002). Additive: nothing here is imported by run-wave.mjs.
 *
 * One entry per source file (`sources[]`) carries exactly the facts today's two hand-wired places carry:
 *   lib/data-registry.ts            url, domain, shard, geoLevels, provenance{source,vintage,manifest}   -> wiring 'registry'
 *   components/results-client.tsx   url, domain, geoType, shard + code predicates (domainFn / excludeRow)   -> wiring 'legacy'
 * plus nullable bookkeeping the ADR asks for: addedInWave (derived from the `// ... wave "<name>"` comment that
 * precedes a registry group), sha256 / bytes / rows (null until a wave fills them).
 *
 * Byte-identical regeneration needs the file LAYOUT as well (comments, blank lines, per-line CRLF/LF, the verbatim
 * header and footer, and the verbatim text of legacy entries, because `domainFn`/`excludeRow` are code and cannot be
 * JSON). That lives in `layout`, separate from the facts, so a wave can append a source without touching it.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const SCHEMA = 1;
export const GEO_LEVELS = ['us', 'state', 'cbsa', 'county', 'place', 'zcta', 'tract'];
export const REGISTRY_START = /^export const ADDITIONAL_DATA_FILES: DataFileEntry\[\] = \[\s*$/;
export const LEGACY_START = /^const ALL_DATA_FILES: FileEntry\[\] = \[\s*$/;
const BLOCK_END = /^\];\s*$/;

export class ManifestError extends Error { constructor(m) { super(m); this.name = 'ManifestError'; } }

export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

// ------------------------------------------------------------------------------------------ line / EOL handling
/** Split text into lines without terminators, remembering each line's terminator (files in this repo mix CRLF and LF). */
export function splitLines(text) {
  const raw = text.split('\n');
  const finalNewline = raw.length > 0 && raw[raw.length - 1] === '';
  if (finalNewline) raw.pop();
  const lines = []; const eol = []; // eol: run-length [[count, 'lf'|'crlf'], ...] over the lines
  raw.forEach((l, i) => {
    const crlf = l.endsWith('\r') && (i < raw.length - 1 || finalNewline);
    lines.push(crlf ? l.slice(0, -1) : l);
    const kind = crlf ? 'crlf' : 'lf';
    if (eol.length && eol[eol.length - 1][1] === kind) eol[eol.length - 1][0]++; else eol.push([1, kind]);
  });
  return { lines, eol, finalNewline };
}

export const expandEol = (eol = []) => { const k = []; for (const [n, kind] of eol) for (let i = 0; i < n; i++) k.push(kind); return k; };

/** Inverse of splitLines. `kinds[i]` is the terminator of line i ('lf'|'crlf'); lines without one get `defaultEol`. */
export function joinLines(lines, kinds = [], finalNewline = true, defaultEol = 'lf') {
  let out = '';
  lines.forEach((l, i) => {
    const k = kinds[i] ?? defaultEol;
    const last = i === lines.length - 1;
    out += l + (last && !finalNewline ? '' : k === 'crlf' ? '\r\n' : '\n');
  });
  return out;
}

// ------------------------------------------------------------------------------------------ registry entry literal
// Restricted literal grammar: { key: 'str' | true | false | ['str', ...] | { key: 'str', ... }, ... }
function parseLiteral(src) {
  let i = 0;
  const ws = () => { while (src[i] === ' ' || src[i] === '\t') i++; };
  const fail = (m) => { throw new ManifestError(`${m} at column ${i + 1}`); };
  const str = () => {
    if (src[i] !== "'") fail("expected '");
    i++; let s = '';
    while (i < src.length && src[i] !== "'") {
      if (src[i] === '\\') { i++; s += src[i]; } else s += src[i];
      i++;
    }
    if (src[i] !== "'") fail('unterminated string');
    i++; return s;
  };
  const value = () => {
    ws();
    if (src[i] === "'") return str();
    if (src.startsWith('true', i)) { i += 4; return true; }
    if (src.startsWith('false', i)) { i += 5; return false; }
    if (src[i] === '[') {
      i++; const a = []; ws();
      while (src[i] !== ']') { a.push(str()); ws(); if (src[i] === ',') { i++; ws(); } else if (src[i] !== ']') fail('expected , or ]'); }
      i++; return a;
    }
    if (src[i] === '{') return obj();
    return fail('unsupported value');
  };
  const obj = () => {
    if (src[i] !== '{') fail('expected {');
    i++; ws(); const o = {};
    while (src[i] !== '}') {
      const m = /^[A-Za-z_]\w*/.exec(src.slice(i));
      if (!m) fail('expected key');
      i += m[0].length; ws();
      if (src[i] !== ':') fail('expected :');
      i++; o[m[0]] = value(); ws();
      if (src[i] === ',') { i++; ws(); } else if (src[i] !== '}') fail('expected , or }');
    }
    i++; return o;
  };
  const o = obj(); ws();
  return { value: o, rest: src.slice(i) };
}

const q = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/** Canonical registry line for a manifest source (the format gen-registry-entries.mjs and run-wave.mjs write). */
export function emitRegistryEntry(s) {
  const parts = [`url: ${q('/data/' + s.file)}`, `domain: ${q(s.domain)}`];
  if (s.geoType != null) parts.push(`geoType: ${q(s.geoType)}`);
  if (s.shard === true) parts.push('shard: true');
  if (s.geoLevels) parts.push(`geoLevels: [${s.geoLevels.map(q).join(', ')}]`);
  if (s.provenance) parts.push(`provenance: { source: ${q(s.provenance.source)}, vintage: ${q(s.provenance.vintage)}, manifest: ${q(s.provenance.manifest)} }`);
  return `  { ${parts.join(', ')} },`;
}

/** Parse ONE registry entry line into a manifest source; throws unless emitRegistryEntry reproduces the line exactly. */
export function parseRegistryEntryLine(line, lineNo = 0) {
  const t = line.replace(/^\s+/, '');
  if (!t.startsWith('{')) throw new ManifestError(`line ${lineNo}: not an entry literal`);
  let lit;
  try { lit = parseLiteral(t); } catch (e) { throw new ManifestError(`line ${lineNo}: ${e.message}: ${line.slice(0, 160)}`); }
  const o = lit.value;
  const known = new Set(['url', 'domain', 'geoType', 'shard', 'geoLevels', 'provenance']);
  for (const k of Object.keys(o)) if (!known.has(k)) throw new ManifestError(`line ${lineNo}: unsupported key '${k}' (the manifest cannot carry it; extend the schema first)`);
  const um = /^\/data\/(.+)$/.exec(o.url ?? '');
  if (!um) throw new ManifestError(`line ${lineNo}: url must be '/data/<file>'`);
  const src = { file: um[1], wiring: 'registry', domain: o.domain, shard: o.shard === true };
  if (o.geoType != null) src.geoType = o.geoType;
  if (o.geoLevels) src.geoLevels = o.geoLevels;
  if (o.provenance) src.provenance = o.provenance;
  if (emitRegistryEntry(src) !== line.replace(/\s+$/, '')) throw new ManifestError(`line ${lineNo}: entry is not in canonical form (key order / spacing / trailing comma): ${line.slice(0, 160)}`);
  return src;
}

// ------------------------------------------------------------------------------------------ registry parser
/** Parse lib/data-registry.ts text into { sources, layout }. Throws ManifestError on anything it cannot reproduce. */
export function parseRegistryText(text) {
  const { lines, eol, finalNewline } = splitLines(text);
  const start = lines.findIndex((l) => REGISTRY_START.test(l));
  if (start < 0) throw new ManifestError('ADDITIONAL_DATA_FILES array start not found in registry text');
  let end = -1;
  for (let i = start + 1; i < lines.length; i++) if (BLOCK_END.test(lines[i])) { end = i; break; }
  if (end < 0) throw new ManifestError('ADDITIONAL_DATA_FILES array end (`];`) not found');
  const items = []; const sources = []; const seen = new Set();
  let wave = null;
  for (let i = start + 1; i < end; i++) {
    const l = lines[i];
    if (/^\s*\{ url:/.test(l)) {
      const s = parseRegistryEntryLine(l, i + 1);
      if (seen.has(s.file)) throw new ManifestError(`line ${i + 1}: duplicate registry entry for ${s.file}`);
      seen.add(s.file); s.addedInWave = wave; s.sha256 = null; s.bytes = null; s.rows = null;
      sources.push(s); items.push({ f: s.file });
    } else if (/^\s*\{/.test(l)) {
      throw new ManifestError(`line ${i + 1}: entry literal does not start with \`{ url:\`: ${l.slice(0, 120)}`);
    } else {
      const wm = /^\s*\/\/.*\bwave "([^"]+)"/.exec(l);
      if (wm) wave = wm[1]; else if (/^\s*\/\//.test(l)) wave = null;
      items.push({ c: l });
    }
  }
  return { sources, layout: { header: lines.slice(0, start + 1), items, footer: lines.slice(end), eol, finalNewline } };
}

/**
 * Text for the registry from facts + layout. Sources not mentioned in layout.items are appended (sorted) under a wave
 * comment. Line terminators: `preserve` keeps each ORIGINAL line's CRLF/LF (header, original items and footer keep their
 * own; lines a wave appended are LF), `lf` / `crlf` force one style.
 */
export function generateRegistryText(manifest, { eol = 'preserve' } = {}) {
  const lay = manifest.layout?.registry;
  if (!lay) throw new ManifestError('manifest.layout.registry missing');
  const kinds0 = expandEol(lay.eol); const T = kinds0.length; const h = lay.header.length; const f = lay.footer.length;
  const nItems0 = Math.max(0, T - h - f);
  const by = new Map(manifest.sources.filter((s) => s.wiring === 'registry').map((s) => [s.file, s]));
  const used = new Set(); const out = []; const ks = [];
  const push = (l, k) => { out.push(l); ks.push(eol === 'preserve' ? (k ?? 'lf') : eol); };
  lay.header.forEach((l, i) => push(l, kinds0[i]));
  lay.items.forEach((it, i) => {
    const k = i < nItems0 ? kinds0[h + i] : 'lf';
    if ('c' in it) push(it.c, k);
    else if (by.has(it.f)) { push(emitRegistryEntry(by.get(it.f)), k); used.add(it.f); }
    // an item whose source was removed from the manifest simply disappears
  });
  const extra = [...by.values()].filter((s) => !used.has(s.file)).sort((a, b) => (a.addedInWave ?? '').localeCompare(b.addedInWave ?? '') || a.file.localeCompare(b.file));
  let lastWave;
  for (const s of extra) {
    if (s.addedInWave !== lastWave) { push(`  // wave "${s.addedInWave ?? 'unnamed'}"`); lastWave = s.addedInWave; }
    push(emitRegistryEntry(s));
  }
  lay.footer.forEach((l, i) => push(l, kinds0[T - f + i]));
  return joinLines(out, ks, lay.finalNewline !== false);
}

// ------------------------------------------------------------------------------------------ legacy ALL_DATA_FILES parser
/** Scan lines [from..] tracking JS brace depth with string / comment / template awareness; returns depth after each line. */
function makeDepthScanner() {
  let depth = 0; let inBlock = false; let tpl = 0; let quote = null;
  return (line) => {
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]; const nx = line[i + 1];
      if (inBlock) { if (ch === '*' && nx === '/') { inBlock = false; i++; } continue; }
      if (quote) { if (ch === '\\') i++; else if (ch === quote) quote = null; continue; }
      if (tpl) { if (ch === '\\') i++; else if (ch === '`') tpl--; else if (ch === '$' && nx === '{') { tpl--; depth++; i++; } continue; }
      if (ch === '/' && nx === '/') break;
      if (ch === '/' && nx === '*') { inBlock = true; i++; continue; }
      if (ch === "'" || ch === '"') { quote = ch; continue; }
      if (ch === '`') { tpl++; continue; }
      if (ch === '{' || ch === '(' || ch === '[') depth++;
      else if (ch === '}' || ch === ')' || ch === ']') depth--;
    }
    quote = null; // single-line string literals cannot span lines
    return depth;
  };
}

/** The ALL_DATA_FILES block of results-client.tsx: { startLine, endLine (0-based, inclusive), lines }. */
export function extractLegacyBlock(text) {
  const { lines } = splitLines(text);
  const s = lines.findIndex((l) => LEGACY_START.test(l));
  if (s < 0) throw new ManifestError('const ALL_DATA_FILES: FileEntry[] = [ not found');
  let e = -1;
  for (let i = s + 1; i < lines.length; i++) if (BLOCK_END.test(lines[i])) { e = i; break; }
  if (e < 0) throw new ManifestError('ALL_DATA_FILES block end (`];`) not found');
  return { startLine: s, endLine: e, lines: lines.slice(s, e + 1) };
}

export function parseLegacyBlock(text) {
  const { lines, startLine, endLine } = extractLegacyBlock(text);
  const body = lines.slice(1, -1);
  const items = []; const sources = []; const seen = new Set();
  const scan = makeDepthScanner();
  for (let i = 0; i < body.length;) {
    const l = body[i];
    if (!/^\s*\{/.test(l)) { items.push({ c: l }); scan(l); i++; continue; }
    const chunk = []; let d;
    do { chunk.push(body[i]); d = scan(body[i]); i++; } while (d > 0 && i < body.length);
    if (d !== 0) throw new ManifestError(`ALL_DATA_FILES entry starting \`${chunk[0].slice(0, 80)}\` never closes (brace scan)`);
    // facts come from the entry's non-comment text (url/domain may sit on the line after a bare `{`)
    const code = chunk.filter((x) => !/^\s*\/\//.test(x)).join('\n');
    const um = /(?:^|[\s{,])url:\s*'\/data\/([^']+)'/.exec(code);
    const dm = /(?:^|[\s{,])domain:\s*'([^']*)'/.exec(code);
    if (!um || !dm) throw new ManifestError(`ALL_DATA_FILES entry without url/domain: ${chunk[0].slice(0, 120)}`);
    const joined = code;
    const gm = /(?:^|[\s{,])geoType:\s*'([^']*)'/.exec(code);
    const em = /excludeIndicatorIds:\s*new Set\(\[([^\]]*)\]\)/.exec(joined);
    const s = {
      file: um[1], wiring: 'legacy', domain: dm[1], shard: /\bshard:\s*true\b/.test(code),
      ...(gm ? { geoType: gm[1] } : {}),
      legacy: {
        domainFn: /\bdomainFn\s*:/.test(joined), excludeRow: /\bexcludeRow\s*:/.test(joined),
        excludeIndicatorIds: em ? [...em[1].matchAll(/'([^']*)'/g)].map((m) => m[1]) : [],
        lines: chunk.length,
      },
      addedInWave: null, sha256: null, bytes: null, rows: null,
    };
    if (seen.has(s.file)) throw new ManifestError(`duplicate ALL_DATA_FILES entry for ${s.file}`);
    seen.add(s.file); sources.push(s); items.push({ f: s.file, lines: chunk });
  }
  const urlLines = lines.filter((l) => /url:\s*'\/data\//.test(l)).length;
  if (urlLines !== sources.length) throw new ManifestError(`ALL_DATA_FILES: ${urlLines} url lines but ${sources.length} parsed entries (parser disagrees with the file)`);
  return { sources, layout: { head: lines[0], items, footer: lines[lines.length - 1] }, startLine, endLine };
}

/** Text of the ALL_DATA_FILES block (no trailing newline), byte-for-byte from the layout. */
export function generateLegacyBlock(manifest) {
  const lay = manifest.layout?.legacy;
  if (!lay) throw new ManifestError('manifest.layout.legacy missing');
  const have = new Set(manifest.sources.filter((s) => s.wiring === 'legacy').map((s) => s.file));
  const out = [lay.head];
  for (const it of lay.items) {
    if ('c' in it) out.push(it.c);
    else if (have.has(it.f)) out.push(...it.lines);
  }
  out.push(lay.footer);
  return out.join('\n');
}

/** Replace the block inside a results-client.tsx text (used by the round-trip proof and by the cutover instructions). */
export function spliceLegacyBlock(text, blockText) {
  const { lines, eol, finalNewline } = splitLines(text);
  const s = lines.findIndex((l) => LEGACY_START.test(l));
  let e = -1; for (let i = s + 1; i < lines.length; i++) if (BLOCK_END.test(lines[i])) { e = i; break; }
  if (s < 0 || e < 0) throw new ManifestError('ALL_DATA_FILES block not found');
  const out = [...lines.slice(0, s), ...blockText.split('\n'), ...lines.slice(e + 1)];
  return joinLines(out, expandEol(eol), finalNewline);
}

// ------------------------------------------------------------------------------------------ manifest object
/** Build a manifest from the CURRENT text of both files (the seed). */
export function seedManifest({ registryText, resultsText, registryPath = 'lib/data-registry.ts', resultsPath = 'components/results-client.tsx' }) {
  const reg = parseRegistryText(registryText);
  const leg = parseLegacyBlock(resultsText);
  const dup = reg.sources.find((s) => leg.sources.some((l) => l.file === s.file));
  if (dup) throw new ManifestError(`${dup.file} is wired in both the registry and ALL_DATA_FILES`);
  return {
    schema: SCHEMA,
    seededFrom: { registry: registryPath, registrySha256: sha256(registryText), results: resultsPath, legacyBlockSha256: sha256(leg.sources.length ? extractLegacyBlock(resultsText).lines.join('\n') : '') },
    lastWave: null,
    layout: { registry: reg.layout, legacy: leg.layout },
    sources: [...reg.sources, ...leg.sources],
  };
}

const ORDER = ['file', 'wiring', 'domain', 'geoType', 'shard', 'geoLevels', 'provenance', 'legacy', 'addedInWave', 'sha256', 'bytes', 'rows'];
const orderEntry = (s) => { const o = {}; for (const k of ORDER) if (s[k] !== undefined) o[k] = s[k]; for (const k of Object.keys(s)) if (!(k in o)) o[k] = s[k]; return o; };

/** Stable text: header keys, layout (one line per layout item) and one source per line, so diffs are reviewable. */
export function serializeManifest(m) {
  const lay = m.layout;
  const L = [];
  L.push('{');
  L.push(`  "schema": ${m.schema},`);
  L.push(`  "seededFrom": ${JSON.stringify(m.seededFrom ?? null)},`);
  L.push(`  "lastWave": ${JSON.stringify(m.lastWave ?? null)},`);
  L.push('  "layout": {');
  L.push('    "registry": {');
  L.push(`      "header": ${JSON.stringify(lay.registry.header)},`);
  L.push(`      "footer": ${JSON.stringify(lay.registry.footer)},`);
  L.push(`      "eol": ${JSON.stringify(lay.registry.eol)},`);
  L.push(`      "finalNewline": ${JSON.stringify(lay.registry.finalNewline)},`);
  L.push('      "items": [');
  lay.registry.items.forEach((it, i) => L.push(`        ${JSON.stringify(it)}${i < lay.registry.items.length - 1 ? ',' : ''}`));
  L.push('      ]');
  L.push('    },');
  L.push('    "legacy": {');
  L.push(`      "head": ${JSON.stringify(lay.legacy.head)},`);
  L.push(`      "footer": ${JSON.stringify(lay.legacy.footer)},`);
  L.push('      "items": [');
  lay.legacy.items.forEach((it, i) => L.push(`        ${JSON.stringify(it)}${i < lay.legacy.items.length - 1 ? ',' : ''}`));
  L.push('      ]');
  L.push('    }');
  L.push('  },');
  L.push('  "sources": [');
  m.sources.forEach((s, i) => L.push(`    ${JSON.stringify(orderEntry(s))}${i < m.sources.length - 1 ? ',' : ''}`));
  L.push('  ]');
  L.push('}');
  return L.join('\n') + '\n';
}

export const manifestHash = (m) => sha256(serializeManifest(m));

/** Schema check; returns a list of problems (empty = valid). */
export function validateManifest(m) {
  const errs = [];
  if (!m || typeof m !== 'object') return ['manifest is not an object'];
  if (m.schema !== SCHEMA) errs.push(`schema must be ${SCHEMA}, got ${m.schema}`);
  if (!Array.isArray(m.sources)) return [...errs, 'sources must be an array'];
  if (!m.layout?.registry || !m.layout?.legacy) errs.push('layout.registry and layout.legacy are required');
  const seen = new Set();
  m.sources.forEach((s, i) => {
    const w = `sources[${i}] ${s?.file}`;
    if (!s || typeof s.file !== 'string' || !/^[\w.\-]+(\/[\w.\-]+)*\.json$/.test(s.file) || s.file.split('/').includes('..')) errs.push(`${w}: file must be a *.json path relative to public/data (no ..)`);
    else if (seen.has(s.file)) errs.push(`${w}: duplicate file`); else seen.add(s.file);
    if (s.wiring !== 'registry' && s.wiring !== 'legacy') errs.push(`${w}: wiring must be registry|legacy`);
    if (typeof s.domain !== 'string' || !s.domain) errs.push(`${w}: domain required`);
    if (typeof s.shard !== 'boolean') errs.push(`${w}: shard must be boolean`);
    if (s.geoLevels && (!Array.isArray(s.geoLevels) || s.geoLevels.some((g) => !GEO_LEVELS.includes(g)))) errs.push(`${w}: geoLevels must be a subset of ${GEO_LEVELS.join(',')}`);
    if (s.wiring === 'registry') {
      // vintage may legitimately be '' (today's `_p1/_p2` part files carry no vintage); source and manifest may not
      const pv = s.provenance;
      if (pv && (typeof pv.source !== 'string' || !pv.source || typeof pv.vintage !== 'string' || typeof pv.manifest !== 'string' || !pv.manifest)) errs.push(`${w}: provenance needs string source, vintage and manifest (vintage may be empty)`);
    }
    if (s.wiring === 'legacy' && s.shard) errs.push(`${w}: legacy entries are never sharded here`);
    for (const k of ['sha256', 'bytes', 'rows']) if (s[k] != null && (k === 'sha256' ? !/^[0-9a-f]{64}$/.test(s[k]) : !Number.isFinite(s[k]) || s[k] < 0)) errs.push(`${w}: ${k} invalid`);
  });
  if (m.layout?.registry && !Array.isArray(m.layout.registry.items)) errs.push('layout.registry.items must be an array');
  else if (m.layout?.registry) {
    const files = new Set(m.sources.filter((s) => s.wiring === 'registry').map((s) => s.file));
    for (const it of m.layout.registry.items) if ('f' in it && !files.has(it.f)) errs.push(`layout.registry references unknown source ${it.f}`);
  }
  return errs;
}

// ------------------------------------------------------------------------------------------ files
export function atomicWriteFile(p, body) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, body);
  for (let i = 0; ; i++) {
    try { fs.renameSync(tmp, p); return; } catch (e) {
      if (i >= 20 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) { try { fs.unlinkSync(tmp); } catch { /* ignore */ } throw e; }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
    }
  }
}

export function writeManifest(p, m) {
  const errs = validateManifest(m);
  if (errs.length) throw new ManifestError(`refusing to write an invalid manifest:\n  ${errs.slice(0, 10).join('\n  ')}`);
  atomicWriteFile(p, serializeManifest(m));
}

export function readManifest(p) {
  let m;
  try { m = JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { throw new ManifestError(`cannot read manifest ${p}: ${e.message}`); }
  const errs = validateManifest(m);
  if (errs.length) throw new ManifestError(`invalid manifest ${p}:\n  ${errs.slice(0, 10).join('\n  ')}`);
  return m;
}

/** Add (or replace) registry sources and put them in layout under a wave comment. Pure: returns a new manifest. */
export function addRegistrySources(m, newSources, { wave, date = new Date().toISOString().slice(0, 10) }) {
  const out = JSON.parse(JSON.stringify(m));
  const have = new Set(out.sources.map((s) => s.file));
  const fresh = newSources.filter((s) => !have.has(s.file));
  if (!fresh.length) return out;
  out.layout.registry.items.push({ c: `  // ${date} wave "${wave}"` });
  for (const s of fresh) {
    out.sources.push({ ...s, wiring: 'registry', shard: s.shard !== false, addedInWave: wave, sha256: s.sha256 ?? null, bytes: s.bytes ?? null, rows: s.rows ?? null });
    out.layout.registry.items.push({ f: s.file });
  }
  return out;
}
