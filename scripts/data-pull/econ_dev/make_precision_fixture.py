"""Builds __tests__/fixtures/econ-dev-precision-cells.json: ABS relative-standard-error cells and BDS rate-count cells re-queried from the Census API one
geography at a time (a different request shape than the stage scripts), so the jest tests in econ-dev-precision.test.ts compare the staged precision fields
with values read by another path. Keys are used in-process only and never written. Seed 20261224. Re-run only to refresh the anchors."""
import json, random
import common as K
import abs as A

OUT = K.ROOT / "__tests__" / "fixtures" / "econ-dev-precision-cells.json"
SEED = 20261224
VARS = {"abs_employer_firms": "FIRMPDEMP", "abs_employer_firm_employment": "EMP", "abs_employer_firm_payroll": "PAYANN", "abs_employer_firm_receipts": "RCPPDEMP"}


def load(name):
    return json.loads((K.DATA / name).read_text(encoding="utf-8"))


def run():
    K.use_cache("fixtures")
    rnd = random.Random(SEED)
    fx = {"note": "ABS relative standard errors and BDS rate counts re-queried per geography from api.census.gov by make_precision_fixture.py (seed 20261224, key-free).", "abs": [], "bds": []}
    rows = load("geo_indicators_econdev_abs_state_county_place_2017_2024.json")
    for ind, var in VARS.items():
        cands = [r for r in rows if r["indicator_id"] == ind and r.get("moe") is not None and r["geography_level"] in ("state", "county")]
        for r in rnd.sample(cands, min(3, len(cands))):
            vint, race, gid = r["year"], r["race_group"], r["geography_id"]
            nv = A.naics_var(vint)
            p = {"get": f"NAME,YEAR,RACE_GROUP,ETH_GROUP,SEX,VET_GROUP,{var},{var}_F,{var}_S,{nv}", "for": "state:31" if gid == "31" else f"county:{gid[2:]}", nv: "00"}
            if gid != "31":
                p["in"] = "state:31"
            api = K.census(f"{vint}/abscs", p, "fxp")
            rg, eg = A.MAP[race]
            hit = [x for x in api if x["RACE_GROUP"] == rg and x["ETH_GROUP"] == eg and x["SEX"] == "001" and x["VET_GROUP"] == "001"]
            assert len(hit) == 1, (ind, gid, vint, race, len(hit))
            h = hit[0]
            fx["abs"].append({"indicator_id": ind, "geography_id": gid, "year": vint, "race_group": race, "var": var, "unit_multiplier": 1000 if var in ("PAYANN", "RCPPDEMP") else 1,
                              "api_value": K.num(h[var]), "api_flag": h.get(var + "_F") or None, "api_rse": K.num(h[var + "_S"]),
                              "staged_value": r["value"], "staged_moe": r["moe"], "staged_rse": r["rse_percent"], "staged_moe_level": r.get("moe_level")})
    bds = load("geo_indicators_econdev_bds_state_county_2010_2023.json")
    rate_vars = {"econdev_bds_job_creation_rate": ("JOB_CREATION", "DENOM"), "econdev_bds_job_destruction_rate": ("JOB_DESTRUCTION", "DENOM"),
                 "econdev_bds_establishment_entry_rate": ("ESTABS_ENTRY", "ESTAB"), "econdev_bds_establishment_exit_rate": ("ESTABS_EXIT", "ESTAB")}
    for ind, (nvar, dvar) in rate_vars.items():
        cands = [r for r in bds if r["indicator_id"] == ind and r.get("numerator") is not None and r["value"] is not None]
        for r in rnd.sample(cands, 3):
            gid, y = r["geography_id"], r["year"]
            rate_var = {"econdev_bds_job_creation_rate": "JOB_CREATION_RATE", "econdev_bds_job_destruction_rate": "JOB_DESTRUCTION_RATE",
                        "econdev_bds_establishment_entry_rate": "ESTABS_ENTRY_RATE", "econdev_bds_establishment_exit_rate": "ESTABS_EXIT_RATE"}[ind]
            out = {"indicator_id": ind, "geography_id": gid, "year": y, "staged_value": r["value"], "staged_numerator": r["numerator"], "staged_denominator": r["denominator"], "num_var": nvar, "den_var": dvar, "api": {}}
            for yy in ((y, y - 1) if dvar == "ESTAB" else (y,)):
                p = {"get": f"YEAR,{nvar},{dvar},{rate_var}", "for": "state:31" if gid == "31" else f"county:{gid[2:]}", "YEAR": str(yy)}
                if gid != "31":
                    p["in"] = "state:31"
                a = K.census("timeseries/bds", p, "fxp")
                assert len(a) == 1, (ind, gid, yy)
                out["api"][str(yy)] = {k: K.num(a[0][k]) for k in (nvar, dvar, rate_var)}
            fx["bds"].append(out)
    OUT.write_text(json.dumps(fx, indent=1), encoding="utf-8")
    print("wrote", OUT.name, len(fx["abs"]), "abs cells", len(fx["bds"]), "bds cells")


if __name__ == "__main__":
    run()
