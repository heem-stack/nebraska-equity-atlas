#!/bin/bash
# Re-runs every gate on the assembled health/social_services/infrastructure files (lint, strict intake validate, own validator).
cd "$(dirname "$0")/../../.."
L=scripts/data-pull/.cache/health_social_infra
mkdir -p $L
: > $L/lint_all.log
for f in $(ls public/data | grep -E "^geo_indicators_(health|social_services|infrastructure)_(acs5|sahie)"); do
  echo "=== $f" >> $L/lint_all.log
  node --max-old-space-size=4000 scripts/data-pull/wiring/lint-new-file.mjs $f >> $L/lint_all.log 2>&1
done
: > $L/intake.log
for o in health_acs5 health_sahie social_services_acs5 infrastructure_acs5; do node scripts/data-quality/intake.mjs --only=$o >> $L/intake.log 2>&1; done
python -I scripts/data-pull/health_social_infra/validate.py > $L/validate_run.log 2>&1
python -I scripts/data-pull/health_social_infra/zcta_coverage.py >> $L/validate_run.log 2>&1
echo GATES_DONE >> $L/validate_run.log
