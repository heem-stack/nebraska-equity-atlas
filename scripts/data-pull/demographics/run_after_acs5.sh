#!/usr/bin/env bash
# Waits for the ACS 5-year plan to finish (last file written: acs5_zcta_2010), then pulls ACS 1-year (state, county, place) so only one request stream runs at a time.
cd "$(dirname "$0")/../../.."
until [ -f scripts/data-pull/.cache/demographics/rows/acs5_zcta_2010.cov.json ]; do sleep 120; done
sleep 30
for geo in state county place; do node scripts/data-pull/demographics/pull_acs.mjs --survey acs1 --geo $geo || echo "FAILED acs1 $geo"; done
