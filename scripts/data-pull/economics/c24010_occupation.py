"""ACS occupation mix by race: C24010A-I / C24010 (civilian employed 16+). share = (male+female) in group / total employed."""
import _cli, acs_race_core as C

GROUPS = {"management_business_science_arts": (3, 9), "service": (4, 10), "sales_office": (5, 11),
          "natural_resources_construction_maintenance": (6, 12), "production_transportation": (7, 13)}

GROUPS_ALL = {"management_business_science_arts": (3, 39), "service": (19, 55), "sales_office": (27, 63),
              "natural_resources_construction_maintenance": (30, 66), "production_transportation": (34, 70)}

def derive(cv, race):
    tot = cv.get(1, (None, None)); out = []
    for k, (m, f) in (GROUPS_ALL if race == "all" else GROUPS).items():
        n = C.ssum(cv, [m, f]); p, mo = C.prop(n, tot)
        out.append((f"acs_occupation_share_{k}", p, mo, n[0], tot[0], "percent", "rate", "workforce"))
    return out

SPEC = {"base": "C24010", "allbase": "C24010", "cells": [1, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13], "allcells": [1, 3, 19, 27, 30, 34, 39, 55, 63, 66, 70], "derive": derive}
if __name__ == "__main__":
    _cli.main(SPEC, "c24010", "geo_indicators_workforce_acs5_occupation", [f"acs_occupation_share_{k}" for k in GROUPS],
              "C24010A-I, C24010", "percent 0-100", "scripts/data-pull/economics/c24010_occupation.py", default_years="2019-2024")
