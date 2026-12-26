#!/usr/bin/env bash
# topic-race-counts: full audit chain, INCREMENTAL and under the machine-wide heavy lock (fix-reports/machine-efficiency-protocol.md rules 1, 4, 6).
# Unchanged stages are skipped (hash of script + libs + extracted-data signature); changed shards only are re-parsed; Census responses are shared via source-cache.
# ONE process at a time (Census API <= 4 req/s). Flags: --force re-runs every stage.
set -e
cd "$(dirname "$0")/../../.."
LOCK="C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports/heavy.lock"
until mkdir "$LOCK" 2>/dev/null; do sleep 30; done
echo "topic-race-counts | run-all.sh | pid $$ | $(date -u +%FT%TZ)" > "$LOCK/owner.txt"
trap 'rm -rf "$LOCK"' EXIT
S="node scripts/audits/race-counts/stage.mjs"
F="$@"
node scripts/audits/race-counts/seed-cache.mjs seed
node scripts/audits/race-counts/extract.mjs $F
$S acs-counts $F; $S acs-counts --survey=acs1 --levels=state,county,place $F
$S dec-pep $F; $S misc-series $F; $S typed-values $F; $S zcta-concentration $F
$S small-area-profile $F; $S par-denominator $F; $S basis-and-zero $F; $S zero-rows $F; $S budget-pops $F
node scripts/audits/race-counts/report.mjs > /dev/null
node scripts/audits/race-counts/seed-cache.mjs publish
echo "timings: C:/Users/meeha/gate-scratch/stat-verify/topic-race-counts/out/timings.json"
