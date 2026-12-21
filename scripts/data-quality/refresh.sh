#!/usr/bin/env bash
# Full data-quality cycle: profile -> registry -> fixes (registry-aware flags) -> profile -> registry -> manifest -> validate.
# Run from the repo root:  bash scripts/data-quality/refresh.sh [--update-baseline]
set -e
node --max-old-space-size=10000 scripts/data-quality/profile.mjs > /dev/null
node scripts/data-quality/build-registry.mjs --cached
node scripts/data-quality/apply-fixes.mjs
node --max-old-space-size=10000 scripts/data-quality/profile.mjs > /dev/null
node scripts/data-quality/build-registry.mjs --cached
node scripts/data-quality/build-manifest.mjs --cached
node --max-old-space-size=10000 scripts/data-quality/validate.mjs "$@"
node scripts/data-quality/build-rei-scores.mjs
node scripts/data-quality/build-rei-inputs.mjs > /dev/null
