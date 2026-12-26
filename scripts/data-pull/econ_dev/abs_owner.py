"""ABS and NES-D owner detail beyond the single race row: owner SEX, owner VETERAN status and owner ETHNICITY (non-Hispanic race groups), each crossed with the
owner race groups where the Census publishes the cell. Nebraska state, county and place, vintages 2017-2024.

Why: abs.py stages White as 'White alone, any ethnicity'. The Census also publishes White, Black, AIAN, Asian and NHPI owners that are NOT Hispanic (ETH_GROUP 029),
so a White non-Hispanic comparison basis (consistent with the ACS race iterations used elsewhere on the site) exists for business ownership; and race x sex
(for example Black women-owned employer firms). Each row's `measure` names the dimension: 'Owner sex: Female-owned', 'Owner veteran status: Veteran-owned',
'Owner ethnicity: Non-Hispanic'. race_group is the owner race group (all, white, black, aian, asian, nhpi, hispanic). Groups overlap and are never summed.
A cell the Census flags (S, D, X, N ...) is null, never 0. Dollars NOMINAL (published in $1,000).
"""
import collections, json, sys
import common as K
import abs as A

LAB_SEX = {"002": "Owner sex: Female-owned", "003": "Owner sex: Male-owned", "004": "Owner sex: Equally male- and female-owned"}
LAB_VET = {"002": "Owner veteran status: Veteran-owned", "004": "Owner veteran status: Nonveteran-owned", "003": "Owner veteran status: Equally veteran- and nonveteran-owned"}
LAB_ETH = {"029": "Owner ethnicity: Non-Hispanic", "028": "Owner ethnicity: Equally Hispanic and non-Hispanic"}
RACES = {"00": "all", "30": "white", "40": "black", "50": "aian", "60": "asian", "70": "nhpi"}
IDS = (("econdev_abs_employer_firms_by_owner_group", "Employer firms by owner race and owner sex, veteran status or ethnicity", "count", "FIRMPDEMP", None, "abscs"),
       ("econdev_abs_employer_employment_by_owner_group", "Employees of employer firms by owner race and owner sex, veteran status or ethnicity", "count", "EMP", None, "abscs"),
       ("econdev_abs_employer_receipts_by_owner_group", "Sales/receipts of employer firms by owner race and owner sex, veteran status or ethnicity", "usd", "RCPPDEMP", 1000, "abscs"),
       ("econdev_abs_nonemployer_firms_by_owner_group", "Nonemployer firms by owner race and owner sex, veteran status or ethnicity", "count", "FIRMNOPD", None, "absnesd"),
       ("econdev_abs_nonemployer_receipts_by_owner_group", "Receipts of nonemployer firms by owner race and owner sex, veteran status or ethnicity", "usd", "RCPNOPD", 1000, "absnesd"))


def declare(st):
    for ind, lab, unit, var, mult, ds in IDS:
        st.declare(ind, lab, unit, 0, "higher_better",
                   f"{'Annual Business Survey' if ds == 'abscs' else 'Nonemployer Statistics by Demographics'}: {lab.split(' by ')[0].lower()} for the owner group named in the measure field (owner sex, veteran status or non-Hispanic ethnicity) within an owner race group. "
                   "Owner groups overlap and are never summed. " + ("NOMINAL dollars (published in $1,000)." if unit == "usd" else ""),
                   A.SRC_CS if ds == "abscs" else A.SRC_ND, "owner_race_and_ethnicity",
                   A.RACE_NOTE + " Non-Hispanic rows use ETH_GROUP 029 (race alone, not Hispanic); the Hispanic race group is any race.", False, "nominal" if unit == "usd" else "n/a", "business_ownership_by_owner_group")


