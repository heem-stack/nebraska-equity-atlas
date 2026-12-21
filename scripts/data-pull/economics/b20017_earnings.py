"""ACS median earnings by race and sex: B20017A-I / B20017. cells: 001 all workers, 003 male FTYR, 006 female FTYR.
earnings_ratio_f_m = female FTYR median / male FTYR median (gender wage gap, within race)."""
import _cli, acs_race_core as C

def derive(cv, race):
    a, m, f = cv.get(1, (None, None)), cv.get(3, (None, None)), cv.get(6, (None, None))
    bad = any(x[0] in (2499.0, 250001.0) for x in (f, m) if x[0] is not None)   # open-ended Census brackets: ratio meaningless
    r, rm = (None, None) if bad else C.ratio(f, m)
    out = [("acs_median_earnings_all_workers", a[0], a[1], None, None, "usd", "median", "economics"),
           ("acs_median_earnings_ftyr_male", m[0], m[1], None, None, "usd", "median", "economics"),
           ("acs_median_earnings_ftyr_female", f[0], f[1], None, None, "usd", "median", "economics"),
           ("acs_earnings_ratio_female_to_male_ftyr", r, rm, f[0], m[0], "ratio", "ratio", "economics")]
    return out

SPEC = {"base": "B20017", "allbase": "B20017", "cells": [1, 3, 6], "derive": derive}
if __name__ == "__main__":
    _cli.main(SPEC, "b20017", "geo_indicators_economics_acs5_earnings",
              ["acs_median_earnings_all_workers", "acs_median_earnings_ftyr_male", "acs_median_earnings_ftyr_female",
               "acs_earnings_ratio_female_to_male_ftyr"], "B20017A-I, B20017", "usd; ratio 0-2",
              "scripts/data-pull/economics/b20017_earnings.py")
