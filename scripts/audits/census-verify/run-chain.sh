#!/usr/bin/env bash
# Sequential verification chain. ONE harness process at a time (the 4 req/s limiter is per process).
# Usage: bash run-chain.sh [years]      (default years 2010,2014,2019,2024)
cd "$(dirname "$0")/../../.."
S=${CENSUS_VERIFY_SCRATCH:-C:/Users/meeha/gate-scratch/stat-verify/stat-census}
Y=${1:-2010,2014,2019,2024}
N="node --max-old-space-size=6144"
R=scripts/audits/census-verify
$N $R/home-stats.mjs >> $S/chain.log 2>&1
$N $R/other.mjs --families=dec,pep --levels=state,county,place,tract >> $S/chain.log 2>&1
$N $R/run.mjs --phase=acs-state-county --families=hde,hsi,civic,econ --levels=state,county --years=$Y --no-extract >> $S/chain.log 2>&1
$N $R/run.mjs --phase=acs-place-zcta-tract --families=hde,hsi,civic,econ --levels=place,zcta,tract --years=$Y --no-extract >> $S/chain.log 2>&1
echo CHAIN_DONE >> $S/chain.log
