"""ACS child poverty by race: B17020A-I / B17020. rate = (3+4+5 below poverty, <18) / (3+4+5+11+12+13)."""
import _cli, acs_race_core as C

def derive(cv, race):
    n = C.ssum(cv, [3, 4, 5]); d = C.ssum(cv, [3, 4, 5, 11, 12, 13])
    p, m = C.prop(n, d)
    return [("acs_child_poverty_rate_v2", p, m, n[0], d[0], "percent", "rate", "economics")]

SPEC = {"base": "B17020", "allbase": "B17020", "cells": [3, 4, 5, 11, 12, 13], "derive": derive}
if __name__ == "__main__":
    _cli.main(SPEC, "b17020", "geo_indicators_economics_acs5_child_poverty",
              ["acs_child_poverty_rate_v2"], "B17020A-I, B17020", "percent 0-100", "scripts/data-pull/economics/b17001_poverty_child.py")
