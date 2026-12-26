"""ABS characteristics of businesses (ABSCB) and of business owners (ABSCBO), Nebraska state, all vintages 2017-2024.

At Nebraska state level the Census publishes these two tables ONLY for all owners combined (RACE_GROUP / OWNER_RACE = 00, ethnicity 001): there is no owner-race
breakdown for Nebraska, and no county or place detail (verified for every vintage; ledger rows say 'not publicly published'). The ABS technology / management
module (ABSMCB, 2020-2023) is also all-race and its question text is not exposed by the API (only mnemonic codes), so it is NOT staged (ledger row).
Topics staged are those whose mnemonic maps to a documented topic (business: owners, family ownership, spouses, franchise, customers, workers, operating status,
credit application, credit sources, credit received; owners: reasons, education, field of education, age, ...). The measure field reads 'Topic: category'.
Shares are Census percents of the employer firms (or owners of employer firms) that REPORTED the item; 'Total reporting' and 'Item not reported' rows are kept so the denominator is visible.
Relative/standard errors carried (rse_percent for counts; moe 90% = 1.645 x SE for percents). Year = ABS vintage (API YEAR).
"""
import collections, sys
import common as K

SRC_CB = "U.S. Census Bureau, Annual Business Survey (ABS), Characteristics of Businesses"
SRC_CBO = "U.S. Census Bureau, Annual Business Survey (ABS), Characteristics of Business Owners"
TOPIC_B = {"OWNRNUM": "Number of owners", "FAMOWN": "Family-owned", "SPOUSES": "Owned by spouses", "OPFRAN": "Operated as a franchise", "CUST": "Customers by type",
           "WORKERS": "Types of workers", "CEASEOPS": "Operating status", "CREDAPP": "Applied for new credit", "CREDSOUR": "Sources of new credit", "CREDREC": "New credit received"}
TOPIC_O = {"REASONOWN": "Reason for owning the business", "FLDEDUC": "Owner field of study", "YRACQBUS": "Year business was acquired", "EDUC": "Owner education",
           "OWNRAGE": "Owner age", "PRIORBUSTAT": "Owner prior business status", "VETSPECIFIC": "Owner veteran period of service", "DISABLED": "Owner has a disability",
           "PRIMINC": "Business is owner's primary income", "USBORN": "Owner born in the United States", "USCITIZEN": "Owner is a U.S. citizen", "DISVETRN": "Owner is a disabled veteran"}


def declare(st):
    nb = "All-race total only: the Census publishes no owner-race breakdown of this table for Nebraska."
    st.declare("econdev_abs_firms_by_characteristic", "Employer firms by business characteristic (all owners)", "count", 0, "neutral",
               "ABS Characteristics of Businesses: employer firms by a business characteristic (the measure field reads 'Topic: category'). " + nb, SRC_CB, "all_owners", nb, False, "n/a", "business_characteristics")
    st.declare("econdev_abs_firm_share_by_characteristic", "Share of employer firms by business characteristic (all owners)", "percent", 1, "neutral",
               "ABS Characteristics of Businesses: percent of employer firms reporting the characteristic (denominator = firms that answered the item). " + nb, SRC_CB, "all_owners", nb, False, "n/a", "business_characteristics")
    st.declare("econdev_abs_owners_by_characteristic", "Owners of employer firms by owner characteristic (all owners)", "count", 0, "neutral",
               "ABS Characteristics of Business Owners: number of owners of employer firms by an owner characteristic (measure field 'Topic: category'). " + nb, SRC_CBO, "all_owners", nb, False, "n/a", "owner_characteristics")
    st.declare("econdev_abs_owner_share_by_characteristic", "Share of owners of employer firms by owner characteristic (all owners)", "percent", 1, "neutral",
               "ABS Characteristics of Business Owners: percent of owners of employer firms with the characteristic (denominator = owners who answered the item). " + nb, SRC_CBO, "all_owners", nb, False, "n/a", "owner_characteristics")


