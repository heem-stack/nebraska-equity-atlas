/**
 * legacy-rules.mjs -- the page's per-file rules for the 81 former "legacy" files, evaluated at BUILD time so those files can be
 * sharded (R3 / ADR-006). Nothing here changes any file; it only reads components/results-client.tsx.
 *
 * Today results-client.tsx fetches each legacy file whole and, per row, applies in this order:
 *   geography match -> isNonComparableCountMeasure (stays in the page) -> entry.excludeIndicatorIds -> entry.excludeRow
 *   -> mapRaw(row, entry.domainFn ? entry.domainFn(row) : entry.domain)
 * The fields excludeRow/domainFn read (firm_type01, pov_escat01, geo_type, ...) do not survive the shard codec, so the rules are
 * evaluated here, on the raw row, and the DOMAIN THE PAGE WOULD PASS TO mapRaw is stored in the shard (verbatim, see lib/geo-shard-v2.ts).
 *
 * How the rules are obtained (no copy that can drift):
 *   - the ALL_DATA_FILES block is parsed with the R2 parser (lib/manifest.mjs parseLegacyBlock): one verbatim text chunk per entry;
 *   - each chunk is TypeScript-stripped with esbuild and evaluated; the page's own normalizeDomainSlug() and inferLevelFromId() are
 *     extracted from the same file and evaluated too (an entry that calls another page-local helper fails loudly, exit 10);
 *   - rulesHash covers every chunk + both helper texts, and is part of the piece key, so editing a rule rebuilds exactly the pieces
 *     it touches.
 * Row preparation (prepRow) makes a legacy row carry exactly what mapRaw reads, in the field names the shard codec keeps:
 *   geography via resolveGeo(row) (the page's own geography_id and level; routing to a shard is separate, see prepRow), unit = unit ??
 *   value_unit, raceth_label = race_label || raceth_label, suppressed only when the page would read it (flag 1/true), moe unchanged.
 *   Race, value and geography fidelity is the codec's `faithful` mode (lib/geo-shard-v2.ts).
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import crypto from 'node:crypto';
import { DataRejected } from './pieces.mjs';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** Text of `function <name>(...) { ... }` (brace matched; the helpers used here contain no braces in strings or comments). */
export function extractFunctionText(source, name) {
  const re = new RegExp(`(^|\\n)(?:export )?function ${name}\\(`);
  const m = re.exec(source);
  if (!m) throw new DataRejected(`function ${name}() not found in results-client.tsx (the legacy-file rules need it)`);
  const start = m.index + (m[1] ? 1 : 0);
  let i = source.indexOf('{', source.indexOf(')', start));
  let depth = 0;
  for (let j = i; j < source.length; j++) {
    const c = source[j];
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return source.slice(start, j + 1); }
  }
  throw new DataRejected(`function ${name}() never closes`);
}

function evalTs(esbuild, ts, bindings, resultExpr) {
  const js = esbuild.transformSync(ts, { loader: 'ts', logLevel: 'silent' }).code;
  // eslint-disable-next-line no-new-func
  return new Function(...Object.keys(bindings), `${js}\nreturn (${resultExpr});`)(...Object.values(bindings));
}

/**
 * @returns {{ entries: Array<{file:string,url:string,domain:string,geoType?:string,exIds:Set<string>,domainFn:Function|null,excludeRow:Function|null,variant:string}>,
 *             helpers: {normalizeDomainSlug:Function, inferLevelFromId:Function}, rulesHash:string }}
 */
