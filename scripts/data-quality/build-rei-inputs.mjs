#!/usr/bin/env node
/**
 * Writes public/data/rei_inputs.json: EXACTLY what feeds the Racial Equity Index (public/data/rei_scores.json), derived
 * from the score file itself and checked against the registry, plus a per-geography confidence tier.
 *
 * Reverse-engineered, then verified on all rows (see `verification` in the output):
 *   indicator IoD_i = 100 * mean_g | RR_g - 1 |          RR_g = value_g / state(or all-race) reference value
 *   domain  IoD_d = mean_i IoD_i
 *   REI           = 100 - mean_d IoD_d                    (unweighted over the domains that HAPPEN to have data)
 * Known limits (surfaced as `confidence`, not hidden): the domain set varies per geography (1-5 domains, not 12);
 * |RR-1| treats a group ABOVE the reference as a disparity too (direction is not applied); a domain with one indicator
 * or fewer than 3 race groups is a thin base; REI is not clamped at 0.
 *   node scripts/data-quality/build-rei-inputs.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './lib.mjs';

const rei = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'rei_scores.json'), 'utf8'));
const reg = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'indicator_registry.json'), 'utf8')).indicators;
const meta = (id) => reg[id] ?? null;
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

const MIN_DOMAINS = 3, MIN_INDICATORS_PER_DOMAIN = 2, MIN_RACES = 3;
const inputs = new Map();
const perGeo = {};
const ver = { geos: rei.length, reiEqualsHundredMinusMeanDomainIoD: 0, domainIoDEqualsMeanIndicatorIoD: 0, indicatorIoDEqualsMeanAbsRR1: 0, domainsWithIndicatorDetail: 0, indicatorsChecked: 0 };
for (const g of rei) {
  const doms = Object.entries(g.domain_scores ?? {});
  if (doms.length && Math.abs(100 - mean(doms.map(([, v]) => v)) - g.rei) <= 0.06) ver.reiEqualsHundredMinusMeanDomainIoD++;
  const domInfo = [];
  for (const [d, o] of Object.entries(g.domains ?? {})) {
    let minRaces = null;
    if (o.indicators?.length) {
      ver.domainsWithIndicatorDetail++;
      if (Math.abs(mean(o.indicators.map((i) => i.iod)) - o.iod) <= 0.06) ver.domainIoDEqualsMeanIndicatorIoD++;
      for (const i of o.indicators) {
        const rrs = Object.values(i.race_rrs ?? {});
        ver.indicatorsChecked++;
        if (rrs.length && Math.abs(100 * mean(rrs.map((r) => Math.abs(r - 1))) - i.iod) <= 0.06) ver.indicatorIoDEqualsMeanAbsRR1++;
        minRaces = minRaces == null ? i.n_races : Math.min(minRaces, i.n_races);
        const k = `${d}|${i.indicator_id}`;
        const m = meta(i.indicator_id);
        const e = inputs.get(k) ?? { domain: d, indicator_id: i.indicator_id, label: m?.label ?? null, unit: m?.unit ?? null, direction: m?.direction ?? null, comparableAcrossRaces: m?.comparableAcrossRaces ?? null, registered: !!m, geographies: 0 };
        e.geographies++;
        inputs.set(k, e);
      }
    }
    domInfo.push({ domain: d, iod: o.iod, n_indicators: o.n_indicators, min_races: minRaces });
  }
  const reasons = [];
  if (doms.length < MIN_DOMAINS) reasons.push(`only ${doms.length} domain(s) (< ${MIN_DOMAINS})`);
  for (const d of domInfo) {
    if (d.n_indicators < MIN_INDICATORS_PER_DOMAIN) reasons.push(`${d.domain}: ${d.n_indicators} indicator(s)`);
    if (d.min_races != null && d.min_races < MIN_RACES) reasons.push(`${d.domain}: only ${d.min_races} race group(s)`);
    if (d.iod === 0 && d.n_indicators < 2) reasons.push(`${d.domain}: IoD 0 from a single indicator (no comparison possible)`);
  }
  perGeo[g.geo_id] = {
    geo_type: g.geo_type, rei: g.rei, n_domains: g.n_domains, domains: domInfo,
    confidence: reasons.length === 0 ? 'ok' : (doms.length < MIN_DOMAINS ? 'insufficient' : 'low'), reasons,
  };
}
const list = [...inputs.values()].sort((a, b) => a.domain.localeCompare(b.domain) || a.indicator_id.localeCompare(b.indicator_id));
const domainsUsed = [...new Set(list.map((i) => i.domain))].sort();
const allDomains = [...new Set(Object.values(reg).map((m) => m.domain))].sort();
const conf = {};
for (const v of Object.values(perGeo)) conf[v.confidence] = (conf[v.confidence] ?? 0) + 1;
const doc = {
  schemaVersion: 1, generatedBy: 'scripts/data-quality/build-rei-inputs.mjs',
  definition: {
    indicatorIoD: '100 * mean over race groups of |RR - 1|, RR = group value / reference (state or all-race) value',
    domainIoD: 'mean of its indicators\' IoD', rei: '100 - mean of domain IoDs, over the domains with data for that geography',
    direction: 'NOT applied: a group above the reference counts as disparity as much as one below',
    scale: 'ratios are unit-free, so mixing percent/dollar/rate indicators is safe only if each is comparable (flag below)',
    thresholds: { MIN_DOMAINS, MIN_INDICATORS_PER_DOMAIN, MIN_RACES },
  },
  domainsUsed, domainsRegisteredInData: allDomains,
  note: `The page copy that says "12 domains" is wrong: REI uses ${domainsUsed.length} domain(s) overall (${domainsUsed.join(', ')}) and each geography has 1-5.`,
  verification: ver,
  confidenceCounts: conf,
  inputsNotComparableOrUnregistered: list.filter((i) => !i.registered || i.comparableAcrossRaces === false).map((i) => `${i.domain}/${i.indicator_id}`),
  inputs: list,
  perGeo,
};
fs.writeFileSync(path.join(DATA_DIR, 'rei_inputs.json'), JSON.stringify(doc) + '\n');
console.log(JSON.stringify({ verification: ver, confidenceCounts: conf, domainsUsed, inputs: list.length, notComparable: doc.inputsNotComparableOrUnregistered.length }, null, 1));