def fetch_all(ds, vint, gf, gi):
    nv = A.naics_var(vint)
    var = "FIRMPDEMP,FIRMPDEMP_F,FIRMPDEMP_S,EMP,EMP_F,EMP_S,RCPPDEMP,RCPPDEMP_F,RCPPDEMP_S" if ds == "abscs" else "FIRMNOPD,FIRMNOPD_F,RCPNOPD,RCPNOPD_F"
    p = {"get": f"NAME,YEAR,RACE_GROUP,ETH_GROUP,SEX,VET_GROUP,{var},{nv}", "for": gf, nv: "00"}
    if gi:
        p["in"] = gi
    return K.census(f"{vint}/{ds}", p, f"{ds}{vint}_owner")


def run():
    K.use_cache("abs")
    st = K.Stage("abs_owner"); declare(st)
    bridge = K.ne_places()
    for vint in range(2017, 2025):
        for gt, gf, gi in (("state", "state:31", None), ("county", "county:*", "state:31"), ("place", "economic place:*", "state:31")):
            for ds in ("abscs", "absnesd"):
                try:
                    rs = fetch_all(ds, vint, gf, gi)
                except RuntimeError as e:
                    print("fail", ds, vint, gt, str(e)[:60], file=sys.stderr); continue
                n = 0
                for r in rs:
                    rg, eg, sx, vt = r["RACE_GROUP"], r["ETH_GROUP"], r["SEX"], r["VET_GROUP"]
                    measure = race = None
                    if sx in LAB_SEX and vt == "001" and eg == "001" and rg in RACES:
                        measure, race = LAB_SEX[sx], RACES[rg]
                    elif sx in LAB_SEX and vt == "001" and (rg, eg) == ("00", "020"):
                        measure, race = LAB_SEX[sx], "hispanic"
                    elif vt in LAB_VET and sx == "001" and eg == "001" and rg in RACES:
                        measure, race = LAB_VET[vt], RACES[rg]
                    elif vt in LAB_VET and sx == "001" and (rg, eg) == ("00", "020"):
                        measure, race = LAB_VET[vt], "hispanic"
                    elif eg in LAB_ETH and sx == "001" and vt == "001" and rg in RACES:
                        measure, race = LAB_ETH[eg], RACES[rg]
                    if measure is None:
                        continue
                    if gt == "state":
                        gid, nm = "31", "Nebraska"
                    elif gt == "county":
                        gid, nm = "31" + r["county"], r["NAME"]
                    else:
                        gid = A.place_fips(r)
                        if gid is None or gid not in bridge:
                            continue
                        nm = bridge[gid]["name"]
                    for ind, lab, unit, var, mult, dsx in IDS:
                        if dsx != ds:
                            continue
                        v, f = A.V(r, var)
                        if ind.endswith("employer_receipts_by_owner_group") and ds == "abscs" and 2018 <= vint <= 2021:
                            v, f = None, "placeholder_not_published"
                        if v is not None and mult:
                            v = v * mult
                        if gt in ("county", "place") and v == 0 and f is None and race != "all":
                            v, f = None, "zero_without_flag_treated_as_undisclosed"
                        rse, moe = A.rse_moe(r, var, v) if ds == "abscs" else (None, None)
                        st.add(ind, st.meta[ind]["label"], gt, gid, nm, int(r["YEAR"]), v, unit, A.src_label(ds, vint), ds.upper(), race, measure=measure, flag=f,
                               band=A.EMPBAND.get(f) if (var == "EMP" and f) else None, moe=moe, rse=rse, vintage=str(vint),
                               reason=(A.FLAGWHY.get(f, f"source_flag_{f}") if (v is None and f) else ("not_published" if v is None else None)),
                               extra={"moe_level": 0.9} if moe is not None else None)
                    n += 1
                print(ds, vint, gt, n, flush=True)
    return st


if __name__ == "__main__":
    st = run()
    st.write("geo_indicators_econdev_abs_owner_group_state_county_place_2017_2024.json", "scripts/data-pull/econ_dev/abs_owner.py", A.SRC_CS + "; " + A.SRC_ND,
             "ABSCS, ABSNESD owner sex, veteran status and non-Hispanic ethnicity crossed with owner race", "Owner groups overlap; never summed; adds a White/Black/... non-Hispanic owner basis")
    st.ledger(K.NOTES / "coverage-ledger-econ-dev-abs.csv")
