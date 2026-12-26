'use strict';
// Scans the four fixdata package folders and this generator folder for any secret value from .env.local. Prints counts only.
const fs = require('fs'); const path = require('path');
const { ENV_NAMES, ROOT } = require('../lib/http.cjs');
const { OUT_ROOT } = require('./_common.cjs');
const env = {}; for (const l of fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8').split(/\r?\n/)) { const i = l.indexOf('='); if (i > 0 && !l.trim().startsWith('#')) env[l.slice(0, i).trim()] = l.slice(i + 1).trim().replace(/^["']|["']$/g, ''); }
const vals = Object.entries(env).filter(([k, v]) => /KEY|SECRET|TOKEN/i.test(k) && v.length >= 8).map(([, v]) => v);
let files = 0, hits = 0;
const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else { files++; const t = fs.readFileSync(p, 'utf8'); for (const v of vals) if (t.includes(v)) hits++; if (/[?&](api_?key|key)=[A-Za-z0-9]{16,}/i.test(t)) hits++; } } };
for (const d of ['hmda_corrections', 'pep_race_alone_legacy', 'sbo_business_revenue_nominal', 'fbi_rate_covered_population']) walk(path.join(OUT_ROOT, d));
walk(__dirname);
console.log('files scanned', files, 'secret values checked', vals.length, 'hits', hits);
