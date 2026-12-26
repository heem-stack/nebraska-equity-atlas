// components/budget-client.tsx NE_COUNTY_POPS (labelled 2020 Decennial P1_001N) vs Census 2020 county totals; lib/analyze-decennial.ts DECENNIAL_POP vs state P2.
import './lib/boot.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { OUT } from './lib/engine.mjs';
const dec = JSON.parse(fs.readFileSync(path.join(OUT, 'dec-store.json'), 'utf8'));
const src = fs.readFileSync('components/budget-client.tsx', 'utf8');
const body = src.slice(src.indexOf('const NE_COUNTY_POPS'), src.indexOf('};', src.indexOf('const NE_COUNTY_POPS')));
const pops = [...body.matchAll(/["'](31\d{3})["']:\s*\[\s*["']([^"']*)["'],\s*([\d_,]+)\s*\]/g)].map((m) => [m[1], Number(m[3].replace(/[_,]/g, ''))]);
let bad = [];
for (const [f, p] of pops) { const a = dec.county_2020[f]?.P1.all; if (a !== p) bad.push([f, p, a]); }
const TYPED={2010:{all:1826341,white:1499753,black:80959,hispanic:167405,asian:31919,aian:14797,nhpi:966,multiracial:28426,other:2116},2020:{all:1961504,white:1484687,black:94405,hispanic:234715,asian:52359,aian:15051,nhpi:1318,multiracial:72634,other:6335}};
let decBad=[]; for (const y of [2010,2020]) for (const [g,v] of Object.entries(TYPED[y])) { const a=dec['state_'+y]['31'].P2[g]; if (a!==v) decBad.push([y,g,v,a]); }
const out = { analyze_decennial_typed_mismatches: decBad, counties_in_code: pops.length, mismatches: bad.length, sample: bad.slice(0, 5) };
// analyze-decennial typed table
const ad = fs.readFileSync('lib/analyze-decennial.ts', 'utf8');
const m = ad.match(/DECENNIAL_POP[^=]*=\s*(\{[\s\S]*?\n\};?)/);

fs.writeFileSync(path.join(OUT, 'budget-pops.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
