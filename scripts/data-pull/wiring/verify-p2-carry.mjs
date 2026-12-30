#!/usr/bin/env node
/**
 * verify-p2-carry.mjs -- p2-integrate (R-2). Read-only. For a list of series, reads the REGISTERED source rows (the files named by the p2 inventory
 * <series>.cells.json) and counts, per series: cells with a value, cells that already carry numerator+denominator, and how many of those REPRODUCE the served value
 * (100*num/den, num/den, 1000*num/den or 100000*num/den within half a unit of the served precision). Cells that carry counts that do not reproduce the value are listed.
 *   node scripts/data-pull/wiring/verify-p2-carry.mjs --series master-carry | <comma list> [--out <file>] [--field numerator]
 * `master-carry` = the series of master-208.json with carry_through cells. Never edits anything.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normRow } from '../../data-quality/lib.mjs';
import { derivedMismatch, perOf } from '../../data-quality/sanity.mjs';
const REG = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'data', 'indicator_registry.json'), 'utf8')).indicators;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const arg = (n, d = null) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const P2 = 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports/moe-repull/p2';
const dec = (v) => { const s = String(v); if (/e/i.test(s)) return 6; const i = s.indexOf('.'); return i < 0 ? 0 : s.length - i - 1; };
export const idHolds = (n, d, v) => typeof n === 'number' && typeof d === 'number' && d > 0 && [100, 1, 1000, 100000].some((s) => Math.abs(s * n / d - v) <= 0.5 * 10 ** -dec(v) + 1e-9);
let want = arg('series', 'master-carry');
if (want === 'master-carry') want = JSON.parse(fs.readFileSync(path.join(P2, 'master-208.json'), 'utf8')).filter((x) => x.carry_through > 0).map((x) => x.series); else want = want.split(',');
const out = {}; const bad = [];
for (const id of want) {
  const cf = path.join(P2, 'inventory', `${id}.cells.json`); const files = fs.existsSync(cf) ? JSON.parse(fs.readFileSync(cf, 'utf8')).files : [];
  const st = { files, cells: 0, withValue: 0, withCounts: 0, reproduces: 0, noCounts: 0, differs: 0, gateOk: 0, gateFails: 0 }; const unit = REG[id]?.unit; const per = perOf(REG[id]?.unitLabel);
  for (const fn of files) {
    const p = path.join(ROOT, 'public', 'data', fn); if (!fs.existsSync(p)) continue;
    const j = JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); const rows = Array.isArray(j) ? j : (j.rows ?? j.data ?? j.records ?? []);
    for (const raw of rows) {
      const n = normRow(raw); if (n.ind !== id) continue; st.cells++;
      if (typeof n.value !== 'number' || raw.suppressed === true) continue; st.withValue++;
      if (typeof raw.numerator === 'number' && typeof raw.denominator === 'number') {
        st.withCounts++;
        if (derivedMismatch(n.value, raw.numerator, raw.denominator, unit, per)) st.gateFails++; else st.gateOk++;
        if (idHolds(raw.numerator, raw.denominator, n.value) || (raw.denominator === 1 && raw.numerator === n.value)) st.reproduces++;
        else { st.differs++; bad.push([id, fn, `${n.geo.level}:${n.geo.id}|${n.yearRaw}|${n.race.race}|${n.measure}`, n.value, raw.numerator, raw.denominator]); }
      } else st.noCounts++;
    }
  }
  out[id] = st;
}
const tot = Object.values(out).reduce((a, s) => ({ gateOk: a.gateOk + s.gateOk, gateFails: a.gateFails + s.gateFails, withValue: a.withValue + s.withValue, withCounts: a.withCounts + s.withCounts, reproduces: a.reproduces + s.reproduces, noCounts: a.noCounts + s.noCounts, differs: a.differs + s.differs }), { gateOk: 0, gateFails: 0, withValue: 0, withCounts: 0, reproduces: 0, noCounts: 0, differs: 0 });
console.log(JSON.stringify(tot));
for (const [id, s] of Object.entries(out)) if (s.differs || s.noCounts) console.log(id, `value ${s.withValue} counts ${s.withCounts} reproduce ${s.reproduces} noCounts ${s.noCounts} differs ${s.differs}`);
if (arg('out')) fs.writeFileSync(arg('out'), JSON.stringify({ totals: tot, perSeries: out, differs: bad }, null, 1));
