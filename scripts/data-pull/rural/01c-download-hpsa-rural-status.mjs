#!/usr/bin/env node
// HRSA's OPEN data download (data.hrsa.gov/DataDownload) of HPSA designation details carries HRSA's own `Rural Status` per designation.
// We keep Nebraska rows only and summarise per county: it is HRSA's applied rural definition (FORHP), used as the cross-check for the derived FORHP flag.
// (hrsa.gov web pages deny automated clients: not used. data.hrsa.gov downloads are open.)
import fs from 'node:fs';
import path from 'node:path';
import { get, CACHE } from './lib/fetch.mjs';
const buf = await get('https://data.hrsa.gov/DataDownload/DD_Files/BCD_HPSA_FCT_DET_PC.csv', { cacheName: 'hrsa_hpsa_pc.csv' });
const text = buf.toString('utf8').replace(/^\uFEFF/, '');
function* rows(t) { let row = [], cur = '', q = false; for (let i = 0; i < t.length; i++) { const ch = t[i]; if (q) { if (ch === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; } else if (ch === '"') q = true; else if (ch === ',') { row.push(cur); cur = ''; } else if (ch === '\n') { row.push(cur.replace(/\r$/, '')); yield row; row = []; cur = ''; } else cur += ch; } if (cur || row.length) { row.push(cur); yield row; } }
let h = null; const ne = [];
for (const r of rows(text)) { if (!h) { h = r; continue; } const g = (n) => r[h.indexOf(n)]; if (g('State Abbreviation') === 'NE' || g('Primary State Abbreviation') === 'NE') ne.push({ county: g('State and County Federal Information Processing Standard Code'), rural: g('Rural Status'), status: g('HPSA Status'), type: g('Designation Type'), disc: g('HPSA Discipline Class'), name: g('HPSA Name') }); }
const per = {};
for (const x of ne) { if (!/^31\d{3}$/.test(x.county)) continue; const o = (per[x.county] ??= { rural: {}, designated: 0, withdrawn: 0 }); o.rural[x.rural] = (o.rural[x.rural] || 0) + 1; if (/designated/i.test(x.status)) o.designated++; else o.withdrawn++; }
fs.writeFileSync(path.join(CACHE, 'hrsa_hpsa_rural_ne.json'), JSON.stringify({ source: 'https://data.hrsa.gov/DataDownload/DD_Files/BCD_HPSA_FCT_DET_PC.csv', total_rows: 0, ne_rows: ne.length, per_county: per }));
console.log('NE rows', ne.length, 'counties with designated rows', Object.keys(per).length);
console.log(JSON.stringify(Object.fromEntries(['31025','31043','31055','31079','31093','31109','31121','31153','31155','31159','31177'].map((c) => [c, per[c] || null]))));
