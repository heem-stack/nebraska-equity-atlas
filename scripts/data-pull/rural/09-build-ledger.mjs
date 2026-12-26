#!/usr/bin/env node
/**
 * 09-build-ledger.mjs -- coverage ledger for rural Nebraska: fix-reports/coverage-ledger-rural.csv
 *
 * One row per (geography x race group) for every RURAL COUNTY (non-metropolitan), every SMALL PLACE (2020 population under 5,000: the Census
 * rural-place line) and every ZCTA whose dominant county is non-metropolitan. For each row: how many race-specific values the site SERVES for that
 * group, how many are reliable / use-with-caution / unreliable / unknown, how many the source suppressed, the group's population (ACS estimate and
 * exact 2020 Census count), a local status with the reason, and the pooled alternative (pool key, the pool's exact 2020 group count and how many
 * of the pooled 2020-2024 measures are reliable for the group).
 * Classification = lib/reliability.ts (bundled at run time), same row logic as scripts/audits/reliability/audit.mjs. Reads public/data/geo_shards only.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { ROOT } from './lib/fetch.mjs';
import { withHeavyLock, writeAtomic } from './lib/heavy.mjs';
if (!process.env.RURAL_HEAVY_HELD) {
  // scans ~1,100 shards (about 3 min, > 2 GB): heavy job, machine-wide lock
  const { spawnSync } = await import('node:child_process');
  const code = await withHeavyLock('09-build-ledger', async () => spawnSync(process.execPath, ['--max-old-space-size=3072', fileURLToPath(import.meta.url)], { stdio: 'inherit', env: { ...process.env, RURAL_HEAVY_HELD: '1' } }).status);
  process.exit(code ?? 1);
}

const DATA = path.join(ROOT, 'public', 'data');
const OUT_DIR = 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports';
const POP_ID = 'acs5_b01001_population', DEC_ID = 'dec_pl94171_population';
const STATUSES = ['reliable', 'use_with_caution', 'unreliable', 'suppressed', 'unknown', 'modeled', 'not_applicable'];
const esbuild = createRequire(import.meta.url)(path.join(ROOT, 'node_modules', 'esbuild'));
const bundle = path.join(os.tmpdir(), `rel-ledger-${process.pid}.cjs`);
esbuild.buildSync({ entryPoints: [path.join(ROOT, 'lib', 'reliability.ts')], bundle: true, format: 'cjs', platform: 'node', outfile: bundle, logLevel: 'silent' });
const R = createRequire(import.meta.url)(bundle); try { fs.unlinkSync(bundle); } catch { /* ignore */ }
const reg = JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8')).indicators;
const C = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_rural_classification.json'), 'utf8'));
const famCache = new Map(); const famOf = (id) => { if (!famCache.has(id)) famCache.set(id, R.inferSourceFamily(reg[id]?.source ?? null)); return famCache.get(id); };
const acsPool = ['2010_2016', '2017_2024'].flatMap((p) => JSON.parse(fs.readFileSync(path.join(DATA, `geo_indicators_rural_pooled_acs5_${p}.json`), 'utf8')));
const decPool = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_indicators_rural_pooled_dec.json'), 'utf8'));

// ---- targets
const targets = [];
for (const [f, c] of Object.entries(C.counties)) if (c.flags.rural_primary) targets.push({ level: 'county', id: f, file: f, name: c.name, county: f, c });
for (const [id, p] of Object.entries(C.places)) if (p.pop2020 != null && p.pop2020 < 5000) targets.push({ level: 'place', id, file: id, name: p.name, county: p.primary_county, c: p });
for (const [z, v] of Object.entries(C.zctas)) { const cc = v.dominant_county && C.counties[v.dominant_county]; if (cc && cc.flags.rural_primary) targets.push({ level: 'zcta', id: z, file: z, name: 'ZCTA ' + z, county: v.dominant_county, c: v }); }

const RACES = ['black', 'aian', 'asian', 'nhpi', 'other', 'multiracial', 'white', 'hispanic', 'all'];
const blank = () => Object.fromEntries(STATUSES.map((s) => [s, 0]));
// pooled alternative summary by (pool, race): exact 2020 count and the 2020-2024 ACS measure statuses
const pooledSummary = {};
for (const r of acsPool) {
  if (r.year !== 2024 || r.suppressed) continue;
  const k = r.pool_key + '|' + r.race_group; const s = (pooledSummary[k] ??= { n: 0, st: blank() }); s.n++; s.st[r.reliability_status]++;
}
const decCount = {};
for (const r of decPool) if (r.indicator_id === 'rural_pool_dec_population' && r.year === 2020) decCount[r.pool_key + '|' + r.race_group] = r.value;
const poolsFor = (county) => {
  const c = C.counties[county]; if (!c) return [];
  const out = [];
  if (c.flags.frontier_ne) out.push('frontier');
  if (c.flags.rural_primary) { out.push('rural_nonmetro'); out.push(c.rucc2023 >= 8 ? 'rucc_8_9' : c.rucc2023 >= 6 ? 'rucc_6_7' : 'rucc_4_5'); } else out.push('urban_metro');
  return out;
};

