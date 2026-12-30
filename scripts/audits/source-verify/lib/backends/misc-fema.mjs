// source-verify / lib / backends / misc-fema.mjs   (Wave 2B: FEMA OpenFEMA, Nebraska)
// Re-derives the served OpenFEMA cells from the keyless OpenFEMA REST API (https://www.fema.gov/api/open/<version>/<entity>), independently of the pull generator
// (scripts/data-pull/environment/pull_fema_openfema.py) and of its raw-response cache. Documented rules (OpenFEMA data dictionaries, the registry definitions):
//   * DisasterDeclarationsSummaries v2: one row per declared area. A county designation is a row with a county code other than '000'; only major disaster (DR) and emergency (EM)
//     declarations count (fire management FM declarations do not); a declaration (femaDeclarationString) counts once per county and year; year = declaration year.
//     Incident-type groups of the registry definitions: flood = Flood + Dam/Levee Break; storm = Severe Storm + Severe Storm(s) + Tornado; winter = Snowstorm + Severe Ice Storm + Winter Storm.
//   * NfipClaims v3: one row per claim; county = countyCode (5-digit FIPS), ZIP = first 5 of reportedZipCode, tract = first 11 of censusGeoid (a block-group GEOID);
//     year = yearOfLoss; payments = netBuildingPaymentAmount + netContentsPaymentAmount + netIccPaymentAmount; a claim with no value in a field adds 0.
//   * NfipResidentialPenetrationRates v1 (state 'NEBRASKA'): share = resContractsInForce / totalResStructures (SFHA variant: ...Sfha fields).
//   * IndividualAssistanceAggregateData v1 (damagedState 'NE'): county = fips, ZIP = damagedZipCode, tract = first 11 of censusGeoid; year = declaration year of the disaster
//     (from DisasterDeclarationsSummaries); registrations = sum of registrations, approved = sum of ihpAmount.
import crypto from 'node:crypto';
import { cachedGet } from '../cache.mjs';

export const SYSTEM = 'fema-noaa';
export const FEMA_ID_RX = /^nea_env_(fema_declarations_|fema_ia_|nfip_)/;
const B = 'https://www.fema.gov/api/open';
const GROUP = { Flood: 'flood', 'Dam/Levee Break': 'flood', 'Severe Storm': 'storm', 'Severe Storm(s)': 'storm', Tornado: 'storm', Snowstorm: 'winter', 'Severe Ice Storm': 'winter', 'Winter Storm': 'winter' };
const num = (x) => { const n = Number(x); return Number.isFinite(n) ? n : 0; };

const sha = (o) => crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex');

