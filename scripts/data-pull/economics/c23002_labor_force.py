"""ACS 5-year labor force by race: C23002A-I (race iterations) + B23025 (all races).

CORRECTED replacement for the broken `acs_unemployment_rate` in geo_indicators_acs_allrace_county.json.
Root cause of the old field: it was computed as (C23002X_005 + C23002X_010) / (C23002X_003 + C23002X_008),
i.e. B23025 cell positions (005 = unemployed, 003 = civilian labor force) applied to the C23002 layout.
C23002 cells: 001 total | 002 male | 003 M16-64 | 004 in LF | 005 Armed Forces | 006 civilian LF |
 007 employed | 008 unemployed | 009 NILF | 010 M65+ | 011 in LF | 012 employed | 013 unemployed | 014 NILF |
 015 female | 016 F16-64 | 017 in LF | 018 AF | 019 civilian LF | 020 employed | 021 unemployed | 022 NILF |
 023 F65+ | 024 in LF | 025 employed | 026 unemployed | 027 NILF
Correct: unemployment = (008+013+021+026) / (006+011+019+024)  [unemployed / civilian labor force]
         LFPR         = (004+011+017+024) / 001                  [in labor force / population 16+]
         EPR          = (007+012+020+025) / 001                  [civilian employed / population 16+]
Usage: python c23002_labor_force.py [--levels state,county,place] [--years 2015-2024] [--out NAME]
"""
import acs_race_core as C
import _lib as L

CELLS = list(range(1, 28))
UNEMP, CLF = [8, 13, 21, 26], [6, 11, 19, 24]
INLF, EMP, POP = [4, 11, 17, 24], [7, 12, 20, 25], [1]


def derive_c23002(cv, race):
    u, c = C.ssum(cv, UNEMP), C.ssum(cv, CLF)
    lf, emp, pop = C.ssum(cv, INLF), C.ssum(cv, EMP), C.ssum(cv, POP)
    out = []
    p, m = C.prop(u, c)
    out.append(("acs_unemployment_rate_v2", p, m, u[0], c[0], "percent", "rate", "economics"))
    p, m = C.prop(lf, pop)
    out.append(("acs_labor_force_participation_rate", p, m, lf[0], pop[0], "percent", "rate", "workforce"))
    p, m = C.prop(emp, pop)
    out.append(("acs_employment_population_ratio", p, m, emp[0], pop[0], "percent", "rate", "workforce"))
    return out


def derive_b23025(cv, race):
    # B23025: 001 pop16+, 002 in LF, 003 civilian LF, 004 employed, 005 unemployed, 006 AF, 007 NILF
    g = lambda i: cv.get(i, (None, None))
    out = []
    p, m = C.prop(g(5), g(3))
    out.append(("acs_unemployment_rate_v2", p, m, g(5)[0], g(3)[0], "percent", "rate", "economics"))
    p, m = C.prop(g(2), g(1))
    out.append(("acs_labor_force_participation_rate", p, m, g(2)[0], g(1)[0], "percent", "rate", "workforce"))
    p, m = C.prop(g(4), g(1))
    out.append(("acs_employment_population_ratio", p, m, g(4)[0], g(1)[0], "percent", "rate", "workforce"))
    return out


def derive(cv, race):
    return derive_b23025(cv, race) if race == "all" else derive_c23002(cv, race)


SPEC = {"base": "C23002", "allbase": "B23025", "cells": CELLS, "allcells": list(range(1, 8)),
        "alltable": "B23025", "derive": derive}

if __name__ == "__main__":
    import _cli
    _cli.main(SPEC, "c23002", "geo_indicators_economics_acs5_labor",
              ["acs_unemployment_rate_v2", "acs_labor_force_participation_rate", "acs_employment_population_ratio"],
              "C23002A-I (+B23025 for all races)", "percent 0-100", "scripts/data-pull/economics/c23002_labor_force.py")
