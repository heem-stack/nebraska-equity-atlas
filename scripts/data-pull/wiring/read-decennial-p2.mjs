#!/usr/bin/env node
/**
 * read-decennial-p2.mjs -- p2-integrate (R-2, Q6 / RC-08). Reads the 2020 Decennial Census PL 94-171 table P2 (Hispanic or Latino, and not Hispanic or Latino by race) for
 * Nebraska from the Census API and writes scripts/data-pull/manifests/decennial_p2_nebraska_2020.json, the source of the budget race population shares
 * (scripts/fetch_state_budget.py reads it; the typed shares are gone). Key: CENSUS_API_KEY from the environment or .env.local, read in-process, never printed or written.
 *   node scripts/data-pull/wiring/read-decennial-p2.mjs
 * Groups (same definitions as lib/analyze-decennial.ts): white = white alone not Hispanic (P2_005N), black = Black alone not Hispanic (P2_006N), aian (P2_007N), asian (P2_008N),
 * nhpi (P2_009N), other = some other race alone not Hispanic (P2_010N), multi = two or more races not Hispanic (P2_011N), hispanic = Hispanic or Latino of any race (P2_002N),
 * poc = total minus white alone not Hispanic.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const key = (() => { if (process.env.CENSUS_API_KEY) return process.env.CENSUS_API_KEY; const t = fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8'); const m = /^\s*CENSUS_API_KEY\s*=\s*"?([^"\r\n]+)"?/m.exec(t); return m ? m[1].trim() : ''; })();
const vars = ['P2_001N', 'P2_002N', 'P2_005N', 'P2_006N', 'P2_007N', 'P2_008N', 'P2_009N', 'P2_010N', 'P2_011N'];
const keyFree = `https://api.census.gov/data/2020/dec/pl?get=NAME,${vars.join(',')}&for=state:31`;
const res = await fetch(`${keyFree}${key ? `&key=${key}` : ''}`);
if (!res.ok) { console.error('Census API HTTP', res.status); process.exit(1); }
const [h, r] = await res.json(); const v = (n) => Number(r[h.indexOf(n)]);
const total = v('P2_001N');
const counts = { white: v('P2_005N'), black: v('P2_006N'), hispanic: v('P2_002N'), aian: v('P2_007N'), asian: v('P2_008N'), nhpi: v('P2_009N'), multi: v('P2_011N'), other: v('P2_010N'), poc: total - v('P2_005N') };
const sum = counts.white + counts.black + counts.hispanic + counts.aian + counts.asian + counts.nhpi + counts.multi + counts.other;
if (sum !== total) throw new Error(`P2 groups sum ${sum} != total ${total}`);
const pct = Object.fromEntries(Object.entries(counts).map(([k, c]) => [k, Math.round(c / total * 10000) / 100]));
fs.writeFileSync(path.join(ROOT, 'scripts', 'data-pull', 'manifests', 'decennial_p2_nebraska_2020.json'), JSON.stringify({ _doc: 'R-2 p2-integrate: Nebraska 2020 Decennial Census PL 94-171 table P2 (read live from the Census API; key-free URL below). Groups are non-Hispanic and race alone, Hispanic is any race, poc = total minus white alone not Hispanic; the eight race/ethnicity groups sum to the total. Written by scripts/data-pull/wiring/read-decennial-p2.mjs.', source: 'U.S. Census Bureau, 2020 Decennial Census PL 94-171 Redistricting Data, table P2', source_url: keyFree, total, counts, percent: pct }, null, 1) + '\n');
console.log(JSON.stringify({ total, percent: pct }));
