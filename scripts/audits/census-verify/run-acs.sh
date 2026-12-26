#!/usr/bin/env bash
# ACS 5-year phases only (state/county, then place/zcta/tract) on the current extract. Usage: bash run-acs.sh [years]
cd "$(dirname "$0")/../../.."
S=${CENSUS_VERIFY_SCRATCH:-C:/Users/meeha/gate-scratch/stat-verify/stat-census}
Y=${1:-2010,2014,2019,2024}
N="node --max-old-space-size=${HEAP_MB:-3072}"   # protocol rule 2: above 3072 only after measuring (perf.json peakRssMB)
L="bash scripts/audits/census-verify/with-lock.sh"; R=scripts/audits/census-verify; T=--extract-tag=${XTAG:-v3}
$L "census-verify run.mjs" $N $R/run.mjs --phase=acs-state-county --families=hde,hsi,civic,econ,cfg --levels=state,county --years=$Y --no-extract $T >> $S/acs.log 2>&1
$L "census-verify run.mjs" $N $R/run.mjs --phase=acs-place-zcta-tract --families=hde,hsi,civic,econ,cfg --levels=place,zcta,tract --years=$Y --no-extract $T >> $S/acs.log 2>&1
$L "census-verify report.mjs" $N $R/report.mjs >> $S/acs.log 2>&1; $N $R/series-coverage.mjs >> $S/acs.log 2>&1
echo ACS_DONE >> $S/acs.log
