#!/usr/bin/env bash
# Machine-wide heavy lock (machine-efficiency protocol rule 1): run ONE command while holding fix-reports/heavy.lock, release on exit.
# Usage: bash with-lock.sh "<label>" <command...>        (stale lock rule: owner.txt older than 3 h AND pid gone; handled by hand, never here)
LOCK="${HEAVY_LOCK:-C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports/heavy.lock}"
LABEL="$1"; shift
until mkdir "$LOCK" 2>/dev/null; do sleep 30; done
echo "stat-census | $LABEL | pid $$ | $(date -u +%FT%TZ)" > "$LOCK/owner.txt"
trap 'rm -rf "$LOCK"' EXIT
"$@"
