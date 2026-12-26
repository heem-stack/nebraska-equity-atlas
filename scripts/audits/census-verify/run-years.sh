#!/usr/bin/env bash
# Every vintage 2010-latest (ACS 5-year then ACS 1-year), state/county/place first, then ZCTA/tract for a subset. Cached; shares the 4 req/s budget across processes.
# Usage: bash run-years.sh <xtag>
cd "$(dirname "$0")/../../.."
S=${CENSUS_VERIFY_SCRATCH:-C:/Users/meeha/gate-scratch/stat-verify/stat-census}
X=${1:-v5}
N="node --max-old-space-size=${HEAP_MB:-3072}"   # protocol rule 2: above 3072 only after measuring (perf.json peakRssMB)
L="bash scripts/audits/census-verify/with-lock.sh"; R=scripts/audits/census-verify; T="--extract-tag=$X"
ALL=2010,2011,2012,2013,2014,2015,2016,2017,2018,2019,2020,2021,2022,2023,2024
log() { echo "[$(date +%H:%M:%S)] $*" >> $S/years.log; }
log start
$L "census-verify run.mjs" $N $R/run.mjs --extract-only $T --families=hde,hsi,civic,econ,hde1,econ1,cfg >> $S/years.log 2>&1; log extracted
$L "census-verify run.mjs" $N $R/run.mjs --phase=y5-state-county --resume --families=hde,hsi,civic,econ,cfg --levels=state,county --years=$ALL --no-extract $T >> $S/years.log 2>&1; log y5-state-county
$L "census-verify run.mjs" $N $R/run.mjs --phase=y5-place --resume --families=hde,hsi,civic,econ,cfg --levels=place --years=$ALL --no-extract $T >> $S/years.log 2>&1; log y5-place
$L "census-verify run.mjs" $N $R/run.mjs --phase=y1 --resume --families=hde1,econ1 --levels=state,county,place --years=2010,2011,2012,2013,2014,2015,2016,2017,2018,2019,2021,2022,2023,2024,2025 --no-extract $T >> $S/years.log 2>&1; log y1
$L "census-verify run.mjs" $N $R/run.mjs --phase=y5-zcta-tract --resume --families=hde,hsi,civic,econ,cfg --levels=zcta,tract --years=2012,2016,2017,2021,2022,2023 --no-extract $T >> $S/years.log 2>&1; log y5-zcta-tract
echo YEARS_DONE >> $S/years.log
