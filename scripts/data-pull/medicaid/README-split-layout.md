# Stub + `_suppressed` companion layout for the ACS health-insurance generators (a7)

`pull_acs_hi.py` and `pull_acs_ext.py` used to write every row of a file into one `<name>.json` through `common.write_rows_capped`.
Re-running them after the 2026-12-24 shard-budget decision would therefore have put the suppressed-only cells back into the main
files (and, for place, zcta and tract, written files over the 25 MiB Cloudflare limit) until `wiring/split-suppressed.mjs` was run again.

They now call `common.write_rows_split`, which writes the layout that is already deployed:

| file | holds |
|---|---|
| `<name>.json` | cells that have a value (`[]`, 2 bytes, when there are none: the stub) |
| `<name>_suppressed.json` | suppressed-only cells (value null and suppressed or a suppression reason); not written when there are none |
| `<stem>_<year>.json` and `<stem>_<year>_suppressed.json` | the same pair, one per year, used when either file would pass the 20 MiB cap (`FILE_CAP_BYTES`) |

* The routing names (`out_name` in each generator) are unchanged from before: they match the files in `public/data` today.
* The suppressed test is the one in `split-suppressed.mjs` (`common.is_suppressed_only`).
* No file over 25 MiB (`HARD_LIMIT_BYTES`) is ever written: every output is built and size-checked in memory first, and a refusal writes nothing.
  A name that is already one year (`..._legacy18_suppressed_2013`) cannot be split by year, so it raises instead.
* Checked against the deployed files: feeding the deployed main + companion rows of 11 representative files, and of the
  `acs5_suppressed_place` and `acs5_suppressed_zcta` series (26 files each), through the writer into a scratch folder reproduces every file byte for byte.
  `split-suppressed.mjs` stays valid and idempotent on the new output (it finds nothing left to move).
* Tests: `python -X utf8 scripts/data-pull/medicaid/test_medicaid.py` (25 tests; the 10 new ones in `TestSplitLayout` and `TestGeneratorWiring` failed before the change).

## How to reverse

The change is four files, all under `scripts/data-pull/medicaid/`: `common.py` (adds `HARD_LIMIT_BYTES`, `is_suppressed_only`, `write_rows_split`; `write_rows_capped` is left in place and
`reshard_oversized.py` still uses it), `pull_acs_hi.py` and `pull_acs_ext.py` (an `out_name` helper and the final write call), `test_medicaid.py` (two test classes).

* Not committed yet: `git checkout -- scripts/data-pull/medicaid/common.py scripts/data-pull/medicaid/pull_acs_hi.py scripts/data-pull/medicaid/pull_acs_ext.py scripts/data-pull/medicaid/test_medicaid.py`, then delete this file.
* Once committed: `git revert <commit>`.
* Nothing in `public/data` was written or changed by this fix, so there is no data to restore. To go back to the old behaviour only in a generator,
  change `c.write_rows_split(` to `c.write_rows_capped(` in its last loop and re-run `wiring/split-suppressed.mjs` on the written files.
