// stat-ui helper: key-free cached Census API GET. Key is read from .env.local IN PROCESS only and never logged or cached.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const CACHE = 'C:/Users/meeha/gate-scratch/stat-verify/stat-ui';
function key() {
  if (process.env.CENSUS_API_KEY) return process.env.CENSUS_API_KEY;
  const t = fs.readFileSync(path.join(process.cwd(), '.env.local'), 'utf8');
  const m = /^CENSUS_API_KEY=(.*)$/m.exec(t); return m ? m[1].trim().replace(/^["']|["']$/g, '') : '';
}
let last = 0;
export async function censusGet(urlNoKey) {
  fs.mkdirSync(CACHE, { recursive: true });
  const f = path.join(CACHE, crypto.createHash('sha1').update(urlNoKey).digest('hex') + '.json');
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  for (let attempt = 0; attempt < 5; attempt++) {
    const wait = Math.max(0, last + 300 - Date.now()); if (wait) await new Promise(r => setTimeout(r, wait)); last = Date.now();
    const sep = urlNoKey.includes('?') ? '&' : '?';
    const res = await fetch(`${urlNoKey}${sep}key=${key()}`);
    if (res.status === 429 || res.status >= 500) { await new Promise(r => setTimeout(r, 1000 * 2 ** attempt)); continue; }
    if (!res.ok) throw new Error(`Census HTTP ${res.status} for ${urlNoKey}`);
    const j = await res.json(); fs.writeFileSync(f, JSON.stringify({ url: urlNoKey, data: j })); return { url: urlNoKey, data: j };
  }
  throw new Error('Census: retries exhausted for ' + urlNoKey);
}
