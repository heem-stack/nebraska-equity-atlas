// Call plan shared by the puller (network) and the builder (reads the same calls from the cache).
import fs from 'node:fs';

export const MATRIX = 'C:/Users/meeha/gate-scratch/stat-verify/topic-education/naep/matrix_total.json';
export const S_FULL = 'MN:MN,RP:RP,ALC:BB,ALC:AB,ALC:AP,ALC:AD,ALD:BA,ALD:PR,SD:SD,PC:P1,PC:P2,PC:P5,PC:P7,PC:P9';
export const S_CROSS = 'MN:MN,RP:RP,ALC:AB,ALC:AP';
export const S_SUB = 'MN:MN';

// Composite scale per subject (the scales for which the matrix probe found Nebraska data).
// Content-area subscales are tried for every NE-displayable composite cell; an empty/400 answer means "not published".
export const SUBSCALES = {
  'MAT|MRPCM': ['MRPS1', 'MRPS2', 'MRPS3', 'MRPS4', 'MRPS5'],
  'RED|RRPCM': ['RRPS1', 'RRPS2', 'RRPS3', 'RRPS4'],
  'SCI|SRPCM': ['SRPS1', 'SRPS2', 'SRPS3'],
};

export function ysYear(ys) { return parseInt(ys, 10); }

/** cells where the matrix shows an NE all-student mean that is displayable */
export function cells() {
  const m = JSON.parse(fs.readFileSync(MATRIX, 'utf8'));
  const out = [];
  for (const [k, v] of Object.entries(m)) {
    if (v.err || !Array.isArray(v)) continue;
    const ne = v.find((x) => x.j === 'NE');
    if (!ne || !ne.d) continue;
    const [subject, scale, g, ys] = k.split('|');
    out.push({ subject, scale, grade: +g.slice(1), ys, year: ysYear(ys), sample: /R2$/.test(ys) ? 'R2' : 'R3' });
  }
  return out.sort((a, b) => (a.subject + a.scale + a.grade + a.ys).localeCompare(b.subject + b.scale + b.grade + b.ys));
}

export function varsFor(c) {
  const y = c.year; const v = ['TOTAL', 'SDRACE', 'GENDER', 'IEP', 'LEP'];
  if (y >= 2011) v.push('SRACE10');
  if (y >= 1996 && y <= 2022) v.push('SLUNCH3');
  if (y >= 2024) v.push('ECONDIS');
  if (c.grade === 8 && y >= 1996) v.push('PARED');
  if (y >= 2007) v.push('UTOL4');
  return v;
}

export function plan() {
  const calls = [];
  for (const c of cells()) {
    const base = { type: 'data', subject: c.subject, grade: c.grade, subscale: c.scale, jurisdiction: 'NE,NP', Year: c.ys, QCData: 'true' };
    const isComposite = !!SUBSCALES[`${c.subject}|${c.scale}`];
    for (const v of varsFor(c)) calls.push({ c, kind: 'main', variable: v, stats: S_FULL, params: { ...base, variable: v, stattype: S_FULL } });
    if (c.year <= 2022 && c.year >= 1996) calls.push({ c, kind: 'cross', variable: 'SDRACE+SLUNCH3', stats: S_CROSS, params: { ...base, variable: 'SDRACE+SLUNCH3', stattype: S_CROSS } });
    if (c.year >= 2024) calls.push({ c, kind: 'cross', variable: 'SDRACE+ECONDIS', stats: S_CROSS, params: { ...base, variable: 'SDRACE+ECONDIS', stattype: S_CROSS } });
    if (isComposite) for (const sc of SUBSCALES[`${c.subject}|${c.scale}`]) {
      for (const v of ['TOTAL', 'SDRACE']) calls.push({ c: { ...c, scale: sc, parent: c.scale }, kind: 'sub', variable: v, stats: S_SUB, params: { ...base, subscale: sc, variable: v, stattype: S_SUB } });
    }
  }
  return calls;
}
