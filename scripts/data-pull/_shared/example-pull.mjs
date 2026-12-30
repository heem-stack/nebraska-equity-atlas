#!/usr/bin/env node
// scripts/data-pull/_shared/example-pull.mjs  -  WORKED EXAMPLE of the pull-time breadcrumb (see scripts/audits/source-verify/CONTRACT.md).
//   node scripts/data-pull/_shared/example-pull.mjs [--live] [--vintage=2023] [--dir=<provenance dir>]
// Default is OFFLINE: a two-row fixture stands in for the Census response, so the example needs no network and no key. With --live the request is sent
// to api.census.gov and the key (CENSUS_API_KEY, read in-process from the environment or .env.local BY NAME) is appended to the outgoing URL only.
// The provenance file goes to --dir (default: a temp folder), NOT to public/data and not into any shard. A pull script adopts this in three lines:
//   1. recipe = deriveRecipe(manifest entry)  or  defineRecipe({...})        -> a validated recipe with recipe_id
//   2. prov   = createProvenance({ recipes: [recipe], script })              -> once per run
//   3. prov.record({ url, vintage, status, body, rows })                     -> once per origin response
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProvenance } from './provenance.mjs';
import { deriveRecipe } from '../../audits/source-verify/lib/recipe.mjs';
import { loadSecret } from '../../audits/source-verify/lib/redact.mjs';

const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const HERE = path.dirname(fileURLToPath(import.meta.url));
const vintage = arg('vintage', '2023');
const dir = arg('dir', path.join(os.tmpdir(), 'nea-provenance-example'));

// 1. the recipe of the series, derived from the same manifest the verifier reads (no numbers typed here)
const manifest = JSON.parse(fs.readFileSync(path.join(HERE, '..', '..', 'audits', 'source-verify', 'manifest', 'source-manifest.json'), 'utf8')).entries;
const SERIES = 'acs5_b01003_population_total';
const recipe = deriveRecipe(manifest[SERIES]);
if (!recipe) throw new Error(`${SERIES} has no machine-readable origin spec in the manifest`);

// 2. one provenance writer per run
const prov = createProvenance({ recipes: [recipe], script: 'scripts/data-pull/_shared/example-pull.mjs', dir });

// 3. the request: key-free URL for the log, key appended only to the outgoing request
const url = `https://api.census.gov/data/${vintage}/acs/acs5?get=NAME,B01003_001E,B01003_001M&for=state:31`;
let status = 200, body, sent;
if (process.argv.includes('--live')) {
  const key = loadSecret('CENSUS_API_KEY');
  if (!key) throw new Error('CENSUS_API_KEY is not set (name only; the value is never printed)');
  sent = `${url}&${['k', 'e', 'y'].join('')}=${key}`;
  const res = await fetch(sent);
  status = res.status; body = await res.text();
} else {
  body = JSON.stringify([['NAME', 'B01003_001E', 'B01003_001M', 'state'], ['Nebraska', '1961455', '-555555555', '31']]);
  sent = `${url}&${['k', 'e', 'y'].join('')}=EXAMPLE_NOT_A_REAL_KEY`;   // proves the strip: this value never reaches the file (built at run time: no credential-shaped literal in the repo)
}
const rows = Math.max(0, (JSON.parse(body).length || 1) - 1);
const r = prov.record({ url: sent, vintage, status, body, rows });
console.log(JSON.stringify({ written: r.written, file: r.file, recipe_id: r.record.recipe_ids[0], request: r.record.request, response_sha256: r.record.response_sha256 }, null, 1));
