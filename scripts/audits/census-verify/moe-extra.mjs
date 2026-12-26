#!/usr/bin/env node
/**
 * census-verify / moe-extra.mjs - margins of error for the staged series whose formula is not a plain "one table, one race iteration" rate (topic-reliability's list,
 * 2026-12-25): shares built from SEVERAL tables (B03002 race lines over the total, B02001/B03003, B01001<L> over B01001, B22005/B17001 ratio of shares ...),
 * measures that live in one id (units in structure, disability, snap take-up) and the education all-race check (pooled A..G vs the published B15003).
 *
 *   node scripts/audits/census-verify/moe-extra.mjs [--tag=moe5] [--phase=moe-extra] [--only=id1,id2]
 *
 * For every id the candidate formulas are all tried on every shown staged cell; a cell is patched ONLY when a formula's API value equals the served value at the served precision
 * (half a unit of the last digit; relative 1e-9 for values stored at 8+ decimals). The candidate that reproduces the most cells is the series' recovered formula and is reported;
 * ids with no reproducing candidate stay unset. Output: <scratch>/out/<phase>/{moe-patch.jsonl,moe-notpatched.jsonl,formulas.json}; moe-stage.mjs turns it into staged files.
 * Margins: ACS 90 percent, never converted. Shares: Census proportion formula (ratio formula when the radicand is negative); a controlled denominator (M = -555555555) is exact.
 * Ratio of two shares: moe = sqrt(MA^2 + R^2 MB^2) / B (ACS handbook ratio formula).
 */
import fs from 'node:fs';
import path from 'node:path';
import { SCRATCH, ROOT } from './lib/census-client.mjs';
import { RACE_TO_LETTER } from './lib/specs.mjs';
import { pullGroup, clearMem } from './lib/api.mjs';
import { evaluate } from './lib/eval.mjs';
import { loadExtract, extractedYears } from './lib/served.mjs';
import { whiteDefinition } from './lib/white.mjs';

const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const TAG = arg('tag', 'moe5'); const PHASE = arg('phase', 'moe-extra'); const ONLY = arg('only') ? new Set(arg('only').split(',')) : null;
const OUT = path.join(SCRATCH, 'out', PHASE); fs.mkdirSync(OUT, { recursive: true });
const bridge = new Map(JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, '')).map((p) => [p.city_id, p.place_fips]));

const L = (race) => RACE_TO_LETTER[race] || null;          // white -> H (A is tried by the white rule below)
const sh = (num, den, extra = {}) => ({ num, den, ...extra });
const EDU = (row) => (row.race === 'all' ? { share: sh([22, 23, 24, 25].map((n) => ['B15003', n]), [['B15003', 1]]), scale: 100 } : null);   // num/den: [[table, line], ...]
const one = (t, n, d) => sh([[t, n]], [[t, d]]);
/** candidate = { name, years?, levels?, f(row) -> { share: {num, den} , scale } | { ratio: [shareA, shareB], mult } | null } ; row = { race, measure, level } */
const IT = (table, nums, den, scale = 100) => (row) => { const l = L(row.race); if (!l) return null; return { share: sh(nums.map((n) => [table + l, n]), [[table + l, den]]), scale }; };
const ITW = (table, nums, den, scale = 100) => (row, wl) => { const l = row.race === 'white' ? wl : L(row.race); if (!l) return null; return { share: sh(nums.map((n) => [table + l, n]), [[table + l, den]]), scale }; };

