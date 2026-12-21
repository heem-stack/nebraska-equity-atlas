"""ACS SNAP receipt by race of householder: B22005A-I; all households from B22003. rate = received / total households."""
import _cli, acs_race_core as C

def derive(cv, race):
    p, m = C.prop(cv.get(2, (None, None)), cv.get(1, (None, None)))
    return [("acs_snap_receipt_rate", p, m, cv.get(2, (None,))[0], cv.get(1, (None,))[0], "percent", "rate", "economics")]

SPEC = {"base": "B22005", "allbase": "B22003", "alltable": "B22003", "cells": [1, 2], "derive": derive}
if __name__ == "__main__":
    _cli.main(SPEC, "b22005", "geo_indicators_economics_acs5_snap", ["acs_snap_receipt_rate"],
              "B22005A-I, B22003", "percent 0-100", "scripts/data-pull/economics/b22005_snap.py", default_years="2015-2024")
