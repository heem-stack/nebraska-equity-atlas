// source-verify / lib / backends / epa-radon.mjs   (Wave 2B, EPA: Map of Radon Zones, Nebraska counties)
// Origin: the ORIGINAL EPA 402/A-16/001 spreadsheet https://www.epa.gov/sites/default/files/2020-03/radon_zones-spreadsheet.xls (binary BIFF8 workbook in an OLE2 container),
// parsed here as data with a minimal reader (compound-file FAT chains, BOUNDSHEET, SST + CONTINUE, LABELSST, NUMBER, RK, MULRK). Sheet 'un-filtered-raw-data': column A county and state
// ("Adams, NE"), column C state name, column E the radon zone (1 = highest predicted indoor radon, 3 = lowest). Served value = the published zone, year 1993 (the year of the EPA map).
import fs from 'node:fs';

export const RADON_XLS = process.env.EPA_RADON_XLS || 'C:/Users/meeha/gate-scratch/stat-verify/topic-environment/water/radonzones/radon_zones.xls';
export const RADON_URL = 'https://www.epa.gov/sites/default/files/2020-03/radon_zones-spreadsheet.xls';
export const RADON_ID = 'nea_env_radon_zone';
export const RADON_SHEET = 'un-filtered-raw-data';

/** OLE2 compound file -> Buffer of the named stream */
export function oleStream(buf, wanted = ['Workbook', 'Book']) {
  const ss = 1 << buf.readUInt16LE(30), mss = 1 << buf.readUInt16LE(32);
  const nFat = buf.readUInt32LE(44), dirStart = buf.readUInt32LE(48), cutoff = buf.readUInt32LE(56), mfStart = buf.readUInt32LE(60), nMf = buf.readUInt32LE(64), difStart = buf.readInt32LE(68), nDif = buf.readUInt32LE(72);
  const sec = (i) => buf.subarray(512 + i * ss, 512 + (i + 1) * ss);
  const difat = []; for (let i = 0; i < 109; i++) { const v = buf.readInt32LE(76 + 4 * i); if (v >= 0) difat.push(v); }
  let d = difStart; for (let k = 0; k < nDif && d >= 0; k++) { const s = sec(d); for (let i = 0; i < ss / 4 - 1; i++) { const v = s.readInt32LE(4 * i); if (v >= 0) difat.push(v); } d = s.readInt32LE(ss - 4); }
  const fat = []; for (const f of difat.slice(0, nFat)) { const s = sec(f); for (let i = 0; i < ss / 4; i++) fat.push(s.readInt32LE(4 * i)); }
  const chain = (start, table) => { const out = []; let c = start; const seen = new Set(); while (c >= 0 && c < 0xfffffff0 && !seen.has(c)) { seen.add(c); out.push(c); c = table[c]; } return out; };
  const readChain = (start) => Buffer.concat(chain(start, fat).map((c) => sec(c)));
  const dir = readChain(dirStart); let root = null, ent = null;
  for (let o = 0; o + 128 <= dir.length; o += 128) {
    const nl = dir.readUInt16LE(o + 64); if (!nl) continue; const name = dir.toString('utf16le', o, o + nl - 2); const type = dir[o + 66]; const start = dir.readInt32LE(o + 116); const size = dir.readUInt32LE(o + 120);
    if (type === 5) root = { start, size }; if (wanted.includes(name) && type === 2) ent = { start, size };
  }
  if (!ent) throw new Error('no Workbook stream');
  if (ent.size >= cutoff) return readChain(ent.start).subarray(0, ent.size);
  const mini = readChain(root.start); const mfat = []; for (const c of chain(mfStart, fat).slice(0, nMf)) { const s = sec(c); for (let i = 0; i < ss / 4; i++) mfat.push(s.readInt32LE(4 * i)); }
  return Buffer.concat(chain(ent.start, mfat).map((c) => mini.subarray(c * mss, (c + 1) * mss))).subarray(0, ent.size);
}

function rkValue(rk) { const mul100 = rk & 1, isInt = rk & 2; let v; if (isInt) v = rk >> 2; else { const b = Buffer.alloc(8); b.writeUInt32LE((rk & 0xfffffffc) >>> 0, 4); v = b.readDoubleLE(0); } return mul100 ? v / 100 : v; }

