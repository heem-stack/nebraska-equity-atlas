// source-verify / lib / recorder.mjs
// Collects per-cell results into tallies keyed (series, level, year), keeps every MISMATCH (bounded) and a bounded sample of the other
// exceptions, and remembers which origin snapshot (system, vintage, first/last fetch time) each result was checked against.
import fs from 'node:fs';
import path from 'node:path';
import { STATUS, newTally, addToTally } from './compare.mjs';

export class Recorder {
  constructor({ outDir, maxMismatchRows = 250000, samplePerSeries = 25, dumpIds = null, dumpDir = null } = {}) {
    this.dumpIds = dumpIds ? new Set(dumpIds) : null; this.dumpDir = dumpDir; this.dumpBuf = new Map();   // --dump-cells=id,id: one JSONL line per served cell with its status (full per-cell output on demand)
    this.tallies = new Map();       // `${id}|${level}|${year}` -> tally
    this.unverifiable = new Map();  // `${id}|${level}|${year}|${reason}` -> n   (cells reached by a backend that could not be compared)
    this.mismatchSamples = new Map();   // id -> first N mismatch records
    this.suppressedSamples = new Map(); // id -> first N SUPPRESSED rule_not_reproduced records
    this.moeOffSamples = new Map();     // id -> first N cells whose served margin of error differs from the origin-derived one
    this.origins = new Map();       // `${system}|${survey}|${vintage}` -> { first, last, requests, from }
    this.mmPat = {};                    // id -> { pattern: cells } for every MISMATCH (classifier root cause, else the comparison sub-reason)
    this.subs = {};                     // `${status}|${sub}` -> cells (why each cell got its status)
    this.mismatchRows = 0; this.maxMismatchRows = maxMismatchRows; this.samplePerSeries = samplePerSeries;
    this.outDir = outDir;
    // Wave 2 integration: the mismatch file lives in the folder of THIS run only (run.mjs passes the report folder, or a per-run folder under scratch), so concurrent runs no longer
    // truncate and mix each other's rows. The file is created at the first write; ensureMismatchFile() makes an empty one for a report that must say "none".
    this.mmFile = outDir ? path.join(outDir, 'mismatch-cells.jsonl') : null;
    this.mmStarted = false;
    this.tag = null;                // name of the backend currently running (run.mjs and the dispatchers set it): who tallied which cells
    this.claims = new Map();        // `${id}|${level}|${year}` -> [tag, rows, tag, rows, ...] (overlap detection: a series claimed by two backends)
    this.buf = [];
    this.reasonRemap = null;
  }
  noteClaim(id, level, year) {
    const k = `${id}|${level}|${year}`; const tag = this.tag || 'unknown';
    const a = this.claims.get(k);
    if (!a) { this.claims.set(k, [tag, 1]); return; }
    for (let i = 0; i < a.length; i += 2) if (a[i] === tag) { a[i + 1]++; return; }
    a.push(tag, 1);
  }
  /** keys (series|level|year) in which more than one backend tallied cells, with the rows each one tallied */
  claimOverlaps() {
    const out = [];
    for (const [k, a] of this.claims) if (a.length > 2) { const by = {}; for (let i = 0; i < a.length; i += 2) by[a[i]] = a[i + 1]; out.push({ key: k, by }); }
    return out;
  }
  ensureMismatchFile() { if (this.mmFile && !this.mmStarted) { fs.mkdirSync(path.dirname(this.mmFile), { recursive: true }); fs.writeFileSync(this.mmFile, ''); this.mmStarted = true; } }
  tally(id, level, year) {
    const k = `${id}|${level}|${year}`;
    let t = this.tallies.get(k);
    if (!t) { t = newTally(); this.tallies.set(k, t); }
    return t;
  }
  dump(id, o) { if (!this.dumpIds || !this.dumpIds.has(id)) return; const a = this.dumpBuf.get(id) ?? this.dumpBuf.set(id, []).get(id); a.push(JSON.stringify(o)); if (a.length >= 2000) this.flushDump(id); }
  flushDump(id) { const a = this.dumpBuf.get(id); if (!a || !a.length) return; fs.mkdirSync(this.dumpDir, { recursive: true }); fs.appendFileSync(path.join(this.dumpDir, id + '.jsonl'), a.join('\n') + '\n'); this.dumpBuf.set(id, []); }
  /** one compared cell */
  cell({ id, level, year, gid, race, served, res, origin, request, diag }) {
    this.noteClaim(id, level, year);
    this.dump(id, { level, gid, race, year: String(year), status: res.status, sub: res.sub, served: served.value, origin: origin?.value ?? null, absDiff: res.absDiff });
    addToTally(this.tally(id, level, year), served, res);
    { const k = `${res.status}|${res.sub}`; this.subs[k] = (this.subs[k] || 0) + 1; }
    if (res.moe === 'off') { const a = this.moeOffSamples.get(id) ?? this.moeOffSamples.set(id, []).get(id); if (a.length < 5) a.push({ id, level, gid, race, year: String(year), served_moe: served.moe, origin_moe: origin?.moe ?? null, value: served.value, request }); }
    if (res.status === STATUS.MISMATCH) {
      const rec = { id, level, gid, race, year: String(year), served: served.value, origin: origin?.value ?? null, origin_moe: origin?.moe ?? null, sub: res.sub, absDiff: res.absDiff, relDiff: res.relDiff, request, ...(diag || {}) };
      if (this.mismatchRows < this.maxMismatchRows && this.mmFile) { this.buf.push(JSON.stringify(rec)); this.mismatchRows++; if (this.buf.length >= 500) this.flush(); }
      { const p = (diag && diag.root_cause && diag.root_cause !== 'match') ? diag.root_cause : res.sub; const m = (this.mmPat[id] ??= {}); m[p] = (m[p] || 0) + 1; }
      const a = this.mismatchSamples.get(id) ?? this.mismatchSamples.set(id, []).get(id);
      if (a.length < this.samplePerSeries) a.push(rec);
    } else if (res.status === STATUS.SUPPRESSED_BY_POLICY && res.sub === 'rule_not_reproduced_on_origin') {
      const a = this.suppressedSamples.get(id) ?? this.suppressedSamples.set(id, []).get(id);
      if (a.length < 5) a.push({ id, level, gid, race, year: String(year), origin: origin?.value ?? null, reason: served.reason, request });
    }
  }
  /** a served cell a backend reached but could not compare (reason is an UNVERIFIABLE_REASONS key) */
  unverifiableCell({ id, level, year, served, reason }) {
    if (reason === 'no_origin_rule_for_cell' && this.reasonRemap) reason = this.reasonRemap(id, level, year) || reason;   // recovered origins (lib/recovered.mjs): a documented reason replaces the generic one
    this.noteClaim(id, level, year);
    const t = this.tally(id, level, year);
    t.rows++; if (typeof served?.value === 'number') t.valueRows++; t.UNVERIFIABLE++;
    { const k = `UNVERIFIABLE|${reason}`; this.subs[k] = (this.subs[k] || 0) + 1; }
    this.dump(id, { level, gid: served?.gid, race: served?.race, year: String(year), status: 'UNVERIFIABLE', sub: reason, served: served?.value ?? null, origin: null });
    const k = `${id}|${level}|${year}|${reason}`;
    this.unverifiable.set(k, (this.unverifiable.get(k) || 0) + 1);
  }
  noteOrigin(system, survey, vintage, fetchedAt, from) {
    const k = `${system}|${survey}|${vintage}`;
    const o = this.origins.get(k) ?? this.origins.set(k, { system, survey, vintage: String(vintage), first: null, last: null, requests: 0, live: 0 }).get(k);
    o.requests++; if (from === 'live') o.live++;
    if (fetchedAt) { if (!o.first || fetchedAt < o.first) o.first = fetchedAt; if (!o.last || fetchedAt > o.last) o.last = fetchedAt; }
  }
  flush() { if (this.buf.length && this.mmFile) { this.ensureMismatchFile(); fs.appendFileSync(this.mmFile, this.buf.join('\n') + '\n'); this.buf = []; } }
  close() { this.flush(); for (const id of this.dumpBuf.keys()) this.flushDump(id); }
  toJSON() {
    return {
      tallies: Object.fromEntries(this.tallies),
      unverifiable: Object.fromEntries(this.unverifiable),
      mismatchSamples: Object.fromEntries(this.mismatchSamples),
      suppressedSamples: Object.fromEntries(this.suppressedSamples),
      moeOffSamples: Object.fromEntries(this.moeOffSamples),
      subCounts: this.subs,
      mismatchPatterns: this.mmPat,
      origins: [...this.origins.values()],
      mismatchRowsWritten: this.mismatchRows,
      claimOverlaps: this.claimOverlaps(),
    };
  }
}
