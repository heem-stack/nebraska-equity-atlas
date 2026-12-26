import './lib/boot.mjs';
import fs from 'node:fs';
import readline from 'node:readline';
import path from 'node:path';
import { dirFor } from '../census-verify/lib/served.mjs';
// usage: peek.mjs <id> <level> [year] [filterJS]
const [id, level, year, filt] = process.argv.slice(2);
const DIR = dirFor('race_counts');
const f = (y) => path.join(DIR, `${level}__${y}.jsonl`);
const years = year && year !== '*' ? [year] : fs.readdirSync(DIR).filter((x) => x.startsWith(level + '__')).map((x) => x.slice(level.length + 2, -6));
const pred = filt ? new Function('r', `return (${filt});`) : () => true;
const out = []; const reasons = {};
for (const y of years) {
  if (!fs.existsSync(f(y))) continue;
  const rl = readline.createInterface({ input: fs.createReadStream(f(y)) });
  for await (const line of rl) {
    if (!line) continue;
    const [i, gid, race, value, s, why, moe, src] = JSON.parse(line);
    if (i !== id) continue;
    const r = { y, gid, race, value, s, why, moe, src };
    if (!pred(r)) continue;
    reasons[why] = (reasons[why] || 0) + 1;
    if (out.length < 25) out.push(JSON.stringify(r));
  }
}
console.log(out.join('\n')); console.log('reasons', JSON.stringify(reasons));
