/**
 * results-path.mjs -- loads the SAME row-normalization code the /results page uses, so coverage
 * numbers reflect what the tool will actually render, not a re-implementation that can drift.
 *
 *  - geography: lib/canonical/geography.ts (resolveGeo / classifyGeoLevel), bundled with esbuild.
 *  - race: lib/data.ts mapRacethlabel (bundled; the JSON imports are stubbed out) plus
 *    RACE_ALIASES / RACETH_CODE_MAP / normalizeRace, which are NOT exported from
 *    components/results-client.tsx, so their source text is sliced out of that file and
 *    transpiled. If those blocks are renamed the slice fails loudly rather than silently diverging.
 *
 * Read-only: never writes to the repo (bundle goes to the OS temp dir).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const require = createRequire(import.meta.url);

export const CANONICAL_RACES = new Set([
  'all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'people_of_color', 'other',
]);

function sliceBlock(src, startMarker, endRegex) {
  const s = src.indexOf(startMarker);
  if (s === -1) throw new Error(`results-path: marker not found in results-client.tsx: ${startMarker}`);
  const rest = src.slice(s);
  const m = endRegex.exec(rest);
  if (!m) throw new Error(`results-path: end of block not found for: ${startMarker}`);
  return rest.slice(0, m.index + m[0].length);
}

export async function loadResultsPath() {
  const esbuild = require('esbuild');
  const ts = require('typescript');

  // 1. bundle canonical geography + lib/data.ts (json stubbed)
  const entry = `
    export { resolveGeo, classifyGeoLevel } from ${JSON.stringify(path.join(REPO_ROOT, 'lib/canonical/geography.ts'))};
    export { mapRacethlabel } from ${JSON.stringify(path.join(REPO_ROOT, 'lib/data.ts'))};
    export { inferUnit } from ${JSON.stringify(path.join(REPO_ROOT, 'lib/results-format.ts'))};
  `;
  const aliasPlugin = {
    name: 'alias-and-stub',
    setup(b) {
      b.onResolve({ filter: /^@\// }, (a) => {
        const p = path.join(REPO_ROOT, a.path.slice(2));
        if (a.path.endsWith('.json')) return { path: p, namespace: 'stub-json' };
        for (const ext of ['', '.ts', '.tsx', '/index.ts']) {
          if (fs.existsSync(p + ext) && fs.statSync(p + ext).isFile()) return { path: p + ext };
        }
        return { path: p + '.ts' };
      });
      b.onLoad({ filter: /.*/, namespace: 'stub-json' }, () => ({ contents: 'export default [];', loader: 'js' }));
    },
  };
  const out = await esbuild.build({
    stdin: { contents: entry, resolveDir: REPO_ROOT, loader: 'ts' },
    bundle: true, write: false, format: 'esm', platform: 'node', plugins: [aliasPlugin], logLevel: 'silent',
  });
  const tmp = path.join(os.tmpdir(), `neatlas-results-path-${process.pid}.mjs`);
  fs.writeFileSync(tmp, out.outputFiles[0].text);
  const mod = await import(pathToFileURL(tmp).href);
  fs.unlinkSync(tmp);

  // 2. slice race tables out of results-client.tsx
  const src = fs.readFileSync(path.join(REPO_ROOT, 'components/results-client.tsx'), 'utf8');
  const aliases = sliceBlock(src, 'const RACE_ALIASES:', /\n};/);
  const codeMap = sliceBlock(src, 'const RACETH_CODE_MAP:', /\n};/);
  const normRace = sliceBlock(src, 'function normalizeRace(', /\n}/);
  const js = ts.transpileModule(`${aliases}\n${codeMap}\n${normRace}\nexport { RACE_ALIASES, RACETH_CODE_MAP, normalizeRace };`, {
    compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const tmp2 = path.join(os.tmpdir(), `neatlas-race-${process.pid}.mjs`);
  fs.writeFileSync(tmp2, js);
  const race = await import(pathToFileURL(tmp2).href);
  fs.unlinkSync(tmp2);

  /** Mirrors results-client.tsx mapRaw()'s race_group IIFE exactly. */
  function raceGroupOf(raw) {
    const isRealLabel = (s) => !!s && !/^\d{1,2}$/.test(String(s).trim());
    const rawLabel = raw.race_label || raw.raceth_label;
    if (isRealLabel(rawLabel)) return mod.mapRacethlabel(String(rawLabel));
    if (raw.race_group) return race.normalizeRace(String(raw.race_group));
    if (raw.race_code) return race.normalizeRace(String(raw.race_code));
    const numericSource = String(raw.raceth ?? rawLabel ?? '').trim();
    return race.RACETH_CODE_MAP[numericSource] ?? race.normalizeRace(String(raw.raceth || rawLabel || ''));
  }

  /** Mirrors mapRaw()'s geography + suppression logic (value coercion and suppression flags). */
  function suppressedOf(raw, indId, val) {
    const rawVal = raw.value;
    const isExactZeroRate = val === 0 && (indId.includes('unemployment') || indId.includes('homeownership') || indId.includes('homeown'));
    const isExactBoundaryRate = (val === 0 || val === 100) &&
      (indId.includes('unemployment') || indId.includes('homeownership') || indId.includes('homeown') ||
       indId.includes('poverty') || indId.includes('bachelors') || indId.includes('bachelor') || indId.includes('uninsured'));
    const isImplausibleLowIncome = typeof val === 'number' && val > 0 && val < 5000 &&
      (indId.includes('median_household_income') || indId.includes('mhi') || indId.includes('household_income'));
    return rawVal === null || rawVal === undefined || raw.suppressed === 1 || raw.suppressed === true ||
      (typeof rawVal === 'string' && ['n/a', '*', 's', 'd'].includes(rawVal.toLowerCase())) ||
      isExactZeroRate || isExactBoundaryRate || isImplausibleLowIncome;
  }

  function mapRow(raw) {
    const indId = raw.indicator_id ?? raw.indicator ?? '';
    const val = typeof raw.value === 'string' ? parseFloat(raw.value) : raw.value;
    const geo = mod.resolveGeo(raw);
    return {
      indicator_id: indId,
      label: raw.indicator || raw.indicator_label || raw.indicator_name || raw.label || undefined,
      measure: raw.measure || '',
      race: raceGroupOf(raw),
      level: geo.level ?? `unknown:${raw.geo_type ?? raw.geography_level ?? ''}`,
      geoId: geo.id,
      year: typeof raw.year === 'string' ? parseInt(raw.year, 10) : raw.year,
      value: val == null || Number.isNaN(val) ? null : val,
      suppressed: suppressedOf(raw, indId, val) || Number.isNaN(val),
    };
  }

  return { mapRow, raceGroupOf, normalizeRace: race.normalizeRace, RACE_ALIASES: race.RACE_ALIASES, RACETH_CODE_MAP: race.RACETH_CODE_MAP, ...mod };
}

export function readJson(file) {
  const t = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  return JSON.parse(t);
}

/** Rows array from the heterogeneous file shapes (array, or {rows|data|records}). */
export function rowsOf(j) {
  if (Array.isArray(j)) return j;
  for (const k of ['rows', 'data', 'records', 'indicators']) if (Array.isArray(j?.[k])) return j[k];
  return [];
}
