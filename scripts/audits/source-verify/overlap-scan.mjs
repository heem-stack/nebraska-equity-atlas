#!/usr/bin/env node
/**
 * source-verify / overlap-scan.mjs  -  which verifier backend(s) CLAIM each manifest series (static: no served data, no network, no key).
 *   node scripts/audits/source-verify/overlap-scan.mjs [--out=<file.json>]
 * Uses each backend's own selector (the function or pattern its dispatcher calls), so it answers "would two backends try to tally this series?" before a run.
 * The runtime counterpart is claim-overlaps.json (run.mjs --report): the series|level|year keys in which two backends really tallied cells.
 * Exit 1 when a series is claimed by more than one backend.
 */
import fs from 'node:fs';
import path from 'node:path';
import { arg } from './lib/args.mjs';
import { MANIFEST_DIR } from './lib/paths.mjs';
import { ALL_BACKEND_LIST, WAVE2C_NAMES } from './lib/backend-registry.mjs';
import { smallIdSet, backendOf } from './lib/backends/small-common.mjs';
import { W2B_SYSTEMS } from './lib/backends/wave2b-common.mjs';
import { QWI_SERIES } from './lib/backends/qwi.mjs';
import { decennialSeriesIds } from './lib/backends/decennial.mjs';
import { BUSINESS_ID_RX, BUSINESS_EXT_ID_RX } from './lib/backends/business.mjs';
import { cdcSeriesIds } from './lib/backends/cdc.mjs';
import { cmsSeriesIds } from './lib/backends/cms.mjs';
import { fbiSeriesIds } from './lib/backends/fbi.mjs';
import { SYSTEM as URBAN_SYSTEM } from './lib/backends/urban.mjs';
import { MODULES as W3B_MODULES } from './lib/backends/wave3b.mjs';
import { MODULES as W3A_MODULES } from './lib/backends/wave3a.mjs';

const manifest = JSON.parse(fs.readFileSync(path.join(MANIFEST_DIR, 'source-manifest.json'), 'utf8')).entries;
const W2B_BY_SYSTEM = { 'census-lehd-lodes': 'lodes', 'bls-qcew': 'qcew', 'ed-crdc': 'crdc', 'nces-ipeds': 'ipeds', 'epa-open-data': 'epa', 'sba-foia': 'sba', 'ed-edfacts-nde-osep': 'edfacts', 'nces-ccd': 'ccd',
  'fema-noaa': 'misc', ssa: 'misc', 'hud-user': 'misc', usda: 'misc', 'justice-civic-files': 'misc', 'federal-health-lists': 'misc', 'research-bulk-files': 'research' };

const claims = new Map();   // id -> Set(backend)
const claim = (id, b) => { let s = claims.get(id); if (!s) claims.set(id, (s = new Set())); s.add(b); };
const qwi = new Set(QWI_SERIES); const dec = new Set(await decennialSeriesIds());
const cdc = new Set(cdcSeriesIds(manifest)); const cms = new Set(cmsSeriesIds(manifest)); const fbi = new Set(fbiSeriesIds(manifest));
const w3b = Object.fromEntries([...Object.entries(W3B_MODULES), ...Object.entries(W3A_MODULES)].map(([n, m]) => [n, new Set(m.ids(manifest))]));   // Wave 3B and Wave 3A modules share the claim shape
const small = smallIdSet(manifest);
const smallMods = {}; for (const n of WAVE2C_NAMES) smallMods[n] = await import(`./lib/backends/${n}.mjs`);
for (const [id, e] of Object.entries(manifest)) {
  const be = e.origin?.backend, sys = e.origin?.system;
  if (be === 'acs' || be === 'censusds' || be === 'bea') claim(id, be);
  if (sys === URBAN_SYSTEM) claim(id, 'urban');
  if (qwi.has(id)) claim(id, 'qwi');
  if (dec.has(id)) claim(id, 'decennial');
  if (BUSINESS_ID_RX.test(id) || BUSINESS_EXT_ID_RX.test(id)) claim(id, 'business');
  if (cdc.has(id)) claim(id, 'cdc');
  if (cms.has(id)) claim(id, 'cms');
  if (fbi.has(id)) claim(id, 'fbi');
  for (const [n, s] of Object.entries(w3b)) if (s.has(id)) claim(id, n);
  if (small.has(id)) { const n = backendOf(e); const m = smallMods[n]; if (n && (!m.claims || m.claims(id, e))) claim(id, n); }
  if (W2B_SYSTEMS.includes(sys) && W2B_BY_SYSTEM[sys]) claim(id, W2B_BY_SYSTEM[sys]);
}
const multi = [...claims].filter(([, s]) => s.size > 1).map(([id, s]) => ({ series: id, system: manifest[id].origin?.system, backends: [...s].sort() }));
const perBackend = Object.fromEntries(ALL_BACKEND_LIST.map((b) => [b, 0])); for (const s of claims.values()) for (const b of s) perBackend[b] = (perBackend[b] || 0) + 1;
const out = { series_in_manifest: Object.keys(manifest).length, series_claimed: claims.size, claimed_by_more_than_one: multi.length, series_per_backend: perBackend, multi };
const file = arg('out', null);
if (file) fs.writeFileSync(file, JSON.stringify({ ...out, owner_of: Object.fromEntries([...claims].map(([id, b]) => [id, [...b][0]])) }, null, 1) + '\n');   // owner_of: series -> the one backend that claims it
console.log(JSON.stringify({ ...out, multi: multi.slice(0, 40) }, null, 1));
process.exitCode = multi.length ? 1 : 0;
