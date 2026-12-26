import './lib/boot.mjs';
import { censusGet, table, API, stats } from '../census-verify/lib/census-client.mjs';
const q = process.argv[2];
const r = await censusGet(`${API}/${q}`);
console.log(JSON.stringify(r)?.slice(0, 3000));
console.error(JSON.stringify(stats));
