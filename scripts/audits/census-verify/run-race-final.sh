#!/usr/bin/env bash
# RACE-CODE FINAL PASS (stat-datawriter-race-1 / stat-census-5): re-extract the served shards after the datawriter's full rebuild, then
#   1 targeted: bachelor_degree_rate / owner_occupancy_rate (place 2022, shard tree) and unemployment_rate (legacy city file) incl. AIAN refill + missing AIAN cells
#   2 race-letter scan over every series with a verified formula (all letters A-I vs the served race, state/county/place 2010,2014,2019,2024 + zcta/tract 2019,2024)
#   3 formula-free race-equality screen over EVERY shard (all levels)
#   4 twin re-key check (HEAD vs now) + harness on the 29 sibling places
# ONE heavy lock for the whole pass (machine-efficiency protocol). Usage: bash run-race-final.sh [<extract-tag, default v5>]
cd "$(dirname "$0")/../../.."
S=${CENSUS_VERIFY_SCRATCH:-C:/Users/meeha/gate-scratch/stat-verify/stat-census}
X=${1:-v5}; R=scripts/audits/census-verify; N="node --max-old-space-size=${HEAP_MB:-3072}"
FAM=hde,hsi,civic,econ,hde1,econ1,cfg
log() { echo "[$(date +%H:%M:%S)] $*" >> $S/race-final.log; }
quiet() {   # wait (inside the lock) until no shard file was written for 3 minutes: never read a half-rebuilt tree
  for i in $(seq 1 20); do
    A=$(node -e "const fs=require('fs'),p=require('path');let m=0;for(const l of ['state','county','place','zcta','tract']){const d='public/data/geo_shards/'+l;for(const f of fs.readdirSync(d)){const t=fs.statSync(p.join(d,f)).mtimeMs;if(t>m)m=t}}console.log(Math.round((Date.now()-m)/1000))")
    [ "$A" -ge 180 ] && return 0; sleep 60
  done
}
job() {
  quiet
  log start
  $N $R/run.mjs --extract-only --extract-tag=$X --families=$FAM >> $S/race-final.log 2>&1; log "extract $X"
  $N $R/extract-ids.mjs --tag=race5 --levels=place --ids=unemployment_rate,bachelor_degree_rate,owner_occupancy_rate --force >> $S/race-final.log 2>&1
  $N $R/extract-legacy.mjs --file=geo_indicators_city.json --level=place --tag=legacy_city --ids=unemployment_rate >> $S/race-final.log 2>&1; log "targeted extracts"
  $N $R/run.mjs --families=cfg --levels=place --years=2022 --ids=bachelor_degree_rate,owner_occupancy_rate --extract-tag=race5 --no-extract --phase=race-bach-owner >> $S/race-final.log 2>&1
  $N $R/run.mjs --families=cfg --levels=place --years=2022 --ids=unemployment_rate --extract-tag=legacy_city --no-extract --phase=race-unemp >> $S/race-final.log 2>&1
  $N $R/race-letter-scan.mjs --tag=race5 --levels=place --years=2022 --ids=bachelor_degree_rate,owner_occupancy_rate --name=aian-bach-owner >> $S/race-final.log 2>&1
  $N $R/race-letter-scan.mjs --tag=legacy_city --levels=place --years=2022 --ids=unemployment_rate --name=aian-unemp >> $S/race-final.log 2>&1
  for I in bachelor_degree_rate owner_occupancy_rate; do $N $R/aian-missing.mjs --tag=race5 --id=$I >> $S/aian-missing.jsonl 2>> $S/race-final.log; done
  $N $R/aian-missing.mjs --tag=legacy_city --id=unemployment_rate >> $S/aian-missing.jsonl 2>> $S/race-final.log; log "targeted checks"
  $N $R/race-letter-scan.mjs --tag=$X --families=$FAM --levels=state,county,place --years=2010,2014,2019,2024 --name=all-spec-series-scp >> $S/race-final.log 2>&1; log "letter scan state/county/place"
  $N $R/race-letter-scan.mjs --tag=$X --families=$FAM --levels=zcta,tract --years=2019,2024 --name=all-spec-series-zt >> $S/race-final.log 2>&1; log "letter scan zcta/tract"
  $N $R/race-equality-screen.mjs >> $S/race-final.log 2>&1; log "equality screen"
  $N $R/twin-check.mjs >> $S/race-final.log 2>&1
  $N $R/extract-gids.mjs --tag=twins29 --level=place --from-twins >> $S/race-final.log 2>&1
  $N $R/run.mjs --families=$FAM --levels=place --years=2010,2011,2014,2019,2024 --extract-tag=twins29 --no-extract --phase=twins29 >> $S/race-final.log 2>&1; log "twin check"
  echo RACE_FINAL_DONE >> $S/race-final.log
}
if [ -n "$NO_LOCK" ]; then job; else bash $R/with-lock.sh "census-verify race-code final pass" bash -c "$(declare -f job log quiet); S='$S'; X='$X'; R='$R'; N='$N'; FAM='$FAM'; job"; fi
