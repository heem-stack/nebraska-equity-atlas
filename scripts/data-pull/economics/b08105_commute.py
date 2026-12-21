"""ACS means of transportation to work by race: B08105A-I; all races from B08301. share of workers 16+."""
import _cli, acs_race_core as C

MAP_R = {"drove_alone": 2, "carpooled": 3, "public_transit": 4, "worked_from_home": 7}
MAP_ALL = {"drove_alone": 3, "carpooled": 4, "public_transit": 10, "worked_from_home": 21}

def derive(cv, race):
    mp = MAP_ALL if race == "all" else MAP_R
    tot = cv.get(1, (None, None)); out = []
    for k, c in mp.items():
        n = cv.get(c, (None, None)); p, m = C.prop(n, tot)
        out.append((f"acs_commute_share_{k}", p, m, n[0], tot[0], "percent", "rate", "workforce"))
    return out

SPEC = {"base": "B08105", "allbase": "B08301", "cells": [1, 2, 3, 4, 7], "allcells": [1, 3, 4, 10, 21],
        "alltable": "B08301", "derive": derive}
if __name__ == "__main__":
    _cli.main(SPEC, "b08105", "geo_indicators_workforce_acs5_commute", [f"acs_commute_share_{k}" for k in MAP_R],
              "B08105A-I, B08301", "percent 0-100", "scripts/data-pull/economics/b08105_commute.py", default_years="2019-2024")
