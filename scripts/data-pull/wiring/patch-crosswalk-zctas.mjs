#!/usr/bin/env node
/**
 * patch-crosswalk-zctas.mjs <zcta> [<zcta> ...]  -- append ZCTAs that have data rows but no
 * geo_crosswalk.json entry (idempotent; never edits/removes existing entries; preserves the file's
 * BOM / CRLF / indentation). Added 68969 (present in the 2019 ACS pulls, absent from the 2022-era
 * crosswalk) on 2026-12-19.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const p = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'data', 'geo_crosswalk.json');
const ids = process.argv.slice(2).filter((s) => /^\d{5}$/.test(s));
if (!ids.length) { console.error('usage: patch-crosswalk-zctas.mjs 68969 ...'); process.exit(2); }
const text = fs.readFileSync(p, 'utf8');
const xw = JSON.parse(text.replace(/^\uFEFF/, ''));
const have = new Set(xw.map((r) => r.geography_id));
const fresh = ids.filter((i) => !have.has(i));
if (!fresh.length) { console.log('nothing to add'); process.exit(0); }
const eol = text.includes('\r\n') ? '\r\n' : '\n';
const block = fresh.map((i) => ['    {', `        "geography_id":  "${i}",`, '        "geography_type":  "zcta",', `        "name":  "ZCTA5 ${i}",`, '        "parent_county":  "",', '        "parent_cbsa":  ""', '    }'].join(eol)).join(',' + eol);
const head = text.slice(0, text.lastIndexOf(']')).replace(/\s+$/, '');
fs.writeFileSync(p, head + ',' + eol + block + eol + ']' + (text.endsWith(eol) ? eol : ''));
const after = JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
if (after.length !== xw.length + fresh.length) throw new Error('verification failed');
console.log(`added ${fresh.join(', ')}; crosswalk now ${after.length}`);
