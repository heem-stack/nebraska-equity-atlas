// NCES NAEP Technical Documentation (TDW): weighted student response and exclusion rates, state assessments, Nebraska row.
// Public HTML pages on nces.ed.gov; 1 request per second; cached in the shared source cache (naep_tdw).
import fs from 'node:fs';
import path from 'node:path';
const CACHE = 'C:/Users/meeha/gate-scratch/source-cache/naep_tdw';
fs.mkdirSync(CACHE, { recursive: true });
export const YEARS = [2013, 2015, 2017, 2019, 2022, 2024];
export const SUBJECTS = ['mathematics', 'reading'];
const url = (y, s) => `https://nces.ed.gov/nationsreportcard/tdw/sample_design/${y}/weighted_student_response_and_exclusion_rates_for_the_${y}_state_${s}_assessment.aspx`;
export async function fetchPages() {
  for (const y of YEARS) for (const s of SUBJECTS) {
    const f = path.join(CACHE, `${s}_${y}.html`);
    if (fs.existsSync(f) && fs.statSync(f).size > 5000) continue;
    const res = await fetch(url(y, s), { headers: { 'User-Agent': 'nebraska-equity-atlas-data-pull/1.0 (research; polite)' } });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${url(y, s)}`);
    const tmp = f + '.tmp'; fs.writeFileSync(tmp, await res.text()); fs.renameSync(tmp, f);
    await new Promise((r) => setTimeout(r, 1000));
  }
}
const flat = (s) => { const a = s.indexOf('<table'), b = s.indexOf('</table>'); return s.slice(a, b).replace(/<[^>]+>/g, '|').replace(/&amp;/g, '&').replace(/\s+/g, ' ').replace(/(\| ?)+/g, '|'); };
/** returns [{subject, year, grade, response_rate, excl_swd, excl_ell}] for Nebraska (state sample, not a district row) */
export function parseNebraska() {
  const out = [];
  for (const y of YEARS) for (const s of SUBJECTS) {
    const t = flat(fs.readFileSync(path.join(CACHE, `${s}_${y}.html`), 'utf8'));
    const m = t.match(/\|Nebraska\| ?([\d.]+) ?\| ?([\d.]+) ?\| ?([\d.]+) ?\| ?([\d.]+) ?\| ?([\d.]+) ?\| ?([\d.]+) ?\|/);
    if (!m) throw new Error('no Nebraska row ' + s + y);
    const v = m.slice(1).map(Number);
    out.push({ subject: s, year: y, grade: 4, response_rate: v[0], excl_swd: v[1], excl_ell: v[2], url: url(y, s) });
    out.push({ subject: s, year: y, grade: 8, response_rate: v[3], excl_swd: v[4], excl_ell: v[5], url: url(y, s) });
  }
  return out;
}
if (process.argv[1] && process.argv[1].endsWith('fetch_participation.mjs')) { await fetchPages(); console.log(JSON.stringify(parseNebraska().slice(0, 4))); }
