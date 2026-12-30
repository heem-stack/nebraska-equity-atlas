// source-verify / lib / backends / sba-scan.mjs   (Wave 2B: SBA FOIA loan files, the scan of the ORIGINAL files)
// Reads the ORIGINAL publisher files (data.sba.gov: 7(a)/504 FOIA csv, PPP FOIA csv, COVID-19 EIDL zip of DATA Act csv members) as DATA only (never executed, never imported),
// keeps the Nebraska-borrower rows with the few columns the served series use (no borrower name, no street address), and records the fingerprint (size + sha256) of every file
// in the compact cache `w2b-sba/ne-rows.json`, so an offline rerun never rescans the multi-GB originals. Independent of the project's staging code
// (scripts/data-pull/econ_dev/credit/*.py and its .cache/.../sba_ne dumps are NOT read).
//
// csv rules (same as any RFC-4180 reader that treats a quote inside an unquoted field as a literal): a field starts quoted only when its first character is a quote;
// a record whose quotes are still open at the end of a physical line continues on the next line; a record whose field count differs from the header is "malformed"
// and is skipped (counted, and counted separately when it looks like a Nebraska record).
import fs from 'node:fs';
import readline from 'node:readline';
import { zipIndex, zipStream } from './wave2b-common.mjs';

/** one csv record -> { fields, open } ; open = the record ended inside an unterminated quoted field (continue on the next physical line) */
export function parseRecord(s) {
  const out = []; let i = 0; const n = s.length;
  if (n === 0) return { fields: [''], open: false };
  for (;;) {
    if (i < n && s.charCodeAt(i) === 34) {                       // quoted field
      let cur = ''; i++; let closed = false;
      while (i < n) {
        const j = s.indexOf('"', i);
        if (j < 0) { cur += s.slice(i); i = n; break; }
        cur += s.slice(i, j);
        if (s.charCodeAt(j + 1) === 34) { cur += '"'; i = j + 2; continue; }
        i = j + 1; closed = true; break;
      }
      if (!closed) { out.push(cur); return { fields: out, open: true }; }
      const k = s.indexOf(',', i);                               // text after the closing quote (rare) is appended, as csv readers do
      if (k < 0) { out.push(cur + s.slice(i)); return { fields: out, open: false }; }
      out.push(cur + s.slice(i, k)); i = k + 1;
    } else {
      const k = s.indexOf(',', i);
      if (k < 0) { out.push(s.slice(i)); return { fields: out, open: false }; }
      out.push(s.slice(i, k)); i = k + 1;
    }
    if (i === n) { out.push(''); return { fields: out, open: false }; }
  }
}

const NE_TOKEN = /(^|[,"])\s*ne\s*([,"]|$)/i;

/** async iterator of csv records of a readable stream (physical lines joined while a quote is open). `prefilter(line)` false = the record is skipped unparsed (still counted) */
export async function* records(stream, { prefilter = null } = {}) {
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let pending = null;
  for await (const line of rl) {
    if (pending !== null) {
      const text = pending + '\n' + line; const p = parseRecord(text);
      if (p.open) { pending = text; continue; }
      pending = null; yield { fields: p.fields, line: text, parsed: true }; continue;
    }
    if (prefilter && !prefilter(line)) {
      // a skipped line could open a multi-line record; a cheap guard: an odd number of quote characters means a quoted field may continue
      let q = 0; for (let k = line.indexOf('"'); k >= 0; k = line.indexOf('"', k + 1)) q++;
      if (q % 2 === 0) { yield { fields: null, line, parsed: false }; continue; }
    }
    const p = parseRecord(line);
    if (p.open) { pending = line; continue; }
    yield { fields: p.fields, line, parsed: true };
  }
  if (pending !== null) { const p = parseRecord(pending); yield { fields: p.fields, line: pending, parsed: true, truncated: true }; }
}

const num = (x) => { const s = String(x ?? '').trim(); if (s === '') return 0; const v = Number(s); return Number.isFinite(v) ? v : 0; };

