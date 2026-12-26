"""Statistics of U.S. Businesses (SUSB) 2011-2021: Nebraska firms, establishments, employment and payroll by ENTERPRISE (firm) employment size, all industries.

Source: Census open bulk files https://www2.census.gov/programs-surveys/susb/datasets/<year>/us_state_naics_detailedsizes_<year>.txt (the SUSB API was retired; the
Census Bureau publishes no county SUSB and no SUSB for 2022 or later at state level: ledger rows say so; 2010 has no firm-size table).
State, NAICS '--' (all industries) only; the enterprise size classes are the file's own (ENTRSIZE). An enterprise (firm) with establishments in several
states is counted in EACH state it operates in, so state firm counts do not add up to the national total; the file's cells carry Census noise (EMPLFL_N / PAYRFL_N G/H/J).
Payroll is published in $1,000 NOMINAL dollars (converted). No race detail (race of owner: abs.py / sbo.py).
"""
import csv, io, sys, time, urllib.request
import common as K

SRC = "U.S. Census Bureau, Statistics of U.S. Businesses (SUSB), state by enterprise employment size"
BASE = "https://www2.census.gov/programs-surveys/susb/datasets"
NOISE = {"G": "noise_under_2pct", "H": "noise_2_to_5pct", "J": "noise_5pct_or_more"}


def declare(st):
    d = "SUSB enterprise (firm) counts: a firm operating in several states is counted in each state."
    st.declare("econdev_susb_firms_by_enterprise_size", "Firms by enterprise employment size (SUSB)", "count", 0, "neutral", "Statistics of U.S. Businesses: firms with paid employees by total employment of the whole enterprise (the measure field names the class). " + d, SRC, "none", "No race detail in the source.", False, "n/a", "business_by_size")
    st.declare("econdev_susb_establishments_by_enterprise_size", "Establishments by enterprise employment size (SUSB)", "count", 0, "neutral", "Statistics of U.S. Businesses: establishments of firms in each enterprise employment-size class.", SRC, "none", "No race detail in the source.", False, "n/a", "business_by_size")
    st.declare("econdev_susb_employment_by_enterprise_size", "Employment by enterprise employment size (SUSB)", "count", 0, "neutral", "Statistics of U.S. Businesses: paid employees (March 12) at firms in each enterprise employment-size class.", SRC, "none", "No race detail in the source.", False, "n/a", "business_by_size")
    st.declare("econdev_susb_annual_payroll_by_enterprise_size", "Annual payroll by enterprise employment size (SUSB)", "usd", 0, "neutral", "Statistics of U.S. Businesses: annual payroll of firms in each enterprise employment-size class, NOMINAL dollars of the data year (published in $1,000, converted).", SRC, "none", "No race detail in the source.", False, "nominal", "business_by_size")


def get(url, dest):
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 1000:
        return dest
    for a in range(4):
        try:
            time.sleep(0.3)
            req = urllib.request.Request(url, headers={"User-Agent": "nebraska-equity-atlas-research/1.0"})
            dest.write_bytes(urllib.request.urlopen(req, timeout=180).read())
            return dest
        except Exception as e:  # noqa
            err = str(e)[:80]; time.sleep(2 ** a)
    raise RuntimeError(f"download failed {url}: {err}")


def run(years=range(2011, 2022)):
    K.use_cache("susb")
    st = K.Stage("susb"); declare(st)
    for y in years:
        p = get(f"{BASE}/{y}/us_state_naics_detailedsizes_{y}.txt", K.CACHE_ROOT / "susb" / f"detailedsizes_{y}.txt")
        rd = csv.DictReader(io.StringIO(p.read_text(encoding="latin-1")))
        n = 0
        for r in rd:
            if r["STATE"] != "31" or r["NAICS"] != "--":
                continue
            lab = r["ENTRSIZEDSCR"].split(":", 1)[-1].strip()
            lab = {"Total": "All firm sizes"}.get(lab, lab)
            code = r["ENTRSIZE"]
            for ind, var, mult, unit, fl in (("econdev_susb_firms_by_enterprise_size", "FIRM", None, "count", None), ("econdev_susb_establishments_by_enterprise_size", "ESTB", None, "count", None),
                                           ("econdev_susb_employment_by_enterprise_size", "EMPL", None, "count", "EMPLFL_N"), ("econdev_susb_annual_payroll_by_enterprise_size", "PAYR", 1000, "usd", "PAYRFL_N")):
                raw = r.get(var)
                v = K.num(raw)
                v = v * mult if (v is not None and mult) else v
                nf = (r.get(fl) or "").strip() if fl else ""
                suppressed = v is None or nf in ("D", "S")
                st.add(ind, st.meta[ind]["label"], "state", "31", "Nebraska", y, None if suppressed else v, unit, f"SUSB-{y}", "SUSB", "all", measure=lab, vintage=str(y),
                       flag=nf or None, quality=NOISE.get(nf), extra={"source_code": code},
                       reason=("withheld_flag_" + nf) if (suppressed and nf) else ("not_published" if suppressed else None))
            n += 1
        print("susb", y, n, "size classes", flush=True)
    return st


if __name__ == "__main__":
    st = run()
    st.write("geo_indicators_econdev_susb_state_2011_2021.json", "scripts/data-pull/econ_dev/susb.py", SRC, "us_state_naics_detailedsizes_<year>.txt, NAICS '--'",
             "State only (SUSB has no county tables); firms are counted in every state they operate in")
    st.ledger(K.NOTES / "coverage-ledger-econ-dev-susb.csv")