const DEF = {
  'DEM001': [{ name: 'B03002 race line / total (fraction)', f: (row) => { const m = { white: 3, black: 4, aian: 5, asian: 6, nhpi: 7, other: 8, multiracial: 9, hispanic: 12 }[row.race]; return m ? { share: one('B03002', m, 1), scale: 1 } : null; } },
    { name: 'B03002 race line / total (percent)', f: (row) => { const m = { white: 3, black: 4, aian: 5, asian: 6, nhpi: 7, other: 8, multiracial: 9, hispanic: 12 }[row.race]; return m ? { share: one('B03002', m, 1), scale: 100 } : null; } }],
  'population.race_share_2023': [{ name: 'B02001 race alone / total; Hispanic B03003_003 / _001', f: (row) => { const m = { white: 2, black: 3, aian: 4, asian: 5, nhpi: 6, other: 7, multiracial: 8 }[row.race]; if (row.race === 'hispanic') return { share: one('B03003', 3, 1), scale: 100 }; return m ? { share: one('B02001', m, 1), scale: 100 } : null; } }],
  'racial_composition': [
    { name: 'B01001<L>_001 / B01001_001', f: (row) => { const l = L(row.race); return l ? { share: sh([['B01001' + l, 1]], [['B01001', 1]]), scale: 100 } : null; } },
    { name: 'B03002 non-Hispanic race alone / total (black 004, white 003, aian 005, asian 006, nhpi 007, other 008, two+ 009; hispanic 012)', f: (row) => { const m = { white: 3, black: 4, aian: 5, asian: 6, nhpi: 7, other: 8, multiracial: 9, hispanic: 12 }[row.race]; return m ? { share: one('B03002', m, 1), scale: 100 } : null; } }],
  'acs_racial_composition_zcta': [
    { name: 'B03002 non-Hispanic race alone / total (black 004, white 003, aian 005, asian 006, nhpi 007, other 008, two+ 009; hispanic 012)', f: (row) => { const m = { white: 3, black: 4, aian: 5, asian: 6, nhpi: 7, other: 8, multiracial: 9, hispanic: 12 }[row.race]; return m ? { share: one('B03002', m, 1), scale: 100 } : null; } },
    { name: 'B01001<L>_001 / B01001_001 (white A or H)', white: true, f: (row, wl) => { const l = row.race === 'white' ? wl : L(row.race); return l ? { share: sh([['B01001' + l, 1]], [['B01001', 1]]), scale: 100 } : null; } }],
  'acs5_2023_b25003_renter_rate': [{ name: 'B25003<L>_003 / _001', white: true, f: ITW('B25003', [3], 1) }],
  'acs5_2023_b25024_units_in_structure': [
    { name: 'units: single 002+003, multi5+ 006..009, mobile/other 010+011', f: (row) => { const m = { pct_single_family: [2, 3], pct_multifamily_5plus_units: [6, 7, 8, 9], pct_mobile_home_or_other: [10, 11] }[row.measure]; return m ? { share: sh(m.map((n) => ['B25024', n]), [['B25024', 1]]), scale: 100 } : null; } },
    { name: 'units: multi5+ 007..009 (10+), others as above', f: (row) => { const m = { pct_single_family: [2, 3], pct_multifamily_5plus_units: [7, 8, 9], pct_mobile_home_or_other: [10, 11] }[row.measure]; return m ? { share: sh(m.map((n) => ['B25024', n]), [['B25024', 1]]), scale: 100 } : null; } }],
  'acs5_2024.moved_in_past_year': [
    { name: 'B07004<L> 003..006 / 001 (all: B07003 003+007 / 001)', white: true, f: (row, wl) => { if (row.race === 'all') return { share: sh([['B07003', 3], ['B07003', 7]], [['B07003', 1]]), scale: 100 }; const l = row.race === 'white' ? wl : L(row.race); return l ? { share: sh([3, 4, 5, 6].map((n) => ['B07004' + l, n]), [['B07004' + l, 1]]), scale: 100 } : null; } },
    { name: 'B07004<L> 003..006 / 001 (all: B07003 003 / 001)', white: true, f: (row, wl) => { if (row.race === 'all') return { share: one('B07003', 3, 1), scale: 100 }; const l = row.race === 'white' ? wl : L(row.race); return l ? { share: sh([3, 4, 5, 6].map((n) => ['B07004' + l, n]), [['B07004' + l, 1]]), scale: 100 } : null; } }],
  'acs5_2024.broadband_subscription': [
    { name: 'B28009<L>_004 / 001 (all: B28002_004 / 001)', white: true, f: (row, wl) => { if (row.race === 'all') return { share: one('B28002', 4, 1), scale: 100 }; const l = row.race === 'white' ? wl : L(row.race); return l ? { share: sh([['B28009' + l, 4]], [['B28009' + l, 1]]), scale: 100 } : null; } },
    { name: 'B28009<L>_004 / 001 (all: B28003_004 / 001)', white: true, f: (row, wl) => { if (row.race === 'all') return { share: one('B28003', 4, 1), scale: 100 }; const l = row.race === 'white' ? wl : L(row.race); return l ? { share: sh([['B28009' + l, 4]], [['B28009' + l, 1]]), scale: 100 } : null; } }],
  'economics.acs_ne_housing_pre1940_share_2023': [
    { name: 'B25034_011 / 001 (built 1939 or earlier), all-race', f: () => ({ share: one('B25034', 11, 1), scale: 100 }) },
    { name: 'B25034 (010+011) / 001 (built 1949 or earlier), all-race', f: () => ({ share: sh([['B25034', 10], ['B25034', 11]], [['B25034', 1]]), scale: 100 }) }],
  'economics.acs_ne_owner_cost_burden_30plus_with_mortgage_2023': [
    { name: 'B25140<L>_003 / _002', white: true, f: ITW('B25140', [3], 2) },
    { name: 'B25091<L> (008..011) / 002', white: true, f: ITW('B25091', [8, 9, 10, 11], 2) }],
  'hs_graduation_rate': [{ name: 'B15003 017..025 / 001', f: () => ({ share: sh([17, 18, 19, 20, 21, 22, 23, 24, 25].map((n) => ['B15003', n]), [['B15003', 1]]), scale: 100 }) }],
  'nea_disability_pct_acs_2024': [{ name: 'B18101<L> with-a-disability / total (measure bands)', white: true, f: (row, wl) => { const l = row.race === 'white' ? wl : L(row.race); const m = { pct_disability: [[3, 6, 9], 1], pct_disability_under18: [[3], 2], pct_disability_18_64: [[6], 5] }[row.measure]; return l && m ? { share: sh(m[0].map((n) => ['B18101' + l, n]), [['B18101' + l, m[1]]]), scale: 100 } : null; } }],
  'nea_economics_snap_takeup': [
    { name: 'poverty B17001<L> 002/001; SNAP B22005<L> 002/001; take-up = SNAP share / poverty share (x1)', white: true, f: (row, wl) => { const l = row.race === 'white' ? wl : L(row.race); if (!l) return null; const pov = sh([['B17001' + l, 2]], [['B17001' + l, 1]]); const snap = sh([['B22005' + l, 2]], [['B22005' + l, 1]]); if (row.measure === 'poverty_pct') return { share: pov, scale: 100 }; if (row.measure === 'snap_households_pct') return { share: snap, scale: 100 }; if (row.measure === 'snap_takeup_ratio') return { ratio: [snap, pov], mult: 1 }; return null; } },
    { name: 'take-up = 100 x SNAP share / poverty share', white: true, f: (row, wl) => { const l = row.race === 'white' ? wl : L(row.race); if (!l || row.measure !== 'snap_takeup_ratio') return null; return { ratio: [sh([['B22005' + l, 2]], [['B22005' + l, 1]]), sh([['B17001' + l, 2]], [['B17001' + l, 1]])], mult: 100 }; } }],
  'nea_sj_acs_pct_elder_poverty': [{ name: 'B17001<L> 65+ below (015,016,029,030) / (below + above 044,045,058,059)', white: true, f: (row, wl) => { const l = row.race === 'white' ? wl : L(row.race); if (!l) return null; const T = 'B17001' + l; return { share: sh([15, 16, 29, 30].map((n) => [T, n]), [15, 16, 29, 30, 44, 45, 58, 59].map((n) => [T, n])), scale: 100 }; } }],
  'nea_sj_acs_pct_poverty_60plus': [{ name: 'B17020<L> 60+ below (007,008,009) / (below + above 015,016,017)', white: true, f: (row, wl) => { const l = row.race === 'white' ? wl : L(row.race); if (!l) return null; const T = 'B17020' + l; return { share: sh([7, 8, 9].map((n) => [T, n]), [7, 8, 9, 15, 16, 17].map((n) => [T, n])), scale: 100 }; } }],
  'acs_child_poverty_rate_2024': [{ name: 'B17020<L> under 18 below (003,004,005) / (below + above 011,012,013)', white: true, f: (row, wl) => { const l = row.race === 'white' ? wl : L(row.race); if (!l) return null; const T = 'B17020' + l; return { share: sh([3, 4, 5].map((n) => [T, n]), [3, 4, 5, 11, 12, 13].map((n) => [T, n])), scale: 100 }; } }],
  // all-race education shares: the published all-race B15003 (25+, bachelor's or higher = 022..025 over 001) in place of a sum of the race tables C15002A..G
  'bachelors_plus_rate': [{ name: 'B15003 022..025 / 001 (all-race, replaces the quadrature sum of C15002A..G)', f: EDU }],
  'bachelor_degree_rate': [{ name: 'B15003 022..025 / 001 (all-race)', f: EDU }],
  'acs5_2022.bachelors_or_higher': [{ name: 'B15003 022..025 / 001 (all-race)', f: EDU }],
  'acs_bachelors_or_higher': [{ name: 'B15003 022..025 / 001 (all-race)', f: EDU }],
  'nea.poverty_rate': [{ name: 'B17001<L> 002/001 (fraction)', white: true, f: (row, wl) => { const l = row.race === 'all' ? '' : row.race === 'white' ? wl : L(row.race); if (l === null) return null; const T = 'B17001' + l; return { share: sh([[T, 2]], [[T, 1]]), scale: 1 }; } }],
  'nea.unemployment_rate': [{ name: 'C23002<L> unemployed (008,021) / labor force (007,008,020,021) (fraction); all: B23025 005/002', white: true, f: (row, wl) => { if (row.race === 'all') return { share: sh([['B23025', 5]], [['B23025', 3]]), scale: 1 }; const l = row.race === 'white' ? wl : L(row.race); if (!l) return null; const T = 'C23002' + l; return { share: sh([[T, 8], [T, 21]], [[T, 7], [T, 8], [T, 20], [T, 21]]), scale: 1 }; } },
    { name: 'all: B23025 005/002', white: true, f: (row, wl) => { if (row.race === 'all') return { share: sh([['B23025', 5]], [['B23025', 2]]), scale: 1 }; const l = row.race === 'white' ? wl : L(row.race); if (!l) return null; const T = 'C23002' + l; return { share: sh([[T, 8], [T, 21]], [[T, 7], [T, 8], [T, 20], [T, 21]]), scale: 1 }; } }],
};

