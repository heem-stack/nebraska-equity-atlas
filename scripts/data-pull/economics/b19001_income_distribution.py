"""ACS household income distribution by race: B19001A-I / B19001. Shares under $25k and $100k+ (nominal vintage-year dollars).
B19001 cells: 001 total | 002 <10k | 003 10-15k | 004 15-20k | 005 20-25k | ... | 014 100-125k | 015 125-150k | 016 150-200k | 017 200k+"""
import _cli, acs_race_core as C

def derive(cv, race):
    tot = cv.get(1, (None, None)); out = []
    for ind, ids in (("acs_households_income_under_25k_share", [2, 3, 4, 5]), ("acs_households_income_100k_plus_share", [14, 15, 16, 17])):
        n = C.ssum(cv, ids); p, m = C.prop(n, tot)
        out.append((ind, p, m, n[0], tot[0], "percent", "rate", "economics"))
    return out

SPEC = {"base": "B19001", "allbase": "B19001", "cells": [1, 2, 3, 4, 5, 14, 15, 16, 17], "derive": derive}
if __name__ == "__main__":
    _cli.main(SPEC, "b19001", "geo_indicators_economics_acs5_income_distribution",
              ["acs_households_income_under_25k_share", "acs_households_income_100k_plus_share"], "B19001A-I, B19001", "percent 0-100",
              "scripts/data-pull/economics/b19001_income_distribution.py")
