import './lib/boot.mjs';
import fs from 'node:fs';
import readline from 'node:readline';
import path from 'node:path';
import { dirFor } from '../census-verify/lib/served.mjs';
const DIR = dirFor('race_counts');
const sum = new Map();
for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith('.jsonl'))) {
  const [level, year] = f.slice(0, -6).split('__');
  const rl = readline.createInterface({ input: fs.createReadStream(path.join(DIR, f)), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    const [id, gid, race, value, s, why, moe, src] = JSON.parse(line);
    const k = `${id}|${level}`;
    let e = sum.get(k); if (!e) sum.set(k, (e = { n: 0, supp: 0, nul: 0, years: new Set(), races: new Set(), geos: new Set(), src: new Set(), moe: 0 }));
    e.n++; if (s) e.supp++; if (value === null) e.nul++; e.years.add(year); e.races.add(race); e.geos.add(gid); e.src.add(src); if (moe !== null) e.moe++;
  }
}
const out = [...sum.entries()].sort().map(([k, e]) => {
  const ys = [...e.years].sort();
  return `${k} | n=${e.n} geos=${e.geos.size} supp=${e.supp} null=${e.nul} moe=${e.moe} | years=${ys[0]}..${ys.at(-1)}(${ys.length}) | races=${[...e.races].sort().join(',')} | src=${[...e.src].slice(0, 2).join(';')}${e.src.size > 2 ? '+' + (e.src.size - 2) : ''}`;
});
console.log(out.join('\n'));
