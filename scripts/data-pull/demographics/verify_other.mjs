// Independent verification of staged decennial (cen_*, ZCTA dec_pl94171_*) and PEP (pep_*) rows: explicit variable names (hard-coded below, not label-resolved),
// single-geography requests, own arithmetic. Seeded sample. Usage: node verify_other.mjs --n 300 --out <report.json>
import fs from 'node:fs';
import path from 'node:path';
import { get, API, ROOT, stats } from './lib/client.mjs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
const N = Number(arg('n', 300)); let s = Number(arg('seed', 20261224));
const rnd = () => { s |= 0; s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const ROWS = path.join(ROOT, 'scripts', 'data-pull', '.cache', 'demographics', 'rows');
// ---- decennial: explicit variables per (year, id, race)
const V = (y, t, n) => (y === 2020 ? `${t}_${String(n).padStart(3, '0')}N` : `${t.replace(/^(P|PCT|H)(\d+)$/, (m, a, b) => a + b.padStart(3, '0'))}${String(n).padStart(3, '0')}`);
const DEF = {
  cen_population_total: (y) => ({ num: [V(y, 'P1', 1)] }),
  cen_population_race_alone_any_origin: (y, g) => ({ num: [V(y, 'P3', { all: 1, white: 2, black: 3, aian: 4, asian: 5, nhpi: 6, other: 7, multiracial: 8 }[g])] }),
  cen_population_race_alone_any_origin_share: (y, g) => ({ num: [V(y, 'P3', { white: 2, black: 3, aian: 4, asian: 5, nhpi: 6, other: 7, multiracial: 8 }[g])], den: [V(y, 'P3', 1)] }),
  cen_population_alone_or_in_combination: (y, g) => ({ num: [V(y, 'P6', { white: 2, black: 3, aian: 4, asian: 5, nhpi: 6, other: 7 }[g])] }),
  cen_population_alone_or_in_combination_share: (y, g) => ({ num: [V(y, 'P6', { white: 2, black: 3, aian: 4, asian: 5, nhpi: 6, other: 7 }[g])], den: [V(y, 'P1', 1)] }),
  cen_family_household_rate: (y) => ({ num: [V(y, y === 2020 ? 'P16' : 'P18', 2)], den: [V(y, y === 2020 ? 'P16' : 'P18', 1)] }),
  cen_living_alone_rate: (y) => ({ num: [V(y, y === 2020 ? 'P16' : 'P18', 8)], den: [V(y, y === 2020 ? 'P16' : 'P18', 1)] }),
  cen_multigenerational_household_rate: (y) => ({ num: [V(y, 'PCT14', 2)], den: [V(y, 'PCT14', 1)] }),
  cen_median_age: (y) => ({ num: [V(y, 'P13', 1)], median: true }),
  cen_pct_female: (y) => ({ num: [V(y, 'P12', 26 - (y === 2020 ? 0 : 0))], den: [V(y, 'P12', 1)] }),
  dec_pl94171_population: (y, g) => ({ num: [V(y, 'P5', { all: 1, white: 3, black: 4, aian: 5, asian: 6, nhpi: 7, other: 8, multiracial: 9, hispanic: 10 }[g])] }),
};
const TAB = { 2010: 'sf1', 2020: 'dhc' };
const rows = []; for (const f of fs.readdirSync(ROWS)) if (/^cen_(state|county|place|tract|zcta)_\d{4}\.json$/.test(f)) rows.push(...JSON.parse(fs.readFileSync(path.join(ROWS, f), 'utf8')));
const cand = rows.filter((r) => DEF[r.indicator_id]);
const out = { cen: [], pep: [] }; let bad = 0, cmp = 0, cant = 0;
const pick = []; while (pick.length < Math.min(N, cand.length)) pick.push(cand[Math.floor(rnd() * cand.length)]);
for (const r of pick) {
  const d = DEF[r.indicator_id](r.year, r.race_group); const gid = r.place_fips ?? r.geography_id; const lvl = r.geography_level;
  const geoq = lvl === 'state' ? 'for=state:31' : lvl === 'county' ? `for=county:${gid.slice(2)}&in=state:31` : lvl === 'place' ? `for=place:${gid.slice(2)}&in=state:31` : lvl === 'tract' ? `for=tract:${gid.slice(5)}&in=state:31&in=county:${gid.slice(2, 5)}` : `for=zip%20code%20tabulation%20area:${gid}`;
  const vars = [...d.num, ...(d.den ?? [])];
  const raw = await get(`${API}/${r.year}/dec/${TAB[r.year]}?get=${vars.join(',')}&${geoq}`, { allow404: true });
  if (!raw || raw.length < 2) { cant++; continue; }
  const rec = Object.fromEntries(raw[0].map((h, i) => [h, Number(raw[1][i])]));
  const N_ = d.num.reduce((a, v) => a + rec[v], 0); const D_ = d.den ? d.den.reduce((a, v) => a + rec[v], 0) : null;
  let exp, sup = false;
  if (d.den) { if (D_ === 0) { cant++; continue; } exp = Math.round(10000 * N_ / D_) / 100; if (D_ < 100) sup = true; } else exp = N_;
  cmp++;
  const ok = sup ? (r.value === null && r.suppressed) : Math.abs(r.value - exp) <= 0.0051 && (d.den ? r.numerator === N_ && r.denominator === D_ : true);
  if (!ok) { bad++; out.cen.push({ id: r.indicator_id, level: lvl, gid, race: r.race_group, year: r.year, staged: r.value, api: exp }); }
}
// ---- PEP
const prow = []; for (const g of ['state', 'county']) prow.push(...JSON.parse(fs.readFileSync(path.join(ROWS, `pep_${g}_2019.json`), 'utf8')));
const pcand = prow.filter((r) => /^pep_v2019_population$|alone_or_in_combination$|density|components/.test(r.indicator_id) && r.year <= 2019);
const GRP = { all: [0, 0], white: [1, 1], black: [2, 0], aian: [3, 0], asian: [4, 0], nhpi: [5, 0], multiracial: [6, 0], hispanic: [0, 2] }; const AO = { white: [7, 0], black: [8, 0], aian: [9, 0], asian: [10, 0], nhpi: [11, 0] };
const CV = { pep_components_births: 'BIRTHS', pep_components_deaths: 'DEATHS', pep_components_natural_increase: 'NATURALINC', pep_components_international_migration: 'INTERNATIONALMIG', pep_components_domestic_migration: 'DOMESTICMIG', pep_components_net_migration: 'NETMIG' };
let pc = 0, pbad = 0;
for (let i = 0; i < Math.min(150, pcand.length); i++) {
  const r = pcand[Math.floor(rnd() * pcand.length)]; const geoq = r.geography_level === 'state' ? 'for=state:31' : `for=county:${r.geography_id.slice(2)}&in=state:31`; let raw, exp;
  if (r.indicator_id === 'pep_v2019_population' && r.race_group !== 'all' || /alone_or_in_combination$/.test(r.indicator_id)) { const [rc, hc] = (/alone_or_in/.test(r.indicator_id) ? AO : GRP)[r.race_group]; raw = await get(`${API}/2019/pep/charagegroups?get=POP&${geoq}&AGEGROUP=0&SEX=0&RACE=${rc}&HISP=${hc}&DATE_CODE=${r.year - 2007}`, { allow404: true }); exp = raw && Number(raw[1][0]); }
  else if (r.indicator_id === 'pep_v2019_population' || r.indicator_id === 'pep_v2019_population_density') { raw = await get(`${API}/2019/pep/population?get=${r.indicator_id.endsWith('density') ? 'DENSITY' : 'POP'}&${geoq}&DATE_CODE=${r.year - 2007}`, { allow404: true }); exp = raw && Number(raw[1][0]); if (exp !== undefined && r.indicator_id.endsWith('density')) exp = Math.round(exp * 100) / 100; }
  else if (CV[r.indicator_id] && r.year <= 2019) { raw = await get(`${API}/2019/pep/components?get=${CV[r.indicator_id]}&${geoq}&PERIOD_CODE=${r.year - 2009}`, { allow404: true }); exp = raw && Number(raw[1][0]); }
  else continue;
  if (!raw) { continue; } pc++;
  if (exp !== r.value) { pbad++; out.pep.push({ id: r.indicator_id, gid: r.geography_id, race: r.race_group, year: r.year, staged: r.value, api: exp }); }
}
const summary = { decennial: { sampled: pick.length, compared: cmp, mismatch: bad, cannot_compare: cant, agreement_pct: cmp ? +(100 * (cmp - bad) / cmp).toFixed(3) : null }, pep: { compared: pc, mismatch: pbad, agreement_pct: pc ? +(100 * (pc - pbad) / pc).toFixed(3) : null }, api_requests: stats.requests };
fs.writeFileSync(arg('out', 'verify-other.json'), JSON.stringify({ summary, mismatches: out }, null, 1));
console.log(JSON.stringify(summary)); for (const b of [...out.cen, ...out.pep].slice(0, 10)) console.log(JSON.stringify(b));