export function makeFema({ rec, log }) {
  const prov = { pages: 0, entities: {} };
  /** every record of an entity (paged, cached page by page; the cached body keeps only the fields this backend reads) */
  async function fetchAll(ep, ver, filter, select, slim, page = 1000) {
    const out = []; let count = null; let rundate = null;
    for (let skip = 0; ; skip += page) {
      const q = [`$filter=${encodeURIComponent(filter)}`, `$top=${page}`, `$skip=${skip}`, '$orderby=id', '$inlinecount=allpages'];
      if (select) q.push(`$select=${select}`);
      const url = `${B}/${ver}/${ep}?${q.join('&')}`;
      const r = await cachedGet({
        source: 'openfema', vintage: `${ep}-${ver}`, url, parse: 'json', gapMs: 600,
        scrub: (b) => { if (!b || !b.metadata || !Array.isArray(b[ep])) throw new Error('unexpected OpenFEMA body'); return { count: b.metadata.count, rundate: b.metadata.rundate, body_sha256: sha(b[ep]), records: b[ep].map(slim) }; },
      });
      if (r.status === 'missing') return { status: 'missing' };
      if (r.status === 'blocked') return { status: 'blocked' };
      if (r.status !== 'ok') return { status: 'nf' };
      rec.noteOrigin(SYSTEM, `OpenFEMA ${ep} ${ver}`, ep, r.fetched_at, r.from);
      prov.pages++; count = r.body.count; rundate = r.body.rundate;
      out.push(...r.body.records);
      if (r.body.records.length < page) break;
    }
    prov.entities[`${ep} ${ver}`] = { records: out.length, reported_count: count, rundate };
    return { status: 'ok', records: out, count };
  }

  let declP = null, claimsP = null, penP = null, iaP = null;
  const decl = () => (declP ??= fetchAll('DisasterDeclarationsSummaries', 'v2', "state eq 'NE'", null, (r) => ({ d: r.femaDeclarationString, t: r.declarationType, dt: r.declarationDate, it: r.incidentType, c: r.fipsCountyCode, n: r.disasterNumber })));
  const claims = () => (claimsP ??= fetchAll('NfipClaims', 'v3', "state eq 'NE'", 'id,yearOfLoss,countyCode,reportedZipCode,censusGeoid,netBuildingPaymentAmount,netContentsPaymentAmount,netIccPaymentAmount',
    (r) => ({ y: r.yearOfLoss, c: r.countyCode, z: r.reportedZipCode, g: r.censusGeoid, b: r.netBuildingPaymentAmount, o: r.netContentsPaymentAmount, i: r.netIccPaymentAmount })));
  const pen = () => (penP ??= fetchAll('NfipResidentialPenetrationRates', 'v1', "state eq 'NEBRASKA'", null, (r) => ({ f: r.fipsCode, t: r.totalResStructures, c: r.resContractsInForce, ts: r.totalResStructuresSfha, cs: r.resContractsInForceSfha, a: r.asOfDate })));
  const ia = () => (iaP ??= fetchAll('IndividualAssistanceAggregateData', 'v1', "damagedState eq 'NE'", 'id,disasterNumber,fips,censusGeoid,damagedZipCode,registrations,ihpAmount,ihpEligible,haAmount,onaAmount',
    (r) => ({ n: r.disasterNumber, f: r.fips, g: r.censusGeoid, z: r.damagedZipCode, r: r.registrations, a: r.ihpAmount })));

  const memo = {};
  /** declarations: Map(`gid|year|group`) -> Set(declaration strings) */
  async function declIndex() {
    if (memo.decl) return memo.decl;
    const d = await decl(); if (d.status !== 'ok') return (memo.decl = d);
    const m = new Map();
    for (const r of d.records) {
      if (r.c === '000' || r.c == null || (r.t !== 'DR' && r.t !== 'EM')) continue;
      const gid = '31' + r.c; const y = Number(String(r.dt).slice(0, 4));
      const grp = GROUP[r.it] || 'other';
      for (const g of ['all', grp]) { const k = `${gid}|${y}|${g}`; (m.get(k) ?? m.set(k, new Set()).get(k)).add(r.d); }
    }
    return (memo.decl = { status: 'ok', m });
  }
  async function claimIndex() {
    if (memo.claims) return memo.claims;
    const c = await claims(); if (c.status !== 'ok') return (memo.claims = c);
    const m = { county: new Map(), zcta: new Map(), tract: new Map() };
    const add = (mm, k, paid) => { const a = mm.get(k) ?? mm.set(k, [0, 0]).get(k); a[0]++; a[1] += paid; };
    for (const r of c.records) {
      if (!r.y) continue;
      const paid = num(r.b) + num(r.o) + num(r.i);
      if (r.c) add(m.county, `${r.c}|${r.y}`, paid);
      const z = String(r.z || '').slice(0, 5); if (z) add(m.zcta, `${z}|${r.y}`, paid);
      const g = String(r.g || '').slice(0, 11); if (g.length === 11) add(m.tract, `${g}|${r.y}`, paid);
    }
    return (memo.claims = { status: 'ok', m });
  }
  async function iaIndex() {
    if (memo.ia) return memo.ia;
    const [d, a] = [await decl(), await ia()];
    if (d.status !== 'ok') return (memo.ia = d); if (a.status !== 'ok') return (memo.ia = a);
    const year = new Map(); for (const r of d.records) if (!year.has(r.n)) year.set(r.n, Number(String(r.dt).slice(0, 4)));
    const m = { county: new Map(), zcta: new Map(), tract: new Map() };
    const add = (mm, k, reg, amt) => { const x = mm.get(k) ?? mm.set(k, [0, 0]).get(k); x[0] += reg; x[1] += amt; };
    for (const r of a.records) {
      const y = year.get(r.n); if (y === undefined) continue;
      if (r.f) add(m.county, `${r.f}|${y}`, num(r.r), num(r.a));
      const z = String(r.z || '').slice(0, 5); if (z) add(m.zcta, `${z}|${y}`, num(r.r), num(r.a));
      const g = String(r.g || '').slice(0, 11); if (g.length === 11) add(m.tract, `${g}|${y}`, num(r.r), num(r.a));
    }
    return (memo.ia = { status: 'ok', m });
  }
  async function penIndex() {
    if (memo.pen) return memo.pen;
    const p = await pen(); if (p.status !== 'ok') return (memo.pen = p);
    const m = new Map(); for (const r of p.records) m.set('31' + String(r.f).padStart(5, '0').slice(2), r);
    return (memo.pen = { status: 'ok', m });
  }
  return { declIndex, claimIndex, iaIndex, penIndex, prov };
}

