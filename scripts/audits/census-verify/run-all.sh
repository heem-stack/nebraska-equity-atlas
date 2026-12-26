#!/usr/bin/env bash
# Full verification (re-runnable; raw responses are cached key-free under the scratch dir, so reruns are cheap).
# ONE harness process at a time (the 4 req/s limiter is per process).   Usage: bash run-all.sh [years] [acs1-years]
cd "$(dirname "$0")/../../.."
S=${CENSUS_VERIFY_SCRATCH:-C:/Users/meeha/gate-scratch/stat-verify/stat-census}
Y=${1:-2010,2014,2019,2024}
Y1=${2:-2010,2014,2019,2024,2025}
N="node --max-old-space-size=${HEAP_MB:-3072}"   # protocol rule 2: above 3072 only after measuring (perf.json peakRssMB)
L="bash scripts/audits/census-verify/with-lock.sh"
R=scripts/audits/census-verify
T=--extract-tag=${XTAG:-v3}
log() { echo "[$(date +%H:%M:%S)] $*" >> $S/all.log; }
log start
$L "census-verify run.mjs" $N $R/run.mjs --extract-only $T --families=hde,hsi,civic,econ,hde1,econ1 >> $S/all.log 2>&1
$L "census-verify run.mjs" $N $R/run.mjs --phase=acs-state-county --families=hde,hsi,civic,econ,cfg --levels=state,county --years=$Y --no-extract $T >> $S/all.log 2>&1; log acs-state-county
$L "census-verify run.mjs" $N $R/run.mjs --phase=acs1 --families=hde1,econ1 --levels=state,county,place --years=$Y1 --no-extract $T >> $S/all.log 2>&1; log acs1
$L "census-verify other.mjs" $N $R/other.mjs --families=dec,pep,sahie,saipe --levels=state,county,place,tract >> $S/all.log 2>&1; log other
$L "census-verify home-stats.mjs" $N $R/home-stats.mjs >> $S/all.log 2>&1; log home
$L "census-verify curated-xcheck.mjs" $N $R/curated-xcheck.mjs >> $S/all.log 2>&1; log curated
$L "census-verify range-scan.mjs" $N $R/range-scan.mjs >> $S/all.log 2>&1; log range
$L "census-verify geo-check.mjs" $N $R/geo-check.mjs >> $S/all.log 2>&1; log geo
$L "census-verify subject-xcheck.mjs" $N $R/subject-xcheck.mjs --years=2024,2022 --levels=state,county,place --tag=${XTAG:-v3} >> $S/all.log 2>&1; log xcheck
$L "census-verify raw-vs-shard.mjs" $N $R/raw-vs-shard.mjs --levels=state,county --years=2014,2024 --tag=${XTAG:-v3} >> $S/all.log 2>&1; log layer
$L "census-verify run.mjs" $N $R/run.mjs --phase=acs-place-zcta-tract --families=hde,hsi,civic,econ,cfg --levels=place,zcta,tract --years=$Y --no-extract $T >> $S/all.log 2>&1; log acs-place-zcta-tract
$L "census-verify report.mjs" $N $R/report.mjs >> $S/all.log 2>&1; $N $R/series-coverage.mjs >> $S/all.log 2>&1; log report
echo ALL_DONE >> $S/all.log
