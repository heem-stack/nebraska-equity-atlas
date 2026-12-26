"""One-off re-stage after the stat-datawriter batch 2 gate findings (2026-12-24). Uses cached source responses only (no new downloads):
  1. wells: rebuild nea_env_water_well_share (CDC publishes the percent measure as a 0-1 fraction; stored x100 as percent_0_100);
  2. derived race exposure: rebuild (top-quintile PM2.5 share replaces the fixed-cut share; zero-percent / high-MOE cells suppressed);
  3. NOAA climate: merge the 1895-1969 and 1970-latest files into one shard-bound file (1990-latest) + history download companion;
  4. every other staged file: ZERO_PCT_HIGH_MOE rule, years before 1990 moved to environment_<name>_history_download.json, year-range names renamed.
All writes are atomic (stage.write_rows). Run under heavy.lock: python -I scripts/data-pull/environment/apply_gate_fixes.py"""
import glob
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(__file__))
from common import OUT  # noqa: E402
import stage  # noqa: E402

PFX = 'geo_indicators_environment_'


def load(fn):
    return json.load(open(os.path.join(OUT, fn), encoding='utf-8'))


def main():
    t0 = time.time()
    report = {}
    import pull_water_epht as w
    rw, dropped = w.build_wells()
    n = stage.write_rows(PFX + 'water_epht_wells_tract.json', rw, {'source': w.SRC, 'geo_levels': ['tract'], 'script': 'scripts/data-pull/environment/pull_water_epht.py'})
    w.meta_wells()
    report['wells'] = n
    import derive_race_exposure as d
    d.main()
    # NOAA climate: merge the two old files
    old = [PFX + 'noaa_climate_county_1895_1969.json', PFX + 'noaa_climate_county_1970_latest.json']
    if all(os.path.exists(os.path.join(OUT, f)) for f in old):
        rows = load(old[0]) + load(old[1])
        n = stage.write_rows(PFX + 'noaa_climate_county.json', rows, {'source': 'NOAA NCEI nClimDiv county dataset', 'geo_levels': ['county'], 'script': 'scripts/data-pull/environment/pull_noaa.py'})
        for f in old:
            os.remove(os.path.join(OUT, f))
        report['noaa_climate_county'] = n
    done = {'water_epht_wells_tract', 'derived_race_exposure_county', 'derived_race_exposure_state', 'noaa_climate_county'}
    for p in sorted(glob.glob(os.path.join(OUT, PFX + '*.json'))):
        fn = os.path.basename(p)
        if fn[len(PFX):-5] in done:
            continue
        rows = json.load(open(p, encoding='utf-8'))
        z = stage.apply_zero_pct_rule(rows)
        pre = sum(1 for r in rows if r['year'] < stage.SHARD_MIN_YEAR)
        if not z and not pre and fn == stage.shard_name(fn, rows):
            continue
        n = stage.write_rows(fn, rows, {'source': 'unchanged', 'script': 'scripts/data-pull/environment/apply_gate_fixes.py'})
        report[fn] = {'zero_pct_suppressed': z, 'moved_to_history': pre, 'kept_rows': n}
    report['elapsed_s'] = round(time.time() - t0)
    print(json.dumps(report, indent=1))


if __name__ == '__main__':
    main()