/** FOIA 7(a) / 504 csv -> { header, total, malformed, ne_malformed, rows } (rows: borrower state NE only) */
export async function scanFoia(stream) {
  let hdr = null, ix = null; const res = { total: 0, malformed: 0, ne_malformed: 0, rows: [], programs: {}, blank_state: 0 };
  const need = ['Program', 'BorrCity', 'BorrState', 'BorrZip', 'GrossApproval', 'ApprovalFY', 'ProjectCounty', 'ProjectState', 'JobsSupported'];
  for await (const rc of records(stream, { prefilter: (l) => NE_TOKEN.test(l) || l.startsWith('"AsOfDate"') })) {
    if (hdr === null) { hdr = rc.fields; ix = Object.fromEntries(hdr.map((c, i) => [c.trim(), i])); for (const c of need) if (!(c in ix)) throw new Error('SBA FOIA header lacks ' + c); res.header = hdr; continue; }
    res.total++;
    if (!rc.parsed) continue;                                  // no NE token anywhere on the line: not a Nebraska record
    const f = rc.fields;
    if (f.length !== hdr.length) { res.malformed++; if (NE_TOKEN.test(rc.line)) res.ne_malformed++; continue; }
    const st = f[ix.BorrState].trim().toUpperCase();
    if (st === '') res.blank_state++;
    if (st !== 'NE') continue;
    const prog = f[ix.Program].trim().toUpperCase(); res.programs[prog] = (res.programs[prog] || 0) + 1;
    res.rows.push({ prog, fy: f[ix.ApprovalFY].trim(), city: f[ix.BorrCity], zip: f[ix.BorrZip], county: f[ix.ProjectCounty], pstate: f[ix.ProjectState].trim().toUpperCase(),
      gross: num(f[ix.GrossApproval]), guar: 'SBAGuaranteedApproval' in ix ? num(f[ix.SBAGuaranteedApproval]) : 0, third: 'ThirdPartyDollars' in ix ? num(f[ix.ThirdPartyDollars]) : 0, jobs: num(f[ix.JobsSupported]),
      loc: f[ix.LocationID] });
  }
  return res;
}

/** PPP FOIA csv -> same shape (rows: borrower state NE only) */
export async function scanPpp(stream) {
  let hdr = null, ix = null; const res = { total: 0, malformed: 0, ne_malformed: 0, rows: [], blank_state: 0 };
  const need = ['LoanNumber', 'DateApproved', 'BorrowerCity', 'BorrowerState', 'BorrowerZip', 'InitialApprovalAmount', 'ProjectCountyName', 'ProjectState', 'JobsReported', 'Race', 'Ethnicity'];
  for await (const rc of records(stream, { prefilter: (l) => NE_TOKEN.test(l) || l.startsWith('LoanNumber,') })) {
    if (hdr === null) { hdr = rc.fields; ix = Object.fromEntries(hdr.map((c, i) => [c.trim(), i])); for (const c of need) if (!(c in ix)) throw new Error('PPP header lacks ' + c); res.header = hdr; continue; }
    res.total++;
    if (!rc.parsed) continue;
    const f = rc.fields;
    if (f.length !== hdr.length) { res.malformed++; if (NE_TOKEN.test(rc.line)) res.ne_malformed++; continue; }
    const st = f[ix.BorrowerState].trim().toUpperCase();
    if (st === '') res.blank_state++;
    if (st !== 'NE') continue;
    res.rows.push({ no: f[ix.LoanNumber], date: f[ix.DateApproved].trim(), city: f[ix.BorrowerCity], zip: f[ix.BorrowerZip], county: f[ix.ProjectCountyName], pstate: f[ix.ProjectState].trim().toUpperCase(),
      amt: num(f[ix.InitialApprovalAmount]), jobs: num(f[ix.JobsReported]), race: f[ix.Race].trim(), eth: f[ix.Ethnicity].trim() });
  }
  return res;
}

