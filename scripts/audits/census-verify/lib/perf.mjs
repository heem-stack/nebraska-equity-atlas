/** census-verify / lib / perf.mjs - time, peak RSS and API/cache counters per phase (machine-efficiency protocol rule 6). Written to <out>/perf.json and appended to <scratch>/perf-history.jsonl. */
import fs from 'node:fs';
import path from 'node:path';
import { SCRATCH, stats } from './census-client.mjs';

const t0 = Date.now();
export function perfEnd(outDir, phase, extra = {}) {
  const rec = {
    phase, at: new Date().toISOString(), seconds: +((Date.now() - t0) / 1000).toFixed(1), peakRssMB: Math.round(process.resourceUsage().maxRSS / 1024),
    heapLimitMB: Math.round(process.execArgv.join(' ').match(/max-old-space-size=(\d+)/)?.[1] ?? 0) || 'default', apiLive: stats.live, apiCached: stats.cached, apiNotFound: stats.notFound, ...extra,
  };
  try { fs.mkdirSync(outDir, { recursive: true }); fs.writeFileSync(path.join(outDir, 'perf.json'), JSON.stringify(rec)); fs.appendFileSync(path.join(SCRATCH, 'perf-history.jsonl'), JSON.stringify(rec) + '\n'); } catch { /* best effort */ }
  console.log(`perf ${phase}: ${rec.seconds}s peakRSS ${rec.peakRssMB} MB live ${rec.apiLive} cached ${rec.apiCached}`);
  return rec;
}