def run():
    K.use_cache("abs")
    st = K.Stage("abs_characteristics"); declare(st)
    lacking = []
    for vint in range(2017, 2025):
        nv = "NAICS2017" if vint < 2022 else "NAICS2022"
        for ds, topics, cnt, pct, cnts, pcts, ind_c, ind_p, extra in (
                ("abscb", TOPIC_B, "FIRMPDEMP", "FIRMPDEMP_PCT", "FIRMPDEMP_S", "FIRMPDEMP_PCT_S", "econdev_abs_firms_by_characteristic", "econdev_abs_firm_share_by_characteristic", "RACE_GROUP,ETH_GROUP"),
                ("abscbo", TOPIC_O, "OWNPDEMP", "OWNPDEMP_PCT", "OWNPDEMP_S", "OWNPDEMP_PCT_S", "econdev_abs_owners_by_characteristic", "econdev_abs_owner_share_by_characteristic", "OWNER_RACE,OWNER_ETH")):
            ch = "BUSCHAR,BUSCHAR_LABEL" if ds == "abscb" else "OWNCHAR,OWNCHAR_LABEL"
            sex_vet = "SEX,VET_GROUP" if ds == "abscb" else "OWNER_SEX,OWNER_VET"
            try:
                rs = K.census(f"{vint}/{ds}", {"get": f"NAME,YEAR,QDESC,QDESC_LABEL,{ch},{extra},{sex_vet},{cnt},{pct},{cnts},{pcts},{nv}", "for": "state:31", nv: "00"}, f"{ds}{vint}")
            except RuntimeError as e:
                print(ds, vint, "fail", str(e)[:80], file=sys.stderr); rs = []
            if not rs:
                lacking.append((ds, vint)); continue
            n = 0
            for r in rs:
                race = r.get("RACE_GROUP", r.get("OWNER_RACE")); eth = r.get("ETH_GROUP", r.get("OWNER_ETH"))
                sx = r.get("SEX", r.get("OWNER_SEX")); vt = r.get("VET_GROUP", r.get("OWNER_VET"))
                if (race, eth, sx, vt) != ("00", "001", "001", "001"):
                    continue
                topic = topics.get(r["QDESC_LABEL"])
                if topic is None:
                    continue
                lab = (r.get("BUSCHAR_LABEL") or r.get("OWNCHAR_LABEL") or "").strip()
                code = r.get("BUSCHAR") or r.get("OWNCHAR")
                measure = f"{topic}: {lab}"
                c = K.num(r.get(cnt)); p = K.num(r.get(pct))
                pct_missing = (p == 0 and (c or 0) > 0)      # a percent of 0 beside a positive count is a not-published percent shipped as 0 (e.g. 'All firms', 'Item not reported' rows)
                if pct_missing:
                    p = None
                rse = K.num(r.get(cnts)); se = K.num(r.get(pcts))
                st.add(ind_c, st.meta[ind_c]["label"], "state", "31", "Nebraska", int(r["YEAR"]), c, "count", f"{ds.upper()}-{vint}", ds.upper(), "all", measure=measure, vintage=str(vint),
                       rse=rse, moe=None if (c is None or rse is None) else round(1.645 * c * rse / 100, 2), extra={"moe_level": 0.9, "source_code": code} if rse is not None else {"source_code": code},
                       reason=None if c is not None else "not_published")
                if p is not None or c is None or pct_missing:
                    st.add(ind_p, st.meta[ind_p]["label"], "state", "31", "Nebraska", int(r["YEAR"]), p, "percent", f"{ds.upper()}-{vint}", ds.upper(), "all", measure=measure, vintage=str(vint),
                           moe=None if (p is None or se is None) else round(1.645 * se, 2), extra={"moe_level": 0.9, "source_code": code} if se is not None else {"source_code": code},
                           reason=None if p is not None else ("percent_not_published_zero_beside_positive_count" if pct_missing else "not_published"))
                n += 1
            print(ds, vint, n, flush=True)
    return st, lacking


if __name__ == "__main__":
    st, lacking = run()
    # duplicate measure keys can occur if two categories share text: finalize raises with the first offender
    st.write("geo_indicators_econdev_abs_characteristics_state_2017_2024.json", "scripts/data-pull/econ_dev/abs_char.py", SRC_CB + "; " + SRC_CBO, "ABSCB, ABSCBO (state, all owners)",
             "All-race total only (the Census publishes no owner-race split for Nebraska); separate file for state shard budget")
    print("vintages without data:", lacking)
    st.ledger(K.NOTES / "coverage-ledger-econ-dev-abs.csv")
