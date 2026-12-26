#!/usr/bin/env bash
# Full ACS 5-year pull for the demographics topic, newest vintage first. Re-runnable (cached).
cd "$(dirname "$0")/../../.."
for geo in state county place tract zcta; do
  node scripts/data-pull/demographics/pull_acs.mjs --survey acs5 --geo $geo || echo "FAILED geo=$geo"
done
