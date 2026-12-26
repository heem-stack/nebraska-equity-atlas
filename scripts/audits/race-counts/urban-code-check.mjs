// Urban Institute Education Data API race codes (used by CRDC chronic absenteeism, CCD, EDFacts pipelines via scripts/data-pull/education/assess/edcommon.py RACE) checked EMPIRICALLY:
// Nebraska K-12 enrollment 2021 by Urban race code vs the Census ACS 2021 under-18 population shares by race (the two must rank the groups the same way and agree to a few points).
import './lib/boot.mjs';
import { pullGroup } from '../census-verify/lib/api.mjs';
const r = await fetch('https://educationdata.urban.org/api/v1/schools/ccd/enrollment/2021/grade-99/race/?fips=31', { headers: { 'User-Agent': 'nea-race-code-audit/1.0' } });
const j = await r.json(); let rows = j.results; let next = j.next; while (next) { const x = await (await fetch(next)).json(); rows = rows.concat(x.results); next = x.next; }
const byCode = {}; for (const x of rows) if (x.sex === 99 && x.enrollment >= 0) byCode[x.race] = (byCode[x.race] || 0) + x.enrollment;
const tot = byCode[99];
const u18 = async (t) => { const g = await pullGroup(2021, 'acs5', t, 'state'); const v = g.rows.get('31').vars; return [3, 4, 5, 6, 18, 19, 20, 21].reduce((s, n) => s + v[n].E, 0); };
const acs = { white_nh: await u18('B01001H'), black: await u18('B01001B'), hispanic: await u18('B01001I'), asian: await u18('B01001D'), aian: await u18('B01001C'), nhpi: await u18('B01001E'), two_plus: await u18('B01001G') };
const gAll = (await pullGroup(2021, 'acs5', 'B01001', 'state')).rows.get('31').vars;
const allU18 = [3, 4, 5, 6, 27, 28, 29, 30].reduce((s, n) => s + gAll[n].E, 0);
const out = { schools_rows: rows.length, enrollment_total_99: tot, by_code_pct: Object.fromEntries(Object.entries(byCode).map(([k, v]) => [k, +(100 * v / tot).toFixed(2)])), acs_under18_pct: Object.fromEntries(Object.entries(acs).map(([k, v]) => [k, +(100 * v / allU18).toFixed(2)])) };
console.log(JSON.stringify(out, null, 1));
