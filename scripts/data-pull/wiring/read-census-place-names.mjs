#!/usr/bin/env node
/**
 * read-census-place-names.mjs -- p2-integrate (R-2, item a13). Reads the Census API NAME of every Nebraska place (ACS 5-year, one vintage per call) so the place-name and
 * place-class generators can use the Census wording instead of a guess. Key from the process environment / .env.local variable CENSUS_API_KEY, read in-process only and never
 * printed or written; the cache file name and the recorded URL are key-free.
 *   node scripts/data-pull/wiring/read-census-place-names.mjs --years 2022,2023,2024 [--out scripts/data-pull/manifests/census_place_names.json]
 * Writes { _doc, vintages, places: { "<7-digit place FIPS>": { "<year>": "<NAME>" } } } (NAME exactly as the API returns it, e.g. "Boys Town village, Nebraska").
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const arg = (n, d = null) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const years = (arg('years', '2022,2023,2024')).split(',').map(Number);
const OUT = path.resolve(ROOT, arg('out', 'scripts/data-pull/manifests/census_place_names.json'));
const CACHE = 'C:/Users/meeha/gate-scratch/source-cache/p2int-census-names';
const key = (() => { if (process.env.CENSUS_API_KEY) return process.env.CENSUS_API_KEY; const t = fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8'); const m = /^\s*CENSUS_API_KEY\s*=\s*"?([^"\r\n]+)"?/m.exec(t); return m ? m[1].trim() : ''; })();
const places = {}; const log = [];
for (const y of years) {
  const keyFree = `https://api.census.gov/data/${y}/acs/acs5?get=NAME&for=place:*&in=state:31`;
  const cf = path.join(CACHE, `${crypto.createHash('sha1').update(keyFree).digest('hex')}.json`);
  let body;
  if (fs.existsSync(cf)) body = fs.readFileSync(cf, 'utf8');
  else {
    const res = await fetch(`${keyFree}${key ? `&key=${key}` : ''}`);
    if (!res.ok) { log.push({ year: y, status: res.status }); continue; }
    body = await res.text(); fs.writeFileSync(cf + '.tmp', body); fs.renameSync(cf + '.tmp', cf);
    await new Promise((r) => setTimeout(r, 300));
  }
  const rows = JSON.parse(body); const h = rows[0]; const iN = h.indexOf('NAME'), iS = h.indexOf('state'), iP = h.indexOf('place');
  for (const r of rows.slice(1)) (places[`${r[iS]}${r[iP]}`] ??= {})[y] = r[iN];
  log.push({ year: y, status: 200, places: rows.length - 1, source: keyFree });
}
fs.writeFileSync(OUT, JSON.stringify({ _doc: 'R-2 p2-integrate: Census API NAME of every Nebraska place per ACS 5-year vintage (api.census.gov /data/<year>/acs/acs5?get=NAME&for=place:*&in=state:31; key-free URL). Written by scripts/data-pull/wiring/read-census-place-names.mjs.', vintages: log, places }, null, 1) + '\n');
console.log(JSON.stringify(log));
for (const f of ['3106015']) console.log(f, JSON.stringify(places[f]));
