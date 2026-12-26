#!/usr/bin/env node
/**
 * Regenerates public/data/rei_scores.json and public/data/county_equity_index.json from public/data/rei_inputs.json
 * (itself rebuilt from the current indicator files by build-rei-inputs.mjs). Nothing is read from outside the repo.
 *
 *   node scripts/data-quality/build-rei-inputs.mjs && node scripts/data-quality/build-rei-scores.mjs
 *
 * Method and every threshold: scripts/data-quality/rei-method.mjs (header comment). Field contract of rei_scores.json:
 *   rei            0-100, 100 = every group at or better than White on every indicator; null when NOT RATED
 *   status         'rated' | 'not_rated' (with `reason`); a not-rated geography has no rank and no tier
 *   domain_scores  parity per domain (0-100, higher = more equitable), rated geographies only
 *   group_parity   mean parity per comparison group (0-100); `race_disparity` is a deprecated alias of the SAME numbers (v1 stored a
 *                  different quantity under that name)
 *   rank           1 = highest REI among rated geographies of the same geo_type scored on the identical domain set (`rank_of`, `rank_peer`)
 *   rei_range      95% bootstrap range over indicator composition (not sampling error)
 */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './lib.mjs';
import { cost } from './rei-build-util.mjs';
import { METHOD_VERSION, COMPARISON_RACES, MIN_DOMAINS, MIN_INDICATORS, MIN_GROUPS, MIN_DENOMINATOR, scoreGeo, scoreCell, bootstrapRange, confidenceOf, competitionRanks, tierOf, disadvantageRR, r2, writeFileRetry, blackWhiteGap, requireDenominatorFor } from './rei-method.mjs';

const MIN_PEERS_FOR_RANK = 5;
const median = (a) => { const s = [...a].sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };

/**
 * For a place with no composite score: the individual Black-vs-White gaps that DO pass the reliability rules (worst first, at most 12), how many Black values were
 * present but unusable, and the plain-language cause of the missing composite.
 */
export function notRatedDetail(g, meta, opts) {
  const gaps = []; let unreliable = 0; const why = { noN: 0, small: 0, other: 0 };
  for (const [ind, cell] of Object.entries(g.cells)) {
    const m = meta[ind]; if (!m) continue;
    const s = scoreCell(cell, m.direction, opts);
    for (const reason of [s.ok ? null : s.reason, ...Object.values(s.dropped ?? {})]) { if (!reason) continue; if (/no published denominator|no published population/.test(reason)) why.noN++; else if (/suppressed|below/.test(reason)) why.small++; else why.other++; }
    if (!cell.groups?.black) continue;
    const b = blackWhiteGap(cell, m.direction, opts);
    if (b.ok && Number.isFinite(b.rr)) gaps.push({ indicator_id: ind, label: m.label, unit: m.unit, domain: m.domain, year: cell.year, white: b.white, black: b.black, rr: r2(b.rr), n_black: b.n_black, n_white: b.n_white });
    else unreliable++;
  }
  gaps.sort((a, b) => b.rr - a.rr || a.indicator_id.localeCompare(b.indicator_id));
  // machine-readable cause; lib/rei-tier.ts notRatedSentence() turns it into the sentence the page shows (keeps the file small)
  const cause = why.noN >= why.small && why.noN > 0 ? 'no_denominator' : why.small > 0 ? 'small_or_suppressed' : 'few_groups';
  return { gaps: gaps.slice(0, 12), unreliable, cause };
}

