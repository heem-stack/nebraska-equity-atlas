// source-verify / lib / backends / fbi2-fill.mjs   (Wave 3B)
// Fills the read-through cache for the county family of fbi2.mjs with a small worker pool. The CDE answers about 5 s per agency call, so one request at a time would take 17 hours; the
// project's own generators used 4 workers. The pool keeps AT MOST `concurrency` requests in flight (default 4) and the cache layer still spaces the request STARTS at least FBI2_GAP_MS apart
// (600 ms, at most 1.7 per second for the source, shared by every process). Resumable: a cached request is a free hit. Stops at the first 403 / 429 (the host is marked blocked, nothing is retried)
// or after 25 consecutive transient failures; a stop is reported, never worked around.
import { stats } from '../cache.mjs';
import { _ST, _resetState, FAMILIES, fetchCountyItem } from './fbi2.mjs';

/** scopeIds: the county series to fill for (decides which route families are requested); returns { requests, ok, nf, blocked, unavailable, stopped } */
export async function fillCounty({ scopeIds, concurrency = 4, log = () => {}, limit = Infinity }) {
  _resetState(); for (const id of scopeIds) _ST.scope.add(id);
  const tally = { items: 0, ok: 0, nf: 0, blocked: 0, unavailable: 0, missing: 0, stopped: null };
  const inflight = new Set();
  const drain = async () => { while (inflight.size) await Promise.race(inflight); };
  const gen = FAMILIES[0].plan(['county']);
  for (const item of gen) {
    if (tally.stopped) break;
    if (item.kind === 'barrier' || item.kind === 'agencies') { await drain(); }
    if (item.kind === 'barrier') { log(`barrier ${item.key}: ${tally.items} items so far, live=${stats.live}`); continue; }
    if (item.kind === 'agencies') { const r = await fetchCountyItem(item, null); tally.items++; tally[r.status] = (tally[r.status] || 0) + 1; if (r.status !== 'ok') { tally.stopped = `agency list ${r.status}`; break; } continue; }
    while (inflight.size >= concurrency) await Promise.race(inflight);
    if (tally.items >= limit) { tally.stopped = 'limit'; break; }
    const p = fetchCountyItem(item, null).then((r) => {
      tally.items++; tally[r.status] = (tally[r.status] || 0) + 1;
      if (r.status === 'blocked') tally.stopped = tally.stopped || `blocked (HTTP 403 or 429) at ${item.key}`;
      if (_ST.tripped) tally.stopped = tally.stopped || 'circuit breaker: 25 consecutive transient failures';
      if (tally.items % 250 === 0) log(`${tally.items} items, live=${stats.live} retries=${stats.retries} blocked=${stats.blocked}`);
    }).finally(() => inflight.delete(p));
    inflight.add(p);
  }
  await drain();
  return { ...tally, live: stats.live, retries: stats.retries, blocked: stats.blocked };
}