const rows = [];
let scanned = 0;
for (const t of targets) {
  const f = path.join(DATA, 'geo_shards', t.level, t.file + '.json');
  if (!fs.existsSync(f)) { for (const race of RACES) rows.push({ t, race, nofile: true }); continue; }
  const sh = JSON.parse(fs.readFileSync(f, 'utf8')); scanned++;
  const popIdx = sh.ind.findIndex((x) => x[0] === POP_ID); const popBy = new Map();
  if (popIdx > -1) for (const r of sh.rows) { if (r[0] !== popIdx) continue; const race = sh.race[r[1]][0]; const yr = Number(r[2]); let v = null, m = null; if (r[3] != null && r[4] === 0) { v = r[3]; m = (sh.moe ? sh.moe[sh.rows.indexOf(r)] : null) ?? r[6]?.moe ?? null; } else if (r[4] > 1 && sh.why[r[4] - 2] === 'zero_population') v = 0; if (v == null) continue; (popBy.get(race) ?? popBy.set(race, new Map()).get(race)).set(yr, { v, m }); }
  const decIdx = sh.ind.findIndex((x) => x[0] === DEC_ID); const dec2020 = new Map();
  if (decIdx > -1) for (const r of sh.rows) if (r[0] === decIdx && Number(r[2]) === 2020 && r[3] != null && r[4] === 0) dec2020.set(sh.race[r[1]][0], r[3]);
  const latestPop = (race) => { const m = popBy.get(race); if (!m) return null; const y = [...m.keys()].sort((a, b) => b - a)[0]; return { ...m.get(y), y }; };
  const popFor = (race, year) => { const m = popBy.get(race); if (!m) return null; const y = Number(year); if (m.has(y)) return m.get(y).v; let best = null, bd = Infinity; for (const [yy, vv] of m) { const d = Math.abs(yy - (Number.isFinite(y) ? y : 9999)); if (d < bd) { bd = d; best = vv.v; } } return best; };
  const agg = Object.fromEntries(RACES.map((r) => [r, { n: 0, srcSupp: 0, guard: 0, st: blank(), domains: {}, zeroEmpty: 0, thinRate: 0, usable: blank() }]));
  for (let n = 0; n < sh.rows.length; n++) {
    const row = sh.rows[n]; const [i, ri, year, value, s, mi] = row; const extra = row[6];
    const race = sh.race[ri][0]; const A = agg[race]; if (!A) continue;
    const [id] = sh.ind[i];
    if (id === DEC_ID || id === POP_ID) continue; // population counts are the denominators of this ledger, not outcomes
    const e = reg[id]; const meas = mi > 0 ? sh.meas[mi] : ''; const unit = (e?.measures?.[meas]?.unit) ?? e?.unit ?? null;
    if (s > 0) { A.srcSupp++; continue; }
    if (value == null || typeof value !== 'number') continue;
    const moe = (sh.moe ? sh.moe[n] : null) ?? extra?.moe ?? null;
    const pctUnit = unit === 'percent_0_100';
    const guardHidden = (typeof moe === 'number' && moe > 0 && value > 0 && moe / 1.645 / value > 0.4) || (typeof moe === 'number' && value === 0 && ((pctUnit && moe > R.ZERO_PCT_MAX_MOE_PTS) || (unit === 'proportion' && moe * 100 > R.ZERO_PCT_MAX_MOE_PTS)));
    if (guardHidden) { A.guard++; continue; }
    const groupPop = popFor(race, year);
    const res = R.classifyReliability({ value, moe, unit, source_family: famOf(id), geography_level: t.level, race, year, n_numerator: sh.num ? sh.num[n] : null, n_denominator: sh.den ? sh.den[n] : null, group_population: groupPop === 0 ? 0 : null, zero_is_exact: groupPop === 0 && dec2020.get(race) === 0, noCi: true });
    A.n++; A.st[res.status]++;
    const cav = res.caveats || [];
    const zeroEmpty = cav.includes('zero_in_empty_group') || cav.includes('count_in_zero_population_group');
    const thinRate = groupPop != null && groupPop < 100 && race !== 'all' && unit !== 'count' && groupPop > 0;
    if (zeroEmpty) A.zeroEmpty++; else if (thinRate) A.thinRate++; else A.usable[res.status]++;
    const dom = sh.ind[i][2] ?? 'other'; const D = (A.domains[dom] ??= { n: 0, ok: 0 }); D.n++; if (res.status === 'reliable' && !zeroEmpty && !thinRate) D.ok++;
  }
  for (const race of RACES) rows.push({ t, race, A: agg[race], pop: latestPop(race), dec: dec2020.get(race) ?? null });
}

