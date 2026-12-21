"""ACS Gini index of income inequality, B19083 (all races only: the Census publishes no race-iterated Gini)."""
import _cli, acs_race_core as C

def derive(cv, race):
    v = cv.get(1, (None, None))
    return [("acs_gini_index", v[0], v[1], None, None, "index", "median", "economics")]

SPEC = {"base": "B19083", "allbase": "B19083", "races": ["all"], "cells": [1], "derive": derive}
if __name__ == "__main__":
    _cli.main(SPEC, "b19083", "geo_indicators_economics_acs5_gini", ["acs_gini_index"], "B19083", "index 0-1",
              "scripts/data-pull/economics/b19083_gini.py")
