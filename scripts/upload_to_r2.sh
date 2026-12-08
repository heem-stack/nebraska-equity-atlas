#!/usr/bin/env bash
set -e
DB_PATH="C:/Users/meeha/Desktop/State of Black Nebraska/pipeline/output/iter.duckdb"
npx wrangler r2 object put iter-db/iter.duckdb --file "$DB_PATH"
npx wrangler r2 object put iter-db/canonical_extended.json --file public/data/canonical_extended.json
npx wrangler r2 object put iter-db/canonical_extended_allrace.json --file public/data/canonical_extended_allrace.json
npx wrangler r2 object put iter-db/geo_summary.json --file public/data/geo_summary.json
npx wrangler r2 object put iter-db/geo_crosswalk.json --file public/data/geo_crosswalk.json
echo "All 5 files uploaded to iter-db."