const bad = (s) => (s.status === 'missing' ? { unver: 'cache_miss_offline' } : s.status === 'blocked' ? { unver: 'source_blocked' } : { unver: 'origin_not_published' });

/** one served OpenFEMA cell -> { origin, request, why } | { unver } */
export async function deriveFemaCell({ r, src }) {
  let m;
  if ((m = /^nea_env_fema_declarations_(all|flood|storm|winter)$/.exec(r.id))) {
    if (r.level !== 'county') return { unver: 'no_origin_rule_for_cell' };
    const x = await src.declIndex(); if (x.status !== 'ok') return bad(x);
    const n = (x.m.get(`${r.gid}|${r.year}|${m[1]}`) || new Set()).size;
    return { origin: { found: true, value: n, directlyPublished: false, transform: 'count_distinct_declarations', suppressByRule: null }, request: `OpenFEMA DisasterDeclarationsSummaries v2 state NE: distinct DR/EM declarations, county ${r.gid}, year ${r.year}, group ${m[1]}` };
  }
  if ((m = /^nea_env_nfip_(claims|paid)$/.exec(r.id))) {
    const x = await src.claimIndex(); if (x.status !== 'ok') return bad(x);
    const a = x.m[r.level]?.get(`${r.gid}|${r.year}`);
    const request = `OpenFEMA NfipClaims v3 state NE: ${r.level} ${r.gid}, year of loss ${r.year}`;
    if (!a) return { origin: { found: false, value: null }, request, why: 'no_claims_in_origin' };
    return { origin: { found: true, value: m[1] === 'claims' ? a[0] : Math.round(a[1] * 100) / 100, directlyPublished: false, transform: m[1] === 'claims' ? 'count_of_claims' : 'sum_of_net_payments', suppressByRule: null }, request };
  }
  if ((m = /^nea_env_nfip_penetration(_sfha)?$/.exec(r.id))) {
    if (r.level !== 'county') return { unver: 'no_origin_rule_for_cell' };
    const x = await src.penIndex(); if (x.status !== 'ok') return bad(x);
    const row = x.m.get(r.gid); const request = `OpenFEMA NfipResidentialPenetrationRates v1 NEBRASKA: county ${r.gid}`;
    if (!row) return { origin: { found: false, value: null }, request, why: 'county_not_in_origin' };
    const [c, t] = m[1] ? [row.cs, row.ts] : [row.c, row.t];
    if (!t || c == null) return { origin: { found: false, value: null }, request, why: 'no_denominator_or_numerator' };
    return { origin: { found: true, value: c / t, directlyPublished: false, transform: 'share_contracts_over_structures', suppressByRule: null }, request };
  }
  if ((m = /^nea_env_fema_ia_(registrations|approved)$/.exec(r.id))) {
    const x = await src.iaIndex(); if (x.status !== 'ok') return bad(x);
    const a = x.m[r.level]?.get(`${r.gid}|${r.year}`);
    const request = `OpenFEMA IndividualAssistanceAggregateData v1 damagedState NE: ${r.level} ${r.gid}, declaration year ${r.year}`;
    if (!a) return { origin: { found: false, value: null }, request, why: 'no_ia_records_in_origin' };
    return { origin: { found: true, value: m[1] === 'registrations' ? a[0] : Math.round(a[1] * 100) / 100, directlyPublished: false, transform: m[1] === 'registrations' ? 'sum_of_registrations' : 'sum_of_ihp_amount', suppressByRule: null }, request };
  }
  return { unver: 'no_origin_rule_for_cell' };
}
