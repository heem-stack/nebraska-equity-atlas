"""ACS poverty by race: B17001A-I / B17001 (all ages) and B17020A-I / B17020 (children under 18).
poverty rate = below poverty (002) / poverty-status universe (001); child poverty = under-18 below / under-18 universe."""
import _cli, acs_race_core as C

def derive(cv, race):
    p, m = C.prop(cv.get(2, (None, None)), cv.get(1, (None, None)))
    return [("acs_poverty_rate_v2", p, m, cv.get(2, (None,))[0], cv.get(1, (None,))[0], "percent", "rate", "economics")]

SPEC = {"base": "B17001", "allbase": "B17001", "cells": [1, 2], "derive": derive}
if __name__ == "__main__":
    _cli.main(SPEC, "b17001", "geo_indicators_economics_acs5_poverty",
              ["acs_poverty_rate_v2"], "B17001A-I, B17001", "percent 0-100", "scripts/data-pull/economics/b17001_poverty.py")