/** EIDL DATA Act member csv -> rows whose recipient state is NE or whose primary place of performance is NE (all actions are kept: the loan net is the sum over its actions) */
export async function scanEidl(stream) {
  let hdr = null, ix = null; const res = { total: 0, malformed: 0, ne_malformed: 0, rows: [] };
  const need = ['ACTIONTYPE', 'ACTIONDATE', 'FAIN', 'LEGALENTITYCITYNAME', 'LEGALENTITYSTATECD', 'LEGALENTITYZIP5', 'PRIMPLACEOFPERFORMANCECD', 'FACEVALUEOFDIRECTLOANORLOANGUARANTEE', 'CORRECTIONLATEDELETEIND'];
  for await (const rc of records(stream, { prefilter: (l) => /NE\*\*/i.test(l) || NE_TOKEN.test(l) || l.startsWith('ACTIONTYPE,') })) {
    if (hdr === null) { hdr = rc.fields; ix = Object.fromEntries(hdr.map((c, i) => [c.trim(), i])); for (const c of need) if (!(c in ix)) throw new Error('EIDL header lacks ' + c); res.header = hdr; continue; }
    res.total++;
    if (!rc.parsed) continue;
    const f = rc.fields;
    if (f.length !== hdr.length) { res.malformed++; if (NE_TOKEN.test(rc.line) || /NE\*\*/i.test(rc.line)) res.ne_malformed++; continue; }
    const st = f[ix.LEGALENTITYSTATECD].trim().toUpperCase(), pop = f[ix.PRIMPLACEOFPERFORMANCECD].trim().toUpperCase();
    if (st !== 'NE' && !pop.startsWith('NE')) continue;
    res.rows.push({ fain: f[ix.FAIN], type: f[ix.ACTIONTYPE].trim(), date: f[ix.ACTIONDATE].trim(), city: f[ix.LEGALENTITYCITYNAME], st, zip5: f[ix.LEGALENTITYZIP5].trim(), pop,
      face: num(f[ix.FACEVALUEOFDIRECTLOANORLOANGUARANTEE]), corr: f[ix.CORRECTIONLATEDELETEIND].trim() });
  }
  return res;
}

/** member names of the EIDL zip that are DATA Act loan csv files */
export const eidlMembers = (idx) => [...idx.entries.keys()].filter((n) => /\.csv$/i.test(n)).sort();

/**
 * the whole scan: { foia: [{ name, fingerprint, ...scan }], ppp: [...], eidl: { fingerprint, members: [{ name, ...scan }] } }.
 * `dirs` = { foia, ppp, eidl } folders holding the downloaded originals. `fp(file)` = fingerprint function (size + sha256).
 */
export async function scanAll({ dirs, fp, log = () => {} }) {
  const out = { version: 1, foia: [], ppp: [], eidl: null };
  for (const name of fs.readdirSync(dirs.foia).filter((f) => /\.csv$/i.test(f)).sort()) {
    const file = `${dirs.foia}/${name}`; log(`scan foia ${name}`);
    const r = await scanFoia(fs.createReadStream(file)); out.foia.push({ name, ...fp(file), ...r });
  }
  for (const name of fs.readdirSync(dirs.ppp).filter((f) => /\.csv$/i.test(f)).sort()) {
    const file = `${dirs.ppp}/${name}`; log(`scan ppp ${name}`);
    const r = await scanPpp(fs.createReadStream(file)); out.ppp.push({ name, ...fp(file), ...r });
  }
  const zname = fs.readdirSync(dirs.eidl).filter((f) => /\.zip$/i.test(f)).sort()[0];
  if (zname) {
    const zf = `${dirs.eidl}/${zname}`; const idx = zipIndex(zf); const members = [];
    for (const m of eidlMembers(idx)) { log(`scan eidl ${m}`); const r = await scanEidl(zipStream(idx, idx.entries.get(m))); members.push({ name: m, usize: idx.entries.get(m).usize, ...r }); }
    out.eidl = { name: zname, ...fp(zf), members };
  }
  return out;
}