/** the cells of the named sheet -> Map(row -> Map(col -> string | number)) */
export function readSheet(wbBuf, sheetName) {
  const recs = []; for (let p = 0; p + 4 <= wbBuf.length;) { const id = wbBuf.readUInt16LE(p), len = wbBuf.readUInt16LE(p + 2); recs.push({ id, p: p + 4, len }); p += 4 + len; }
  let sheets = []; let sst = [];
  for (let i = 0; i < recs.length; i++) {
    const r = recs[i];
    if (r.id === 0x0085) { const off = wbBuf.readUInt32LE(r.p); const cch = wbBuf[r.p + 6], fl = wbBuf[r.p + 7]; const name = fl & 1 ? wbBuf.toString('utf16le', r.p + 8, r.p + 8 + 2 * cch) : wbBuf.toString('latin1', r.p + 8, r.p + 8 + cch); sheets.push({ name, off }); }
    if (r.id === 0x00fc && !sst.length) {   // SST + CONTINUE segments
      const segs = [wbBuf.subarray(r.p, r.p + r.len)]; let j = i + 1; while (j < recs.length && recs[j].id === 0x003c) { segs.push(wbBuf.subarray(recs[j].p, recs[j].p + recs[j].len)); j++; }
      let si = 0, pos = 8; const unique = segs[0].readUInt32LE(4);
      const need = (n) => { while (pos + n > segs[si].length && si < segs.length - 1) { /* handled per field below */ break; } };
      const readBytes = (n, wide) => { // read n characters possibly across segments
        let out = ''; let left = n; let w = wide;
        while (left > 0) {
          if (pos >= segs[si].length) { si++; pos = 0; w = segs[si][pos++] & 1; }
          const avail = Math.floor((segs[si].length - pos) / (w ? 2 : 1)); const take = Math.min(avail, left);
          out += w ? segs[si].toString('utf16le', pos, pos + 2 * take) : segs[si].toString('latin1', pos, pos + take); pos += take * (w ? 2 : 1); left -= take;
        }
        return out;
      };
      void need;
      for (let k = 0; k < unique; k++) {
        if (pos >= segs[si].length && si < segs.length - 1) { si++; pos = 0; }
        const cch = segs[si].readUInt16LE(pos); const fl = segs[si][pos + 2]; pos += 3; let runs = 0, ext = 0;
        if (fl & 8) { runs = segs[si].readUInt16LE(pos); pos += 2; } if (fl & 4) { ext = segs[si].readUInt32LE(pos); pos += 4; }
        const s = readBytes(cch, fl & 1); sst.push(s);
        let skip = runs * 4 + ext; while (skip > 0) { if (pos >= segs[si].length) { si++; pos = 0; } const t = Math.min(skip, segs[si].length - pos); pos += t; skip -= t; }
      }
    }
  }
  const sh = sheets.find((s) => s.name === sheetName); if (!sh) throw new Error('sheet not found: ' + sheetName);
  const cells = new Map(); const put = (r, c, v) => { (cells.get(r) ?? cells.set(r, new Map()).get(r)).set(c, v); };
  for (let p = sh.off; p + 4 <= wbBuf.length;) {
    const id = wbBuf.readUInt16LE(p), len = wbBuf.readUInt16LE(p + 2), d = p + 4; p += 4 + len;
    if (id === 0x000a) break;   // EOF of the sheet substream
    if (id === 0x00fd) put(wbBuf.readUInt16LE(d), wbBuf.readUInt16LE(d + 2), sst[wbBuf.readUInt32LE(d + 6)]);
    else if (id === 0x0203) put(wbBuf.readUInt16LE(d), wbBuf.readUInt16LE(d + 2), wbBuf.readDoubleLE(d + 6));
    else if (id === 0x027e) put(wbBuf.readUInt16LE(d), wbBuf.readUInt16LE(d + 2), rkValue(wbBuf.readUInt32LE(d + 6)));
    else if (id === 0x00bd) { const r = wbBuf.readUInt16LE(d), c0 = wbBuf.readUInt16LE(d + 2); const c1 = wbBuf.readUInt16LE(d + len - 2); for (let c = c0; c <= c1; c++) put(r, c, rkValue(wbBuf.readUInt32LE(d + 4 + (c - c0) * 6 + 2))); }
    else if (id === 0x0204) { const cch = wbBuf.readUInt16LE(d + 6), fl = wbBuf[d + 8]; put(wbBuf.readUInt16LE(d), wbBuf.readUInt16LE(d + 2), fl & 1 ? wbBuf.toString('utf16le', d + 9, d + 9 + 2 * cch) : wbBuf.toString('latin1', d + 9, d + 9 + cch)); }
  }
  return cells;
}

/** Map(lower-cased county name -> zone) of Nebraska rows whose zone is a number */
export function nebraskaZones(cells) {
  const out = new Map(); const nrows = Math.max(...cells.keys());
  for (let i = 1; i <= nrows; i++) { const r = cells.get(i); if (!r) continue; if (r.get(2) !== 'Nebraska' || typeof r.get(4) !== 'number') continue; const nm = String(r.get(0)).split(',')[0].trim().toLowerCase(); out.set(nm, r.get(4)); }
  return out;
}
export const readRadon = (file = RADON_XLS) => nebraskaZones(readSheet(oleStream(fs.readFileSync(file)), RADON_SHEET));