export async function loadLegacyRules({ resultsFile, rootDir }) {
  const esbuild = require(path.join(rootDir, 'node_modules', 'esbuild'));
  const { parseLegacyBlock } = await import(pathToFileURL(path.join(HERE, 'manifest.mjs')).href);
  const text = fs.readFileSync(resultsFile, 'utf8');
  const normText = extractFunctionText(text, 'normalizeDomainSlug');
  const inferText = extractFunctionText(text, 'inferLevelFromId');
  const normalizeDomainSlug = evalTs(esbuild, normText, {}, 'normalizeDomainSlug');
  const inferLevelFromId = evalTs(esbuild, inferText, {}, 'inferLevelFromId');
  let parsed;
  try { parsed = parseLegacyBlock(text); } catch (e) { throw new DataRejected(`ALL_DATA_FILES block not parseable: ${e.message}`); }
  const byFile = new Map(parsed.sources.map((s) => [s.file, s]));
  const entries = [];
  for (const it of parsed.layout.items) {
    if (!('f' in it)) continue;
    const meta = byFile.get(it.f);
    const code = it.lines.join('\n');
    let e;
    try { e = evalTs(esbuild, `const __e = (${code}\n);`, { normalizeDomainSlug }, '__e'); }
    catch (err) { throw new DataRejected(`legacy entry for ${it.f} cannot be evaluated outside the page: ${err.message}`); }
    if (!e || typeof e.url !== 'string' || !e.url.startsWith('/data/') || e.url.slice('/data/'.length) !== it.f) throw new DataRejected(`legacy entry for ${it.f}: url mismatch`);
    entries.push({
      file: it.f, url: e.url, domain: e.domain, geoType: e.geoType, shard: !!e.shard,
      exIds: new Set(e.excludeIndicatorIds ?? []),
      domainFn: typeof e.domainFn === 'function' ? e.domainFn : null,
      excludeRow: typeof e.excludeRow === 'function' ? e.excludeRow : null,
      variant: sha(code + '\n' + normText + '\n' + inferText).slice(0, 16),
      facts: meta?.legacy ?? null,
    });
  }
  if (!entries.length) throw new DataRejected('no ALL_DATA_FILES entries found');
  const rulesHash = sha(entries.map((x) => x.file + ':' + x.variant).join('|')).slice(0, 16);
  return { entries, helpers: { normalizeDomainSlug, inferLevelFromId }, rulesHash };
}

/**
 * Prepare one raw legacy row. Returns the row to encode, or null when a page rule excludes it.
 * `counters` (optional) = { excludedById, excludedByRow } for the report.
 */
export function prepRow(entry, row, geo, helpers, counters) {
  if (entry.exIds.size && entry.exIds.has(row.indicator_id ?? '')) { if (counters) counters.excludedById++; return null; }
  if (entry.excludeRow && entry.excludeRow(row)) { if (counters) counters.excludedByRow++; return null; }
  const domain = entry.domainFn ? entry.domainFn(row) : entry.domain;
  const g = geo.resolveGeo(row);
  const own = { id: g.id, level: g.level ?? (helpers.inferLevelFromId(g.id) || undefined) };   // what mapRaw will see as geography_id / level
  // ROUTING: which shard the page would have loaded this row from. The page's loose filter loads a row for a county search when its id
  // merely ends in the county FIPS (gcl.endsWith), so a county row tagged county_subdivision (17-char id) goes to the county shard and
  // keeps its own id and level (g / gl). us / cbsa / school / district rows match no ZIP, county, place or state page: unroutable.
  let route = null;
  if (['state', 'county', 'zcta', 'tract', 'place'].includes(own.level)) route = { level: own.level, id: own.id };
  else if (own.level === 'county_subdivision') { const m = /(31\d{3})$/.exec(own.id); if (m) route = { level: 'county', id: m[1] }; }
  const out = { ...row };
  out.domain = domain;
  out.geography_level = route ? route.level : 'unroutable';
  out.geography_id = route ? route.id : own.id;
  // The page recomputes id and level from the decoded row (resolveGeo / classifyGeoLevel), so a row only needs an override when that
  // computation, run on the shard's default (geography_id = gid, geography_level = level), would differ from what the raw row gives.
  // The override stores the RAW tokens (geo_code_long ?? geography_id ?? geo_id, geo_type ?? geography_level), so the page's own code
  // reproduces its old result by construction.
  const mapLevel = (tok, id) => geo.classifyGeoLevel(tok) ?? (helpers.inferLevelFromId(id) || '');
  const rawId = String(row.geo_code_long ?? row.geography_id ?? row.geo_id ?? '');
  const rawTok = String(row.geo_type ?? row.geography_level ?? '');
  out.__ov = false;
  if (route) {
    const key = geo.shardKeyOf({ geography_level: route.level, geography_id: route.id });
    const d = geo.resolveGeo({ geography_id: key.gid, geography_level: key.level });
    out.__ov = d.id !== g.id || d.level !== g.level || mapLevel(key.level, d.id) !== mapLevel(rawTok, g.id);
    out.__g = rawId; out.__gl = rawTok;
  }
  out.unit = row.unit ?? row.value_unit;
  const label = row.race_label || row.raceth_label;
  out.raceth_label = label || null;
  const supp = row.suppressed === true || row.suppressed === 1;
  out.suppressed = supp ? true : undefined;
  out.suppression_reason = supp ? row.suppression_reason : undefined;
  return out;
}
