#!/bin/bash
# Per-file gates for a list of files (one name per line): preregister-check, strict validate, lint-new-file. Output: TSV file<TAB>pre<TAB>validate<TAB>lint exit codes.
cd "$(dirname "$0")/../../.."
L=scripts/data-pull/.cache/health_social_infra
: > $L/gate_result.tsv
while read -r f; do f=${f%$'\r'}
  [ -z "$f" ] && continue
  node --max-old-space-size=4000 scripts/data-quality/preregister-check.mjs public/data/$f > /dev/null 2>&1; a=$?
  node --max-old-space-size=4000 scripts/data-quality/validate.mjs --file public/data/$f > /dev/null 2>&1; b=$?
  node --max-old-space-size=4000 scripts/data-pull/wiring/lint-new-file.mjs $f > /dev/null 2>&1; c=$?
  printf "%s\t%s\t%s\t%s\n" "$f" $a $b $c >> $L/gate_result.tsv
done < $L/gate_files.txt
echo GATES_DONE >> $L/gate_result.tsv