// ---- rows -> csv
const header = ['geography_level', 'geography_id', 'geography_name', 'parent_county', 'rural_primary', 'rucc2023', 'frontier_county', 'census_class_2020', 'size_class', 'pop2020', 'race_group',
  'group_pop_acs_latest', 'group_pop_acs_moe', 'group_pop_2020_census_exact', 'n_values_served', 'n_usable_reliable', 'n_usable_caution', 'n_zero_in_empty_group', 'n_thin_group_rates_not_used', 'n_reliable_raw', 'n_unreliable', 'n_unknown', 'n_modeled', 'n_suppressed_by_standard', 'n_not_applicable',
  'n_source_suppressed', 'n_hidden_by_display_guard', 'domains_with_a_reliable_value', 'local_status', 'local_reason', 'pooled_alternative_pools', 'pooled_group_count_2020_exact', 'pooled_2020_2024_measures_reliable', 'pooled_2020_2024_measures_total', 'pooled_note'];
const esc = (v) => { if (v == null) return ''; const s = String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const lines = [header.join(',')];
const tally = {};
for (const r of rows) {
  const { t, race } = r; const cc = C.counties[t.county] || {}; const c = t.c;
  const pools = poolsFor(t.county);
  const primary = pools.find((p) => p === 'frontier') || pools[0];
  const pool = pools.map((p) => ({ p, d: decCount[p + '|' + race], s: pooledSummary[p + '|' + race] }));
  const best = pool.find((x) => x.p === 'rural_nonmetro') || pool[0];
  let status, reason;
  if (r.nofile) { status = 'no_shard_for_geography'; reason = 'the site serves no data shard for this geography'; }
  else {
    const A = r.A; const gp = r.pop?.v ?? null; const dec = r.dec;
    if (dec === 0 && gp === 0) { status = 'no_residents_exact'; reason = 'exact 2020 Census count of this group is 0'; }
    else if (A.n === 0) { status = 'no_published_values'; reason = A.srcSupp ? 'every value was suppressed at the source' : 'the sources publish no value for this group here'; }
    else if (A.usable.reliable === 0 && A.usable.use_with_caution === 0 && A.usable.unknown === 0 && A.usable.modeled === 0) { status = 'no_usable_local_values'; reason = `none of the ${A.n} served values is usable: ${A.zeroEmpty} are counts of 0 in a group with no (or an estimated 0) residents, ${A.thinRate} are rates for a group under 100 residents (rule R5), the rest are unreliable or suppressed by the standard`; }
    else if (A.usable.reliable === 0) { status = 'local_caution_or_unknown_only'; reason = 'no value passes the reliability standard; only use-with-caution / unknown / modeled values'; }
    else { status = 'some_local_values_reliable'; reason = `${A.usable.reliable} of ${A.n} served values are reliable and usable (excludes ${A.zeroEmpty} zero counts of an empty group and ${A.thinRate} thin-group rates)`; }
    if (gp != null && gp < 100 && race !== 'all' && status !== 'no_residents_exact') reason += `; thin group: ACS estimates ${gp} residents (under 100, rule R5)`;
    if (gp === 0 && dec > 0) reason += `; ACS says 0 but the exact 2020 Census count is ${dec}`;
  }
  const key = `${t.level}|${race}|${status}`; tally[key] = (tally[key] || 0) + 1;
  const A = r.A || { n: 0, srcSupp: 0, guard: 0, st: blank(), domains: {} };
  const dwr = Object.values(A.domains).filter((d) => d.ok > 0).length;
  const pn = best?.s ? `${best.s.st.reliable}/${best.s.n} reliable (+${best.s.st.use_with_caution} caution)` : 'not built';
  lines.push([t.level, t.id, t.name, t.county, c.flags?.rural_primary ?? cc.flags?.rural_primary ?? '', cc.rucc2023 ?? '', cc.flags?.frontier_ne ?? '', c.census_class ?? '', c.size_class ?? '', c.pop2020 ?? '', race,
    r.pop?.v ?? '', r.pop?.m ?? '', r.dec ?? '', A.n, A.usable.reliable, A.usable.use_with_caution, A.zeroEmpty, A.thinRate, A.st.reliable, A.st.unreliable, A.st.unknown, A.st.modeled, A.st.suppressed, A.st.not_applicable, A.srcSupp, A.guard, dwr, status, reason,
    pools.join('+'), best?.d ?? '', best?.s?.st.reliable ?? '', best?.s?.n ?? '',
    `pooled area (${best?.p}), not a local value; 2020-2024 measures: ${pn}`].map(esc).join(','));
}
writeAtomic(path.join(OUT_DIR, 'coverage-ledger-rural.csv'), lines.join('\n') + '\n');
const summary = { targets: targets.length, shards_scanned: scanned, rows: rows.length, by_level: {}, status_tally: tally };
for (const t of targets) summary.by_level[t.level] = (summary.by_level[t.level] || 0) + 1;
fs.mkdirSync(path.join(ROOT, 'scripts/data-pull/rural/reports'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'scripts/data-pull/rural/reports/ledger-summary.json'), JSON.stringify(summary, null, 1));
console.log(JSON.stringify(summary.by_level), 'rows', rows.length);
const black = Object.entries(tally).filter(([k]) => k.includes('|black|')).sort();
console.log(black.map(([k, v]) => k + ' ' + v).join('\n'));