const decimals = (v) => { const s = String(v); const i = s.indexOf('.'); return i < 0 ? 0 : s.length - i - 1; };
const eqv = (served, api) => api !== null && api !== undefined && Number.isFinite(api) && (decimals(served) >= 8 ? Math.abs(served - api) <= 1e-9 * Math.max(1, Math.abs(served)) : Math.abs(served - api) <= 0.5 * Math.pow(10, -decimals(served)) * 1.0001 + 1e-9);

const groups = new Map();   // `${year}|${level}|${table}` -> group
async function grp(year, level, table) { const k = `${year}|${level}|${table}`; if (!groups.has(k)) groups.set(k, await pullGroup(year, 'acs5', table, level)); return groups.get(k); }
async function evalShare(sh0, scale, year, level, gid) {
  const vars = {}; const idx = new Map(); let n = 0;
  const get = async (t, line) => { const g = await grp(year, level, t); if (g.status !== 'ok') return null; const rec = g.rows.get(gid); if (!rec) return null; const v = rec.vars[line]; if (!v) return null; const k = `${t}|${line}`; if (!idx.has(k)) { idx.set(k, ++n); vars[n] = v; } return idx.get(k); };
  const num = []; for (const [t, l] of sh0.num) { const i = await get(t, l); if (i === null) return null; num.push(i); }
  const den = []; for (const [t, l] of sh0.den) { const i = await get(t, l); if (i === null) return null; den.push(i); }
  return evaluate({ kind: 'rate', num, den, scale }, vars);
}
async function evalTerms(t, year, level, gid) {
  if (t.share) { const e = await evalShare(t.share, t.scale, year, level, gid); return e && e.value !== undefined && e.value !== null ? e : null; }
  if (t.ratio) {
    const A = await evalShare(t.ratio[0], 1, year, level, gid), B = await evalShare(t.ratio[1], 1, year, level, gid);
    if (!A || !B || A.value === undefined || B.value === undefined || !(B.value > 0)) return null;
    const R = A.value / B.value;
    return { value: R * t.mult, moe: (Math.sqrt(A.moe ** 2 + R ** 2 * B.moe ** 2) / B.value) * t.mult, num: A.num, den: A.den };
  }
  return null;
}

