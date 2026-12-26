/**
 * census-verify / lib / api.mjs
 * ACS group() pulls and metadata, geography handling, spec resolution and truth computation (API side).
 */
import fs from 'node:fs';
import path from 'node:path';
import { API, censusGet, table, ROOT } from './census-client.mjs';
import { cell, evaluate, sumVars } from './eval.mjs';
import { LETTER_CONCEPT } from './specs.mjs';

const mem = new Map();

export const normLabel = (l) => String(l).replace(/^Estimate!!/, '').replace(/!!/g, '|').replace(/:/g, '').trim();

/** zcta universe: the site's own crosswalk list (587 ZCTAs). */
let _zctas;
export function siteZctas() {
  if (_zctas) return _zctas;
  const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_crosswalk.json'), 'utf8').replace(/^\uFEFF/, ''));
  _zctas = j.filter((r) => r.geography_type === 'zcta').map((r) => r.geography_id).sort();
  return _zctas;
}

/** label map {line: normalizedLabel} for the E variables of a group in a vintage; null if the group is not published. */
export async function groupLabels(year, survey, group) {
  const k = `L|${year}|${survey}|${group}`;
  if (mem.has(k)) return mem.get(k);
  const j = await censusGet(`${API}/${year}/acs/${survey}/groups/${group}.json`);
  let out = null;
  if (j && j.variables) {
    out = {};
    for (const [n, v] of Object.entries(j.variables)) {
      const m = n.match(/_(\d{3})E$/);
      if (m) out[Number(m[1])] = normLabel(v.label);
    }
  }
  mem.set(k, out);
  return out;
}

/** concept string of a group ('SEX BY AGE (BLACK OR AFRICAN AMERICAN ALONE)') or null. */
export async function groupConcept(year, survey, group) {
  const k = `C|${year}|${survey}|${group}`;
  if (mem.has(k)) return mem.get(k);
  const j = await censusGet(`${API}/${year}/acs/${survey}/groups/${group}.json`);
  let c = null;
  if (j && j.variables) {
    const v = Object.values(j.variables).find((x) => x.concept);
    c = v ? v.concept : null;
  }
  mem.set(k, c);
  return c;
}

/** Verify the race-letter concept of table T in a vintage: returns { letter: ok|reason } */
export async function checkLetters(year, survey, tableId) {
  const out = {};
  for (const L of 'ABCDEFGHI') {
    const c = await groupConcept(year, survey, tableId + L);
    out[L] = c === null ? 'unpublished' : LETTER_CONCEPT[L].test(c) ? 'ok' : `concept mismatch: ${c}`;
  }
  return out;
}

export function resolveItems(items, labels) {
  const out = [];
  for (const it of items || []) {
    if (typeof it === 'number') { out.push(it); continue; }
    const rx = new RegExp(it.rx, 'i');
    const hits = Object.entries(labels).filter(([, l]) => rx.test(l)).map(([n]) => Number(n));
    if (!hits.length) return null;
    out.push(...hits);
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

/** Resolve a spec against a vintage's labels. returns concrete spec or null if a selector found nothing. */
export function resolveSpec(spec, labels) {
  const r = { ...spec };
  if (spec.kind === 'count') { r.vars = resolveItems(spec.vars, labels); if (!r.vars) return null; }
  else if (spec.kind === 'median') { r.var = spec.var; }
  else {
    r.num = resolveItems(spec.num, labels); r.den = resolveItems(spec.den, labels);
    r.denMinus = resolveItems(spec.denMinus || [], labels) ?? [];
    if (!r.num || !r.den) return null;
  }
  return r;
}

/** label hint check: hints {line: regex-string} or labelAsserts {line: substring}. returns list of failures. */
export function hintFailures(spec, labels) {
  const bad = [];
  for (const [n, rx] of Object.entries(spec.hints || {})) {
    const l = labels[Number(n)];
    if (l === undefined || !new RegExp(String(rx).replace(/:/g, ''), 'i').test(l)) bad.push(`line ${n}: "${l}" !~ /${rx}/`);
  }
  for (const [n, sub] of Object.entries(spec.labelAsserts || {})) {
    const l = labels[Number(n)];
    if (l === undefined || !l.toLowerCase().includes(String(sub).toLowerCase().replace(/:/g, ''))) bad.push(`line ${n}: "${l}" lacks "${sub}"`);
  }
  return bad;
}

function geoQuery(level, year, zcta) {
  switch (level) {
    case 'state': return 'for=state:31';
    case 'county': return 'for=county:*&in=state:31';
    case 'place': return 'for=place:*&in=state:31';
    case 'tract': return 'for=tract:*&in=state:31&in=county:*';
    case 'zcta': return year <= 2019 ? 'for=zip%20code%20tabulation%20area:*&in=state:31' : `for=zip%20code%20tabulation%20area:${zcta.join(',')}`;
    default: throw new Error('level ' + level);
  }
}
export function geoIdOf(rec, level) {
  switch (level) {
    case 'state': return '31';
    case 'county': return '31' + rec.county;
    case 'place': return '31' + rec.place;
    case 'tract': return '31' + rec.county + rec.tract;
    case 'zcta': return rec['zip code tabulation area'];
  }
}

/**
 * Pull one ACS group for one geography level and vintage.
 * returns { status: 'ok', rows: Map(gid -> { name, vars: {line: {E, M, EA, sentinelE?}} }) } or { status: 'unpublished' }
 */
export async function pullGroup(year, survey, group, level) {
  const k = `G|${year}|${survey}|${group}|${level}`;
  if (mem.has(k)) return mem.get(k);
  const zcta = level === 'zcta' ? siteZctas() : null;
  const url = `${API}/${year}/acs/${survey}?get=NAME,group(${group})&${geoQuery(level, year, zcta)}`;
  const raw = await censusGet(url);
  let res;
  if (!raw) res = { status: 'unpublished' };
  else {
    const rows = new Map();
    for (const rec of table(raw)) {
      const gid = geoIdOf(rec, level);
      const vars = {};
      for (const [kk, v] of Object.entries(rec)) {
        const m = kk.match(/^[A-Z]\d{5}[A-I]?_(\d{3})(EA|E|M)$/);
        if (!m) continue;
        const n = Number(m[1]);
        const o = (vars[n] ??= {});
        if (m[2] === 'EA') { if (v !== null && v !== '') o.EA = String(v); continue; }
        const c = cell(v);
        o[m[2]] = c.v;
        if (c.sentinel) o[m[2] + 'sentinel'] = c.code;
      }
      rows.set(gid, { name: rec.NAME, vars });
    }
    res = { status: 'ok', rows };
  }
  mem.set(k, res);
  return res;
}

/** Drop in-memory caches between big batches. */
export function clearMem() { mem.clear(); }

export { evaluate, sumVars };
