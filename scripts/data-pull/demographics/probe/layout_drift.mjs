// Probe: compare normalized label-path sets of ACS tables across vintages (against the newest vintage). node layout_drift.mjs <survey> <y0> <y1> T1,T2,...
import { layout } from '../lib/labels.mjs';
const [survey, y0, y1, tables] = process.argv.slice(2);
for (const t of tables.split(',')) {
  const ref = await layout(survey, Number(y1), t);
  if (!ref) { console.log(`${t}: not in ${y1}`); continue; }
  const refPaths = new Set(ref.byPath.keys());
  const lines = [];
  for (let y = Number(y0); y <= Number(y1); y++) {
    const l = await layout(survey, y, t);
    if (!l) { lines.push(`${y}: MISSING`); continue; }
    const have = new Set(l.byPath.keys());
    const missing = [...refPaths].filter((p) => !have.has(p)).length;
    const extra = [...have].filter((p) => !refPaths.has(p));
    lines.push(`${y}: ${have.size} paths, ${missing} of newest missing${extra.length ? ', extra e.g. ' + extra.slice(0, 2).join(' | ') : ''}`);
  }
  // compress consecutive years with the same signature
  const groups = [];
  for (const l of lines) { const [y, rest] = [l.slice(0, 4), l.slice(6)]; const sig = rest.replace(/, extra e\.g\..*$/, ''); const g = groups[groups.length - 1]; if (g && g.sig === sig) g.to = y; else groups.push({ from: y, to: y, sig, ex: (l.match(/extra e\.g\. (.*)$/) || [])[1] || '' }); }
  console.log(`## ${t}: ` + (groups.length === 1 && /0 of newest missing$/.test(groups[0].sig) ? 'IDENTICAL layout ' + y0 + '-' + y1 : groups.map((g) => `${g.from}-${g.to}: ${g.sig}${g.ex ? ' [' + g.ex.slice(0, 110) + ']' : ''}`).join(' || ')));
}
