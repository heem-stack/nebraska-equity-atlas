"""Read-only verification of the sanity-review UNVERIFIED ABS year gaps against the Census API (fresh cache tag sanity_verify; key read in-process, never printed)."""
import json, sys
import common as K
import abs as A
K.use_cache("sanity_verify")
out = {}

def q(path, get, extra, tag):
    p = {"get": get, "for": "state:31"}; p.update(extra)
    try:
        return K.census(path, p, tag)
    except RuntimeError as e:
        return {"error": str(e)[:120]}

# 1) ABSCB operating status (CEASEOPS) and ABSCBO field of study (FLDEDUC) / item-not-reported, all-owner total, state
for ds, own, cnt, topic, race, eth in (("abscb", "BUSCHAR,BUSCHAR_LABEL", "FIRMPDEMP,FIRMPDEMP_S", "CEASEOPS", "RACE_GROUP", "ETH_GROUP"),
                                        ("abscbo", "OWNCHAR,OWNCHAR_LABEL", "OWNPDEMP,OWNPDEMP_S", "FLDEDUC", "OWNER_RACE", "OWNER_ETH")):
    for vint in range(2017, 2025):
        nv = "NAICS2017" if vint < 2022 else "NAICS2022"
        sx = "SEX,VET_GROUP" if ds == "abscb" else "OWNER_SEX,OWNER_VET"
        rs = q(f"{vint}/{ds}", f"NAME,YEAR,QDESC,QDESC_LABEL,{own},{race},{eth},{sx},{cnt},{nv}", {nv: "00"}, f"{ds}{vint}")
        if isinstance(rs, dict):
            out[f"{ds}{vint}"] = rs; continue
        rows = [r for r in rs if r.get("QDESC") == topic or r.get("QDESC_LABEL", "").upper().startswith(topic)]
        # keep all-owner total rows only
        tot = [r for r in rows if (r.get(race), r.get(eth)) == ("00", "001")]
        out[f"{ds}{vint}"] = {"rows_total": len(rs), "topic_rows_all_owner": [(r.get(own.split(',')[0]), r.get(own.split(',')[1]), r.get(cnt.split(',')[0]), r.get(cnt.split(',')[1])) for r in tot]}

# 2) ABSCS owner groups: veteran / ethnicity at state, race all
for vint in (2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024):
    nv = A.naics_var(vint)
    rs = q(f"{vint}/abscs", f"NAME,YEAR,RACE_GROUP,ETH_GROUP,SEX,VET_GROUP,FIRMPDEMP,FIRMPDEMP_F,EMP,EMP_F,{nv}", {nv: "00"}, f"abscs{vint}_owner")
    if isinstance(rs, dict):
        out[f"abscs_owner{vint}"] = rs; continue
    sel = [(r["RACE_GROUP"], r["ETH_GROUP"], r["SEX"], r["VET_GROUP"], r["FIRMPDEMP"], r.get("FIRMPDEMP_F"), r["EMP"], r.get("EMP_F")) for r in rs
           if r["RACE_GROUP"] == "00" and ((r["VET_GROUP"] != "001" and r["SEX"] == "001" and r["ETH_GROUP"] == "001") or (r["ETH_GROUP"] in ("028", "029") and r["SEX"] == "001" and r["VET_GROUP"] == "001"))]
    out[f"abscs_owner{vint}"] = {"rows_total": len(rs), "vet_eth_rows": sel}

# 3) ABSCS sector 11 and 55, race all, state
for vint in range(2017, 2025):
    nv = A.naics_var(vint)
    rs = q(f"{vint}/abscs", f"NAME,YEAR,RACE_GROUP,ETH_GROUP,FIRMPDEMP,FIRMPDEMP_F,EMP,EMP_F,{nv}", {nv: "*", "INDLEVEL": "2"}, f"abscs{vint}_sector")
    if isinstance(rs, dict):
        out[f"abscs_sector{vint}"] = rs; continue
    out[f"abscs_sector{vint}"] = {"rows_total": len(rs), "naics_present": sorted({r[nv] for r in rs}),
        "sec11_55_all": [(r[nv], r["FIRMPDEMP"], r.get("FIRMPDEMP_F"), r["EMP"], r.get("EMP_F")) for r in rs if r[nv] in ("11", "55") and (r["RACE_GROUP"], r["ETH_GROUP"]) == ("00", "001")]}
json.dump(out, open("../.cache/econ_dev/sanity_verify_abs.json", "w"), indent=1)
print("done", len(out))
