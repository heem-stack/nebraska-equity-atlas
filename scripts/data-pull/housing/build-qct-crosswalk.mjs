// build-qct-crosswalk.mjs -- regenerates public/data/geo_qct_crosswalk.json (Grant Builder QCT lookup) from the HUD QCT designations that
// hud_qct.mjs pulled from HUD's public ArcGIS service (cache: scripts/data-pull/.cache/rows/HUDQCT_tract_<year>.json).
// The old file was a hand-made FY2024 list (62 tracts); HUD's current lists are 2025 (74 tracts) and 2026 (68 tracts).
// One entry per tract designated in the LATEST list; qct_year = that year; qct_years = every list year that tract appears in.
// A QCT is a CENSUS TRACT: a ZIP code is not a tract and must never be reported as one (see lib/grant-builder-text.ts qctStatement).
//   node scripts/data-pull/housing/build-qct-crosswalk.mjs [--check]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const OUT = path.join(ROOT, 'public', 'data', 'geo_qct_crosswalk.json');
const xw = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_crosswalk.json'), 'utf8').replace(/^\uFEFF/, ''));
const countyName = new Map(xw.filter((r) => r.geography_type === 'county').map((r) => [r.geography_id, r.name.replace(/, NE$/, '')]));
const years = [2025, 2026];
const byTract = new Map();
for (const y of years) {
  const p = path.join(ROOT, 'scripts', 'data-pull', '.cache', 'rows', `HUDQCT_tract_${y}.json`);
  const j = JSON.parse(fs.readFileSync(p, 'utf8')); const rows = Array.isArray(j) ? j : j.rows;
  for (const r of rows.filter((x) => x.indicator_id === 'hud_qct_designated' && x.value === 1)) {
    const t = byTract.get(r.geography_id) ?? { years: [], name: r.geography_name };
    t.years.push(y); byTract.set(r.geography_id, t);
  }
}
const latest = Math.max(...years);
const out = [...byTract.entries()].filter(([, t]) => t.years.includes(latest)).sort(([a], [b]) => a.localeCompare(b)).map(([geoid, t]) => {
  const county = geoid.slice(0, 5);
  return {
    geography_id: `QCT:${geoid}`, geography_level: 'QCT', state_fips: '31', county_fips: geoid.slice(2, 5), tract_fips: geoid.slice(5), is_qct: true,
    qct_year: latest, qct_years: t.years, county_name: countyName.get(county) ?? county,
    census_tract_name: String(t.name).replace(/, [^,]+ County, NE$/, ''),
  };
});
const text = JSON.stringify(out, null, 2) + '\n';
if (process.argv.includes('--check')) { const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : ''; console.log(cur === text ? 'geo_qct_crosswalk.json is current' : 'geo_qct_crosswalk.json is STALE'); process.exit(cur === text ? 0 : 1); }
fs.writeFileSync(OUT + '.tmp', text); fs.renameSync(OUT + '.tmp', OUT);
console.log(`geo_qct_crosswalk.json: ${out.length} tracts designated in ${latest} (${out.filter((e) => e.qct_years.length === 2).length} also in 2025); ${[...byTract.values()].filter((t) => !t.years.includes(latest)).length} tracts designated only in earlier lists are omitted`);
