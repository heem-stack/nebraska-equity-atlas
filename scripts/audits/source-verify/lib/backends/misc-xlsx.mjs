// source-verify / lib / backends / misc-xlsx.mjs   (Wave 2B shared reader: .xlsx workbooks and html tables of the official files, parsed as DATA only)
// A minimal read-only xlsx reader: zip central directory (wave2b-common.zipIndex) + workbook.xml sheet names + sharedStrings + sheet cell values. No formulas, no styles, no macros are evaluated.
import { StringDecoder } from 'node:string_decoder';
import { zipIndex, zipRead, zipStream } from './wave2b-common.mjs';

const unxml = (s) => s.replace(/&nbsp;/g, ' ').replace(/&ndash;/g, '\u2013').replace(/&mdash;/g, '\u2014').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&');
const colIx = (ref) => { let n = 0; for (const ch of ref.replace(/\d+/g, '')) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };

/** -> { sheets: [{ name, rows: (string|number|null)[][] }] } (row index = sheet row order, column index = A=0) */
export function readXlsx(file) {
  const idx = zipIndex(file); const get = (n) => { const e = idx.entries.get(n); return e ? zipRead(idx, e).toString('utf8') : null; };
  const wb = get('xl/workbook.xml'); const rels = get('xl/_rels/workbook.xml.rels'); if (!wb || !rels) throw new Error('not an xlsx workbook: ' + file);
  const relTarget = new Map([...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => [/\bId="([^"]+)"/.exec(m[0])?.[1], /\bTarget="([^"]+)"/.exec(m[0])?.[1]]));
  const ss = get('xl/sharedStrings.xml'); const strings = [];
  if (ss) for (const m of ss.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) strings.push(unxml([...m[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')));
  const sheets = [];
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const name = unxml(/\bname="([^"]*)"/.exec(m[0])[1]); const rid = /\br:id="([^"]+)"/.exec(m[0])?.[1]; let tgt = relTarget.get(rid); if (!tgt) continue;
    tgt = tgt.replace(/^\/?(xl\/)?/, 'xl/'); const xml = get(tgt); if (!xml) continue;
    const rows = [];
    for (const rm of xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const r = []; const body = rm[1] || '';
      for (const cm of body.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = cm[1]; const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1]; if (!ref) continue; const t = /\bt="([^"]+)"/.exec(attrs)?.[1]; const inner = cm[2] || '';
        let v = null;
        if (t === 'inlineStr') v = unxml([...inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join(''));
        else { const vm = /<v>([\s\S]*?)<\/v>/.exec(inner); if (vm) v = t === 's' ? strings[Number(vm[1])] : t === 'str' ? unxml(vm[1]) : t === 'b' ? Number(vm[1]) : Number(vm[1]); }
        r[colIx(ref)] = v;
      }
      rows.push(Array.from(r, (x) => (x === undefined ? null : x)));
    }
    sheets.push({ name, rows });
  }
  return { sheets };
}

/** rows of the largest <table> blocks of an html page (cell text, whitespace folded); tables with at most `minRows` rows are skipped */
export function htmlTables(html, minRows = 50) {
  const out = [];
  for (const tm of html.matchAll(/<table\b[\s\S]*?<\/table>/gi)) {
    const rows = [];
    for (const rm of tm[0].matchAll(/<tr\b[\s\S]*?<\/tr>/gi)) rows.push([...rm[0].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((c) => unxml(c[1].replace(/<[^>]*>/g, '')).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim()));
    if (rows.length > minRows) out.push(rows);
  }
  return out;
}

/** cells of one <row> body -> array (A = index 0) */
function rowCells(body, strings) {
  const r = [];
  for (const cm of body.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const attrs = cm[1]; const ref = /\br="([A-Z]+)\d+"/.exec(attrs)?.[1]; if (!ref) continue; const t = /\bt="([^"]+)"/.exec(attrs)?.[1]; const inner = cm[2] || '';
    let v = null;
    if (t === 'inlineStr') v = unxml([...inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join(''));
    else { const vm = /<v>([\s\S]*?)<\/v>/.exec(inner); if (vm) v = t === 's' ? strings[Number(vm[1])] : t === 'str' ? unxml(vm[1]) : Number(vm[1]); }
    r[colIx(ref)] = v;
  }
  return Array.from(r, (x) => (x === undefined ? null : x));
}

/**
 * streaming rows of the first sheet of a (large) workbook: the sheet xml is inflated chunk by chunk, never held whole.
 * opts.codeColumn = header name of a column: rows whose value in that column does not start with opts.codePrefix are skipped before their cells are parsed (the header row is always yielded).
 */
export async function* xlsxRows(file, opts = {}) {
  const idx = zipIndex(file); const get = (n) => { const e = idx.entries.get(n); return e ? zipRead(idx, e).toString('utf8') : null; };
  const wb = get('xl/workbook.xml'); const rels = get('xl/_rels/workbook.xml.rels'); if (!wb || !rels) throw new Error('not an xlsx workbook: ' + file);
  const first = /<sheet\b[^>]*>/.exec(wb)?.[0]; const rid = /\br:id="([^"]+)"/.exec(first || '')?.[1];
  const tgt = [...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => m[0]).find((x) => new RegExp(`\\bId="${rid}"`).test(x)); if (!tgt) throw new Error('sheet relationship missing: ' + file);
  const part = /\bTarget="([^"]+)"/.exec(tgt)[1].replace(/^\/?(xl\/)?/, 'xl/');
  const ss = get('xl/sharedStrings.xml'); const strings = [];
  if (ss) for (const m of ss.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) strings.push(unxml([...m[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')));
  const ent = idx.entries.get(part); if (!ent) throw new Error('sheet part missing: ' + part);
  const dec = new StringDecoder('utf8'); let buf = ''; let colLetter = null; let isHdr = true;
  const letterOf = (i) => { let n = i + 1, s2 = ''; while (n > 0) { const m = (n - 1) % 26; s2 = String.fromCharCode(65 + m) + s2; n = Math.floor((n - 1) / 26); } return s2; };
  const wanted = (body) => { const m = new RegExp(`<c r="${colLetter}\\d+"([^>]*?)(?:/>|>(?:<v>([^<]*)</v>|<is><t[^>]*>([^<]*)</t></is>)?)`).exec(body); if (!m || (m[2] === undefined && m[3] === undefined)) return false; const t = /\bt="([^"]+)"/.exec(m[1])?.[1]; const v = m[3] !== undefined ? m[3] : t === 's' ? strings[Number(m[2])] : m[2]; return String(v ?? '').startsWith(opts.codePrefix); };
  for await (const chunk of zipStream(idx, ent)) {
    buf += dec.write(chunk);
    for (;;) {
      const s = buf.indexOf('<row'); if (s < 0) { buf = buf.slice(Math.max(0, buf.length - 8)); break; }
      const gt = buf.indexOf('>', s); if (gt < 0) { buf = buf.slice(s); break; }
      if (buf[gt - 1] === '/') { buf = buf.slice(gt + 1); continue; }
      const e = buf.indexOf('</row>', gt); if (e < 0) { buf = buf.slice(s); break; }
      const body = buf.slice(gt + 1, e); buf = buf.slice(e + 6);
      if (isHdr) { isHdr = false; const hdr = rowCells(body, strings); if (opts.codeColumn) colLetter = letterOf(hdr.findIndex((h) => String(h ?? '').trim() === opts.codeColumn)); yield hdr; continue; }
      if (colLetter && !wanted(body)) continue;
      yield rowCells(body, strings);
    }
  }
}