/** Pure: rei_inputs document -> { scores: [...], countyIndex: {...} }. Exported for the tests. */
export function buildScores(inputs) {
  const meta = inputs.indicators;
  const policy = inputs.definition?.denominatorPolicy ?? 'strict'; // the policy the INPUTS were built under; scores always follow it
  const rows = [];
  for (const [id, g] of Object.entries(inputs.geos)) {
    const opts = { requireDenominator: requireDenominatorFor(g.type, policy) };
    const res = scoreGeo(g.cells, meta, opts);
    // share of valid group values whose source gave no denominator
    let nGroups = 0, nUnknown = 0; const rrs = [];
    for (const [ind, cell] of Object.entries(g.cells)) {
      const m = meta[ind]; const s = m ? scoreCell(cell, m.direction, opts) : { ok: false };
      if (!s.ok) continue;
      for (const r of Object.keys(s.groups)) {
        nGroups++; if (cell.groups[r].n == null) nUnknown++;
        const rr = disadvantageRR(cell.groups[r].v, cell.ref.v, m.direction);
        if (rr != null && Number.isFinite(rr)) rrs.push(rr);
      }
    }
    rows.push({ id, g, res, opts, unknownN: nGroups ? nUnknown / nGroups : 1, medianRR: median(rrs) });
  }
  // ranks inside peer groups
  const peers = new Map();
  for (const r of rows) if (r.res.rated) { const k = `${r.g.type}|${r.res.domain_names.join('+')}`; (peers.get(k) ?? peers.set(k, []).get(k)).push(r); }
  const rankOf = new Map();
  for (const [k, list] of peers) {
    if (list.length < MIN_PEERS_FOR_RANK) continue;
    const ranks = competitionRanks(list.map((r) => ({ id: r.id, score: r.res.rei })));
    for (const r of list) rankOf.set(r.id, { rank: ranks.get(r.id), of: list.length, peer: k.split('|')[1].split('+').join(', ') });
  }

  const scores = rows.map(({ id, g, res, unknownN, medianRR, opts }) => {
    const base = { geo_id: id, geo_type: g.type, name: g.name, method_version: METHOD_VERSION, denominator_policy: policy };
    const notes = res.notes.slice(0, 25); // indicators that were dropped for this place and why (kept for rated places only: the file is fetched by the Results page)
    if (!res.rated) {
      const { gaps, unreliable, cause } = notRatedDetail(g, meta, opts);
      const row = { ...base, status: 'not_rated', rei: null, reason: res.reason, cause, gaps, gaps_unreliable: unreliable, tier: null, rank: null, rank_of: null, rank_peer: null, rei_range: null, confidence: null, confidence_reasons: [], median_rr: null, n_domains: res.n_domains, n_domains_live: res.n_domains, domain_scores: {}, partial_domain_scores: Object.fromEntries(res.domain_names.map((d) => [d, r2(res.domains[d].parity)])), group_parity: {}, race_disparity: {}, domains: {}, detail_available: Object.keys(g.cells).length > 0 };
      // places and ZIP codes are many (about 1,200): their not-rated rows keep only what the page needs, the file is fetched by the Results page
      if (g.type === 'place' || g.type === 'zcta') { const { geo_id, geo_type, name, method_version, denominator_policy, status, rei, reason, cause, gaps, gaps_unreliable, tier, rank, rank_of, n_domains } = row; return { geo_id, geo_type, name, method_version, denominator_policy, status, rei, reason, cause, gaps, gaps_unreliable, tier, rank, rank_of, n_domains, domain_scores: {} }; }
      return row;
    }
    const range = bootstrapRange(res);
    const conf = confidenceOf(res, range, unknownN);
    const domains = {};
    const domainScores = {};
    for (const d of res.domain_names) {
      const dd = res.domains[d]; domainScores[d] = r2(dd.parity);
      domains[d] = {
        parity: r2(dd.parity), iod: r2(100 - dd.parity), n_indicators: dd.indicators.length,
        indicators: dd.indicators.map((i) => ({ indicator_id: i.id, year: i.year, parity: r2(i.parity), iod: r2(100 - i.parity), race_parity: Object.fromEntries(Object.entries(i.groups).map(([r, p]) => [r, r2(p)])), n_races: Object.keys(i.groups).length })).sort((a, b) => a.indicator_id.localeCompare(b.indicator_id)),
      };
    }
    const gp = Object.fromEntries(COMPARISON_RACES.filter((r) => res.group_parity[r] != null).map((r) => [r, r2(res.group_parity[r])]));
    const rk = rankOf.get(id);
    const rei = r2(res.rei);
    return {
      ...base, status: 'rated', rei, rei_range: [r2(range.lo), r2(range.hi)], tier: tierOf(rei, domainScores), confidence: conf.level, confidence_reasons: conf.reasons,
      reason: null, rank: rk?.rank ?? null, rank_of: rk?.of ?? null, rank_peer: rk?.peer ?? null,
      n_domains: res.n_domains, n_domains_live: res.n_domains, domain_scores: domainScores, group_parity: gp, race_disparity: gp, domains, median_rr: medianRR == null ? null : r2(medianRR),
      detail_available: true, notes,
    };
  });
  const order = { state: 0, county: 1, place: 2, city: 3, zcta: 4 };
  scores.sort((a, b) => order[a.geo_type] - order[b.geo_type] || a.geo_id.localeCompare(b.geo_id));

  // county_equity_index.json: the Legislation map and the county pages show the DISPARITY index (higher = larger gap) and the median rate ratio.
  const countyIndex = {};
  for (const s of scores) {
    if (s.geo_type !== 'county') continue;
    countyIndex[s.geo_id] = { score: s.status === 'rated' ? Math.max(1, Math.min(100, Math.round(100 - s.rei))) : null, median_rr: s.status === 'rated' ? s.median_rr : null, name: s.name, ...(s.status === 'rated' ? {} : { reason: s.reason }) };
  }
  return { scores, countyIndex };
}

async function main() {
  const t0 = Date.now();
  const inDir = process.env.REI_IN_DIR ?? DATA_DIR;
  const outDir = process.env.REI_OUT_DIR ?? DATA_DIR;
  const inputs = JSON.parse(fs.readFileSync(path.join(inDir, 'rei_inputs.json'), 'utf8'));
  const { scores, countyIndex } = buildScores(inputs);
  fs.mkdirSync(outDir, { recursive: true });
  await writeFileRetry(fs, path.join(outDir, 'rei_scores.json'), JSON.stringify(scores) + '\n');
  await writeFileRetry(fs, path.join(outDir, 'county_equity_index.json'), JSON.stringify(countyIndex) + '\n');
  const by = {};
  for (const s of scores) { const k = `${s.geo_type}:${s.status}`; by[k] = (by[k] ?? 0) + 1; }
  const st = scores.find((s) => s.geo_id === '31');
  console.log(JSON.stringify({ cost: cost('rei_scores', t0), geos: scores.length, byTypeStatus: by, minimums: { MIN_DOMAINS, MIN_INDICATORS, MIN_GROUPS }, state: { rei: st.rei, tier: st.tier, domains: st.domain_scores } }, null, 1));
}

if (process.argv[1]?.endsWith('build-rei-scores.mjs')) main();
