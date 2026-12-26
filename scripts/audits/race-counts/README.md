# race-counts audit (session topic-race-counts)

Read-only verification of every population / count / share BY RACE the Nebraska Equity Atlas serves against the Census API (Decennial PL 94-171, ACS 5-year and 1-year B01001 race iterations, B02001, B03002, PEP charv). Never writes `public/data`.
Reuses the key-safe client in `../census-verify/lib` (key read in-process from `.env.local`, never printed or cached, <= 4 req/s). Raw key-free API responses cache under `C:\Users\meeha\gate-scratch\stat-verify\topic-race-counts\cache`.

Run (ONE process at a time): `bash scripts/audits/race-counts/run-all.sh` then `node scripts/audits/race-counts/report.mjs` (writes fix-reports\race-counts-ledger.csv and race-counts-summary.json). ACS 1-year: `node acs-counts.mjs --survey=acs1 --levels=state,county,place`.

| script | what |
|---|---|
| extract.mjs | pulls the served race-count series from geo_shards into scratch JSONL |
| acs-counts.mjs | acs5/acs1_b01001_population, all levels/vintages, two code paths (B01001x vs B02001/B03002) + MOE |
| dec-pep.mjs | decennial counts+shares (P2), PEP vintage 2025 counts+shares, shares sum to 100; writes dec-store.json (P1+P2 for every geography) |
| misc-series.mjs | DEM001, population.race_share_2023, black_population, population_white, racial_composition, acs_racial_composition_zcta: which basis each matches |
| typed-values.mjs | typed values in analyze_supplemental_data, cna supplement, canonical_extended(_allrace) |
| zcta-concentration.mjs | zcta_black_population_concentration.json vs API and independent percentile |
| small-area-profile.mjs, par-denominator.mjs, basis-and-zero.mjs, zero-rows.mjs, white-basis.mjs | reliability profile, PAR% denominator overlap, statewide Black by source/basis + ACS zeros vs exact decennial, omitted exact zeros |
| build-fixture.mjs | writes __tests__/fixtures/race-counts-exact.json (authoritative values used by __tests__/race-counts.test.ts) |
| inventory.md | screen/string/data inventory (58 surfaces) |
