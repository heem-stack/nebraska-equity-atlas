#!/usr/bin/env node
// USDA Rural Development program dollars by Nebraska county of performance, federal fiscal years 2010-2025, from the open USAspending API
// (https://api.usaspending.gov, no key, no agreement). Sub-agencies: Rural Housing Service, Rural Utilities Service, Rural Business Cooperative Service.
// Award classes: grants (assistance types 02-05) and loans (07, 08). Amounts are USAspending 'amount' per spending_by_category/county (transaction level:
// obligations; for loans the loan face value as USAspending reports it) -- verified against an independent spending_by_award sum in 05-verify-sources.mjs.
// Writes ONLY public/data/geo_indicators_rural_usaspending_rd_county_2010_2025.json. Counties with no recorded award in a cell have NO row (not zero).
// These are dollars for all people (race 'all'): the federal data carry no race of recipient.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT, RAW, redact } from '../lib/fetch.mjs';

const AGENCIES = [['rhs', 'Rural Housing Service'], ['rus', 'Rural Utilities Service'], ['rbcs', 'Rural Business Cooperative Service']];
const CLASSES = [['grants', ['02', '03', '04', '05']], ['loans', ['07', '08']]];
const FYS = Array.from({ length: 16 }, (_, i) => 2010 + i);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function postCached(url, body, tag) {
  const f = path.join(RAW, 'usas_' + crypto.createHash('sha1').update(url + JSON.stringify(body)).digest('hex').slice(0, 20) + '.json');
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  for (let i = 0; i < 5; i++) {
    await sleep(280);
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'NebraskaEquityAtlas-research' }, body: JSON.stringify(body) });
    if (res.status === 429 || res.status >= 500) { await sleep(1500 * 2 ** i); continue; }
    if (!res.ok) throw new Error(`HTTP ${res.status} ${redact(url)} ${tag ?? ''}`);
    const j = await res.json(); fs.writeFileSync(f, JSON.stringify(j)); return j;
  }
  throw new Error('retries exhausted ' + url);
}
const xw = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/geo_crosswalk.json'), 'utf8'));
const cname = Object.fromEntries(xw.filter((e) => e.geography_type === 'county').map((e) => [e.geography_id, e.name.replace(/, NE$/, '')]));
const rows = [];
for (const [akey, aname] of AGENCIES) for (const [ckey, codes] of CLASSES) for (const fy of FYS) {
  const body = { filters: { time_period: [{ start_date: `${fy - 1}-10-01`, end_date: `${fy}-09-30` }], award_type_codes: codes,
    agencies: [{ type: 'awarding', tier: 'subtier', name: aname, toptier_name: 'Department of Agriculture' }], place_of_performance_locations: [{ country: 'USA', state: 'NE' }] },
    category: 'county', limit: 100, page: 1 };
  const j = await postCached('https://api.usaspending.gov/api/v2/search/spending_by_category/county/', body, `${akey}/${ckey}/${fy}`);
  if (j.page_metadata?.hasNext) throw new Error('more than one page for ' + akey + ckey + fy);
  for (const r of j.results) {
    if (!r.code) continue; const gid = '31' + r.code;
    if (!cname[gid]) continue;
    rows.push({ indicator_id: `rural_usaspending_${akey}_${ckey}`, indicator: `USDA ${aname} ${ckey} awarded in the county (federal fiscal year, dollars)`, domain: 'economics', race_group: 'all', raceth_label: 'All',
      value: Math.round(r.amount * 100) / 100, year: fy, unit: 'usd', suppressed: false, source: 'USAspending.gov (USDA Rural Development sub-agency awards by county of performance)',
      geography_level: 'county', geography_id: gid, geography_name: cname[gid] });
  }
  console.log(akey, ckey, fy, j.results.length);
}
rows.sort((a, b) => a.indicator_id.localeCompare(b.indicator_id) || a.year - b.year || a.geography_id.localeCompare(b.geography_id));
fs.writeFileSync(path.join(ROOT, 'public/data/geo_indicators_rural_usaspending_rd_county_2010_2025.json'), JSON.stringify(rows));
console.log('rows', rows.length);
