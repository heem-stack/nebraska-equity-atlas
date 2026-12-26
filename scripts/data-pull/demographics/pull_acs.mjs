// Pull ACS detailed-table demographic measures (specs/acs_specs.mjs) from api.census.gov into per-(survey, geo, year) row caches.
// Idempotent (raw responses cached by lib/client.mjs). Key read in-process from .env.local, never printed.
// Usage: node scripts/data-pull/demographics/pull_acs.mjs --survey acs5 --geo state,county --years 2024,2023 [--only <id regex>]
import fs from 'node:fs';
import path from 'node:path';
import { runTable, GEOS } from './lib/acs_engine.mjs';
import { ROOT, stats } from './lib/client.mjs';
import { SPECS } from './specs/acs_specs.mjs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
const survey = arg('survey', 'acs5');
const geos = arg('geo', GEOS.join(',')).split(',');
const only = arg('only') ? new RegExp(arg('only')) : null;
const PLAN = {
  acs5: { state: range(2009, 2024), county: range(2009, 2024), place: range(2009, 2024), zcta: range(2010, 2024), tract: range(2009, 2024) },
  acs1: { state: [...range(2010, 2019), ...range(2021, 2025)], county: [...range(2010, 2019), ...range(2021, 2025)], place: [...range(2010, 2019), ...range(2021, 2025)] },
};
function range(a, b) { const o = []; for (let y = a; y <= b; y++) o.push(y); return o; }
const ROWS = path.join(ROOT, 'scripts', 'data-pull', '.cache', 'demographics', 'rows');
fs.mkdirSync(ROWS, { recursive: true });
const specs = SPECS.filter((s) => !only || only.test(s.id));
const byTable = new Map();
for (const s of specs) (byTable.get(s.table) ?? byTable.set(s.table, []).get(s.table)).push(s);
const dropped = new Map();
for (const geo of geos) {
  const years = (arg('years') ? arg('years').split(',').map(Number) : [...(PLAN[survey][geo] ?? [])].reverse()); // newest vintage first, then back-fill
  for (const year of years) {
    const rows = []; const cov = {}; const t0 = Date.now();
    for (const [tb, sp] of byTable) {
      // iterated + non-iterated specs of one table are split into two runs; partition/raceGroup specs also run per spec group
      const groups = [];
      for (const key of ['iter', 'plain']) { const g = sp.filter((s) => (key === 'iter') === !!s.iter); if (g.length) groups.push(g); }
      for (const g of groups) {
        try {
          const r = await runTable(survey, tb, g, geo, year, dropped);
          rows.push(...r.rows); Object.assign(cov, Object.fromEntries(Object.entries(r.cov).map(([k, v]) => [k, { table: tb, ...v }])));
        } catch (e) { console.error(`ERROR ${tb} ${geo} ${year}: ${e.message}`); for (const s of g) cov[s.raceGroup ? s.id + '|' + s.raceGroup : s.id] = { table: tb, status: 'error', error: e.message.slice(0, 200), nRows: 0 }; }
      }
    }
    // a partial (--only) run must never replace a complete row cache: it is written under a _partial name that build_outputs/ledger ignore
    const f = path.join(ROWS, `${only ? 'partial_' : ''}${survey}_${geo}_${year}`);
    for (const [ext, body] of [['.json', JSON.stringify(rows)], ['.cov.json', JSON.stringify(cov)]]) { fs.writeFileSync(f + ext + '.tmp', body); fs.renameSync(f + ext + '.tmp', f + ext); } // atomic
    const bad = Object.entries(cov).filter(([, v]) => v.status !== 'ok');
    console.log(`${survey} ${geo} ${year}: ${rows.length} rows, ${Object.keys(cov).length - bad.length}/${Object.keys(cov).length} specs ok (${((Date.now() - t0) / 1000).toFixed(0)}s; api ${stats.requests}, cached ${stats.cached}; rss ${(process.memoryUsage().rss / 1048576).toFixed(0)} MB)`);
    const gsum = {}; for (const [k, v] of bad) (gsum[v.status + ' ' + v.table] ??= []).push(k.replace(/^acs5_/, ''));
    for (const [k, v] of Object.entries(gsum)) console.log(`   ${k}: ${v.length} specs (${v.slice(0, 3).join(', ')}${v.length > 3 ? ', ...' : ''})`);
  }
}
if (dropped.size) fs.writeFileSync(path.join(ROWS, `dropped_places_${survey}.json`), JSON.stringify([...dropped.values()].map((d) => ({ ...d, years: [...d.years] }))));
