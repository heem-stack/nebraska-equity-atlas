#!/usr/bin/env bash
# Machine-wide heavy lock (machine-efficiency protocol rule 1): run ONE command while holding fix-reports/heavy.lock, release on exit.
# Usage: bash with-lock.sh "<step label>" <command...>
# Never removes another owner's lock (a stale lock, older than 3 h with its pid gone, is handled by hand and noted in the report).
LOCK="${HEAVY_LOCK:-C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports/heavy.lock}"
OWNER="${LOCK_OWNER:-source-verify}"
LABEL="$1"; shift
until mkdir "$LOCK" 2>/dev/null; do sleep 30; done
printf 'owner: %s\nstep: %s\npid: %s\nutc: %s\n' "$OWNER" "$LABEL" "$$" "$(date -u +%FT%TZ)" > "$LOCK/owner.txt"
trap 'rm -rf "$LOCK"' EXIT
"$@"
