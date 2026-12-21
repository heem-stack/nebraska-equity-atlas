#!/usr/bin/env node
/**
 * Generates scripts/data-quality/race-map.json from the app's three live race tables, so the
 * validator judges labels exactly as the app resolves them and a drift test can prove the JSON
 * still matches the TS sources:
 *   - lib/data.ts            RACE_LABEL_TO_GROUP (primary label path), RACE_CODE_TO_GROUP
 *   - lib/canonical/race.ts  LABEL_MAP (fallback)
 *   - components/results-client.tsx RACE_ALIASES (race_group/race_code path), RACETH_CODE_MAP
 * Usage: node scripts/data-quality/build-race-map.mjs [--check]   (--check exits 1 on drift)
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, __dirname } from './lib.mjs';

function block(text, startRe) {
  const m = startRe.exec(text);
  if (!m) throw new Error('block not found: ' + startRe);
  const from = m.index + m[0].length;
  const end = text.indexOf('\n};', from);
  const body = text.slice(from, end);
  const out = {};
  for (const rawLine of body.split('\n')) {
    const line = rawLine.replace(/\/\/.*$/, '');
    const re = /(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|([A-Za-z0-9_]+))\s*:\s*'((?:[^'\\]|\\.)*)'/g;
    let mm;
    while ((mm = re.exec(line))) {
      const k = (mm[1] ?? mm[2] ?? mm[3]).replace(/\\'/g, "'");
      out[k] = mm[4].replace(/\\'/g, "'");
    }
  }
  return out;
}

export function buildRaceMap() {
  const dataTs = fs.readFileSync(path.join(ROOT, 'lib', 'data.ts'), 'utf8');
  const raceTs = fs.readFileSync(path.join(ROOT, 'lib', 'canonical', 'race.ts'), 'utf8');
  const rc = fs.readFileSync(path.join(ROOT, 'components', 'results-client.tsx'), 'utf8');
  const dataLabel = block(dataTs, /const RACE_LABEL_TO_GROUP: Record<string, string> = \{/);
  const dataCode = block(dataTs, /const RACE_CODE_TO_GROUP: Record<string, string> = \{/);
  const canon = block(raceTs, /export const LABEL_MAP: Record<string, CanonicalRace> = \{/);
  const aliases = block(rc, /const RACE_ALIASES: Record<string, string> = \{/);
  const raceth = block(rc, /const RACETH_CODE_MAP: Record<string, string> = \{/);
  const label = {};
  const conflicts = [];
  for (const src of [['data.ts', dataLabel], ['canonical/race.ts', canon], ['results-client RACE_ALIASES', aliases]]) {
    for (const [k, v] of Object.entries(src[1])) {
      const kk = k.toLowerCase();
      if (label[kk] === undefined) label[kk] = v;
      else if (label[kk] !== v) conflicts.push({ label: kk, kept: label[kk], other: v, source: src[0] });
    }
  }
  // bare canonical slugs map to themselves
  for (const s of ['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other', 'people_of_color']) {
    if (label[s] === undefined) label[s] = s;
  }
  return { generatedFrom: ['lib/data.ts', 'lib/canonical/race.ts', 'components/results-client.tsx'], label, code: dataCode, raceth, conflicts };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename ?? '')) {
  const out = path.join(__dirname, 'race-map.json');
  const next = JSON.stringify(buildRaceMap(), null, 1) + '\n';
  if (process.argv.includes('--check')) {
    const cur = fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : '';
    if (cur !== next) { console.error('race-map.json is stale: run node scripts/data-quality/build-race-map.mjs'); process.exit(1); }
    console.log('race-map.json up to date');
  } else {
    fs.writeFileSync(out, next);
    const m = JSON.parse(next);
    console.log(`race-map.json written: ${Object.keys(m.label).length} labels, ${Object.keys(m.code).length} codes, ${Object.keys(m.raceth).length} raceth codes, ${m.conflicts.length} conflicts`);
    for (const c of m.conflicts) console.log('  conflict', JSON.stringify(c));
  }
}