const patches = []; const notpatched = []; const formulas = {};
const ids = Object.keys(DEF).filter((i) => !ONLY || ONLY.has(i));
const tally = Object.fromEntries(ids.map((i) => [i, { shown: 0, shownNoMoe: 0, perCand: DEF[i].map(() => 0), patched: 0, notReproduced: 0, already: 0 }]));
for (const level of ['state', 'county', 'place', 'zcta', 'tract']) {
  for (const year of extractedYears(level, TAG).filter((y) => /^\d{4}$/.test(y))) {
    const ex = await loadExtract(level, year, TAG);
    for (const id of ids) {
      const rows = (ex.get(id) || []).filter((r) => r.value !== null && r.s === 0);
      if (!rows.length) continue;
      const seen = new Set();
      for (const r of rows) {
        const key = `${r.gid}|${r.race}|${r.extra?.m ?? ''}`; if (seen.has(key)) continue; seen.add(key);
        tally[id].shown++;
        if (r.moe !== null && r.moe !== undefined) { tally[id].already++; continue; }
        tally[id].shownNoMoe++;
        const gid = level === 'place' ? bridge.get(r.gid) : r.gid; if (!gid) { notpatched.push({ id, level, gid: r.gid, year, race: r.race, measure: r.extra?.m ?? null, served: r.value, why: 'unmapped_geography' }); continue; }
        const row = { race: r.race, measure: r.extra?.m ?? null, level }; let hit = null;
        if (DEF[id].every((c) => !c.f(row, 'H') && !c.f(row, 'A'))) { tally[id].notApplicable = (tally[id].notApplicable || 0) + 1; tally[id].shownNoMoe--; continue; }   // no candidate formula applies to this race/measure (e.g. race rows of an all-race check): not part of this series' pass
        for (let ci = 0; ci < DEF[id].length && !hit; ci++) {
          const cand = DEF[id][ci];
          for (const wl of (r.race === 'white' && cand.white !== false ? ['H', 'A'] : [null])) {
            const t = cand.f(row, wl); if (!t) continue;
            const e = await evalTerms(t, Number(year), level, gid);
            if (e && eqv(r.value, e.value)) { hit = { ci, wl, e, t }; break; }
          }
        }
        if (!hit) { tally[id].notReproduced++; notpatched.push({ id, level, gid: r.gid, year, race: r.race, measure: row.measure, served: r.value, why: 'no_candidate_reproduces' }); continue; }
        tally[id].perCand[hit.ci]++; tally[id].patched++;
        patches.push({ series: id, level, gid: r.gid, year: r.extra?.y ?? year, year_key: year, race: r.race, measure: row.measure, value: r.value, api_value: hit.e.value, moe: hit.e.moe, moe_level: 90, num: hit.e.num ?? null, den: hit.e.den ?? null, moe_basis: 'handbook_derived', white_definition: r.race === 'white' && hit.wl ? hit.wl : null, formula: DEF[id][hit.ci].name, src: r.src });
      }
    }
    clearMem(); groups.clear();
  }
}
for (const id of ids) formulas[id] = { candidates: DEF[id].map((c, i) => ({ name: c.name, cellsReproduced: tally[id].perCand[i] })), ...tally[id] };
fs.writeFileSync(path.join(OUT, 'moe-patch.jsonl'), patches.map((p) => JSON.stringify(p)).join('\n') + (patches.length ? '\n' : ''));
fs.writeFileSync(path.join(OUT, 'moe-notpatched.jsonl'), notpatched.map((p) => JSON.stringify(p)).join('\n') + (notpatched.length ? '\n' : ''));
fs.writeFileSync(path.join(OUT, 'formulas.json'), JSON.stringify(formulas, null, 1));
console.log(JSON.stringify({ patched: patches.length, notReproduced: notpatched.length }));
for (const id of ids) { const f = formulas[id]; console.log(id.padEnd(62), 'shown', f.shown, 'noMoe', f.shownNoMoe, 'patched', f.patched, 'notReproduced', f.notReproduced, JSON.stringify(f.candidates.map((c) => c.cellsReproduced))); }
