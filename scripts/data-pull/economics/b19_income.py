"""ACS income by race: median household income B19013, per capita income B19301, median family income B19113 (A-I + total).
Dollars are inflation-adjusted to the vintage year (ACS convention); NOT comparable across vintages without CPI adjustment.
Usage: python b19_income.py B19013|B19301|B19113 [--levels ...] [--years ...]"""
import sys
import _cli, acs_race_core as C

IDS = {"B19013": "acs_median_household_income_v2", "B19301": "acs_per_capita_income_v2", "B19113": "acs_median_family_income_v2"}
SLUG = {"B19013": "median_hh_income", "B19301": "per_capita_income", "B19113": "median_family_income"}


def make_spec(T):
    def derive(cv, race):
        v = cv.get(1, (None, None))
        return [(IDS[T], v[0], v[1], None, None, "usd", "median", "economics")]
    return {"base": T, "allbase": T, "cells": [1], "derive": derive}


SPECS = {T: make_spec(T) for T in IDS}

if __name__ == "__main__":
    T = sys.argv.pop(1)
    _cli.main(SPECS[T], T.lower(), f"geo_indicators_economics_acs5_{SLUG[T]}", [IDS[T]], f"{T}A-I, {T}",
              "usd (nominal vintage-year dollars)", f"scripts/data-pull/economics/b19_income.py {T}")
