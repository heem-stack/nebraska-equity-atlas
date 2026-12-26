"""Series catalogue for the BEA Regional pull (topic-econ-dev-bea): which table/line becomes which indicator id.

One indicator id per BEA table line that has its own meaning. Lines that are published again, with the same meaning, in a second table
(for example CAINC30 wages and salaries = CAINC4 line 50) are NOT staged twice: they are listed in DUP_LINES and the verifier proves
they are numerically identical (so nothing is lost and no id is duplicated).
Tiers: 'core' = rows may go in the state shard (headline series); 'detail' = county rows plus a separate state_detail file.
"""
import re
from bea_lib import slug

SRC_BEA = "U.S. Bureau of Economic Analysis (BEA), Regional Economic Accounts"

# Lines of CAINC4/5N/6N/30 etc. that repeat a line of another table with the same meaning (verified equal by 20_verify.py)
DUP_LINES = {
    ("CAINC4", 10): "CAINC1:1", ("CAINC4", 20): "CAINC1:2", ("CAINC4", 30): "CAINC1:3",
    ("CAINC30", 10): "CAINC1:1", ("CAINC30", 45): "CAINC4:45", ("CAINC30", 50): "CAINC4:47", ("CAINC30", 90): "CAINC4:46",
    ("CAINC30", 100): "CAINC1:2", ("CAINC30", 110): "CAINC1:3", ("CAINC30", 180): "CAINC4:35", ("CAINC30", 190): "CAINC4:50",
    ("CAINC30", 200): "CAINC4:60", ("CAINC30", 201): "CAINC4:61", ("CAINC30", 202): "CAINC4:38", ("CAINC30", 210): "CAINC4:70",
    ("CAINC30", 220): "CAINC4:71", ("CAINC30", 230): "CAINC4:72",
    ("CAINC4", 62): "CAINC4:38",
    ("CAINC5N", 10): "CAINC1:1", ("CAINC5N", 20): "CAINC1:2", ("CAINC5N", 30): "CAINC1:3", ("CAINC5N", 35): "CAINC4:35",
    ("CAINC5N", 36): "CAINC4:36", ("CAINC5N", 37): "CAINC4:37", ("CAINC5N", 38): "CAINC4:38", ("CAINC5N", 42): "CAINC4:42",
    ("CAINC5N", 45): "CAINC4:45", ("CAINC5N", 46): "CAINC4:46", ("CAINC5N", 47): "CAINC4:47", ("CAINC5N", 50): "CAINC4:50",
    ("CAINC5N", 60): "CAINC4:60", ("CAINC5N", 61): "CAINC4:61", ("CAINC5N", 62): "CAINC4:38", ("CAINC5N", 70): "CAINC4:70",
    ("CAINC5N", 71): "CAINC4:71", ("CAINC5N", 72): "CAINC4:72",
    ("CAINC6N", 5): "CAINC4:50", ("CAINC6N", 6): "CAINC4:60", ("CAINC6N", 7): "CAINC4:61", ("CAINC6N", 8): "CAINC4:38",
    ("CAGDP1", 1): "CAGDP9:1", ("CAGDP1", 2): "CAGDP8:1", ("CAGDP1", 3): "CAGDP2:1",
    ("CAINC35", 1000): "CAINC4:47",   # different vintage (2023) -> not staged; CAINC4 line 47 is the current series
    ("CAINC45", 340): "CAINC4:71", ("CAINC45", 370): "CAINC5N:81",   # farm proprietors' income / farm earnings: 2023 vintage copies of newer series
    ("SAINC1", 1): "CAINC1:1", ("SAINC1", 2): "CAINC1:2", ("SAINC1", 3): "CAINC1:3",
    ("SAINC50", 10): "CAINC1:1", ("SAINC50", 20): "CAINC1:2", ("SAINC50", 30): "CAINC1:3",
}

# CAINC5N/6N/CAEMP25N lines at 2-digit NAICS sector level (or a government/farm/nonfarm subtotal): used for derived shares
SECTOR_LINES = {81, 82, 90, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 1100, 1200, 1300, 1400, 1500, 1600, 1700, 1800, 1900, 2000, 2001, 2002, 2010}
JOBS_SECTOR_LINES = {20, 40, 70, 80, 90, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 1100, 1200, 1300, 1400, 1500, 1600, 1700, 1800, 1900, 2000, 2001, 2002, 2010}

HEADLINE = {  # (spec, line) -> (id suffix, label base)
    ("cainc1", 1): ("personal_income", "Personal income"),
    ("cainc1", 2): ("population", "Population (Census Bureau mid-year estimate)"),
    ("cainc1", 3): ("per_capita_personal_income", "Per capita personal income"),
    ("sarpp", 1): ("all_items", "all items"), ("sarpp", 2): ("goods", "goods"), ("sarpp", 3): ("services_housing", "services: housing"),
    ("sarpp", 4): ("services_utilities", "services: utilities"), ("sarpp", 5): ("services_other", "services: other"),
    ("marpp", 1): ("all_items", "all items"), ("marpp", 2): ("goods", "goods"), ("marpp", 3): ("services_housing", "services: housing"),
    ("marpp", 4): ("services_utilities", "services: utilities"), ("marpp", 5): ("services_other", "services: other"),
    ("sarpi", 1): ("real_personal_income", "Real personal income, price-parity adjusted"),
    ("sarpi", 2): ("real_per_capita_personal_income", "Real per capita personal income, price-parity adjusted"),
    ("sarpi", 3): ("real_personal_consumption_expenditures", "Real personal consumption expenditures, price-parity adjusted"),
    ("sarpi", 4): ("real_per_capita_personal_consumption_expenditures", "Real per capita personal consumption expenditures, price-parity adjusted"),
    ("sairpd", 1): ("implicit_regional_price_deflator", "Implicit regional price deflator"),
    ("mairpd", 1): ("implicit_regional_price_deflator", "Implicit regional price deflator, metro area"),
    ("sqinc1", 1): ("personal_income", ""), ("sqinc1", 2): ("population", ""), ("sqinc1", 3): ("per_capita_personal_income", ""),
    ("sqgdp1", 1): ("real_gdp", ""), ("sqgdp1", 2): ("real_gdp_quantity_index", ""), ("sqgdp1", 3): ("gdp", ""),
}

CORE_LINES = {
    "cainc1": {1, 2, 3},
    "cainc4": {11, 12, 35, 36, 37, 38, 42, 45, 46, 47, 50, 60, 61, 70, 71, 72},
    "cainc30": {60, 70, 80, 120, 130, 140, 150, 160, 170},
    "cainc5n": {81, 82, 90, 2000},
    "cainc6n": {1},
    "caemp25n": {10, 20, 40},
    "cainc35": {2000, 2110, 2210, 2310, 2330, 2400},
    "cainc45": {10, 150, 290},
    "cagdp2": {"All industry total", "Private industries", "Government and government enterprises"},
    "cagdp9": {"All industry total", "Private industries", "Government and government enterprises"},
    "cagdp8": {"All industry total"},
    "cagdp11": {"All industry total"},
    "cainc91": set(),
    "sarpp": {1, 2, 3, 4, 5}, "sarpi": {1, 2, 3, 4}, "sairpd": {1},
    "sainc30x": {240, 290},
}

# direction: higher_better for income / earnings / GDP levels and real growth; neutral for composition, components, flows, prices
HIGHER_BETTER = {
    "cainc1": {1, 3}, "cainc4": {11, 35, 45, 46, 50, 70}, "cainc5n": {82, 90},
    "cagdp2": {"All industry total", "Private industries"}, "cagdp9": {"All industry total", "Private industries"},
    "cagdp11": {"All industry total"}, "sarpi": {1, 2, 3, 4}, "cainc6n": {1, 82, 90}, "sainc30x": {290, 300}, "caemp25n": {10, 20},
}


def nice(desc):
    d = re.sub(r"^(Plus|Less|Equals):\s*", "", desc.strip())
    d = d.replace("(thousands of dollars)", "").replace("(millions of dollars)", "").replace("(dollars)", "")
    d = re.sub(r"\s*\((thousands|millions) of dollars[^)]*\)", "", d)
    d = d.replace("(midperiod, persons)", "").replace(", seasonally adjusted", "")
    d = re.sub(r"\((thousands|millions) of (chained|constant) \(?2017\)? ?dollars\)", "", d)
    d = re.sub(r"\(thousands of current dollars\)|\(millions of current dollars\)|\(number of jobs\)|\(persons\)", "", d)
    d = re.sub(r"\s+", " ", d).strip(" ,")
    return d


def suffix_for(dollars, unit_text):
    if dollars == "nominal":
        return "(BEA, current dollars)"
    if dollars == "real":
        return "(BEA, chained 2017 dollars)" if "chained" in unit_text else "(BEA, constant 2017 dollars)"
    if unit_text == "Quantity index":
        return "(BEA, index 2017 = 100)"
    if unit_text == "Index":
        return "(BEA, U.S. = 100)"
    if unit_text == "Percentage points":
        return "(BEA, percentage points)"
    if unit_text == "Percent change":
        return "(BEA, percent change)"
    if unit_text == "Number of jobs":
        return "(BEA, number of jobs)"
    if unit_text == "Number of persons":
        return "(BEA)"
    return "(BEA)"


# spec: key -> dict(table, stem, member, idp, geos, label_prefix, subtopic, family, skip_dup_table, state_series)
#   geos: 'cs' county + state rows from the table's own 31000 row; 's' state only; 'c' county only; 'm' CBSA
SPECS = [
    dict(key="cainc1", table="CAINC1", stem="CAINC1", idp="econdev_bea_cainc1", geos="cs", prefix="", subtopic="personal_income", family="income"),
    dict(key="cainc4", table="CAINC4", stem="CAINC4", idp="econdev_bea_cainc4", geos="cs", prefix="", subtopic="personal_income", family="income"),
    dict(key="cainc30", table="CAINC30", stem="CAINC30", idp="econdev_bea_cainc30", geos="cs", prefix="", subtopic="personal_income", family="income"),
    dict(key="cainc91", table="CAINC91", stem="CAINC91", idp="econdev_bea_cainc91", geos="c", prefix="Gross flow of earnings: ", subtopic="commuting_earnings", family="income"),
    dict(key="cainc35", table="CAINC35", stem="CAINC35", idp="econdev_bea_cainc35", geos="cs", prefix="Transfer receipts: ", subtopic="transfer_receipts", family="income", stale=True),
    dict(key="cainc45", table="CAINC45", stem="CAINC45", idp="econdev_bea_cainc45", geos="cs", prefix="Farm income and expenses: ", subtopic="farm_income", family="income", stale=True),
    dict(key="cainc5n", table="CAINC5N", stem="CAINC5N", idp="econdev_bea_cainc5n", geos="cs", prefix="Earnings by place of work: ", subtopic="earnings_by_industry", family="earnings"),
    dict(key="cainc6n", table="CAINC6N", stem="CAINC6N", idp="econdev_bea_cainc6n", geos="cs", prefix="Compensation of employees: ", subtopic="compensation_by_industry", family="compensation"),
    dict(key="caemp25n", table="CAEMP25N", stem="CAEMP25N", idp="econdev_bea_caemp25n", geos="cs", prefix="Jobs: ", subtopic="employment_by_industry", family="jobs", stale=True),
    dict(key="cagdp2", table="CAGDP2", stem="CAGDP2", idp="econdev_bea_cagdp2", geos="cs", prefix="GDP: ", subtopic="gdp_by_industry", family="gdp"),
    dict(key="cagdp9", table="CAGDP9", stem="CAGDP9", idp="econdev_bea_cagdp9", geos="cs", prefix="Real GDP: ", subtopic="gdp_by_industry_real", family="gdp"),
    dict(key="cagdp8", table="CAGDP8", stem="CAGDP8", idp="econdev_bea_cagdp8", geos="cs", prefix="Real GDP quantity index: ", subtopic="gdp_by_industry_real", family="gdp"),
    dict(key="cagdp11", table="CAGDP11", stem="CAGDP11", idp="econdev_bea_cagdp11_contribution_to_percent_change", geos="cs", prefix="Contribution to percent change in real GDP: ", subtopic="gdp_by_industry_real", family="gdp"),
    dict(key="cagdp1", table="CAGDP1", stem="CAGDP1", idp="econdev_bea_cagdp1", geos="cs", prefix="", subtopic="gdp_summary", family="gdp"),   # all lines are duplicates (verification only)
    # state-only series (SAINC / SAGDP / SARPP ...)
    dict(key="sainc30x", table="SAINC", stem="SAINC30", idp="econdev_bea_sainc30", geos="s", prefix="State series: ", subtopic="personal_income", family="state",
         only_lines={91, 92, 93, 94, 95, 96, 97, 171, 172, 173, 240, 250, 260, 290, 300}),
    dict(key="sainc35", table="SAINC", stem="SAINC35", idp="econdev_bea_sainc35", geos="s", prefix="State series, transfer receipts: ", subtopic="transfer_receipts", family="state", skip_lines={1000}),
    dict(key="sainc50", table="SAINC", stem="SAINC50", idp="econdev_bea_sainc50", geos="s", prefix="State series, personal taxes and disposable income: ", subtopic="personal_taxes", family="state", skip_lines={10, 20, 30}),
    dict(key="sainc11", table="SAINC", stem="SAINC11", idp="econdev_bea_sainc11_contribution_to_change", geos="s", prefix="Contribution to percent change in personal income: ", subtopic="personal_income_change", family="state"),
    dict(key="sainc12", table="SAINC", stem="SAINC12", idp="econdev_bea_sainc12_income_change", geos="s", prefix="Personal income change: ", subtopic="personal_income_change", family="state"),
    dict(key="sagdp2x", table="SAGDP", stem="SAGDP2", idp="econdev_bea_sagdp2", geos="s", prefix="State GDP detail: ", subtopic="gdp_by_industry", family="state", extra_only=True),
    dict(key="sagdp9x", table="SAGDP", stem="SAGDP9", idp="econdev_bea_sagdp9", geos="s", prefix="State real GDP detail: ", subtopic="gdp_by_industry_real", family="state", extra_only=True),
    dict(key="sagdp3", table="SAGDP", stem="SAGDP3", idp="econdev_bea_sagdp3", geos="s", prefix="Taxes on production and imports less subsidies: ", subtopic="gdp_components", family="state", totals_only=True),
    dict(key="sagdp4", table="SAGDP", stem="SAGDP4", idp="econdev_bea_sagdp4", geos="s", prefix="Compensation of employees (GDP component): ", subtopic="gdp_components", family="state", totals_only=True),
    dict(key="sagdp5", table="SAGDP", stem="SAGDP5", idp="econdev_bea_sagdp5", geos="s", prefix="Subsidies: ", subtopic="gdp_components", family="state", totals_only=True),
    dict(key="sagdp6", table="SAGDP", stem="SAGDP6", idp="econdev_bea_sagdp6", geos="s", prefix="Taxes on production and imports: ", subtopic="gdp_components", family="state", totals_only=True),
    dict(key="sagdp7", table="SAGDP", stem="SAGDP7", idp="econdev_bea_sagdp7", geos="s", prefix="Gross operating surplus: ", subtopic="gdp_components", family="state", totals_only=True),
    dict(key="sapce1", table="SAPCE", stem="SAPCE1", idp="econdev_bea_sapce1", geos="s", prefix="Personal consumption expenditures: ", subtopic="consumption", family="state"),
    dict(key="sapce2", table="SAPCE", stem="SAPCE2", idp="econdev_bea_sapce2", geos="s", prefix="Per capita personal consumption expenditures: ", subtopic="consumption", family="state"),
    dict(key="sarpp", table="SARPP", stem="SARPP", member="SARPP_STATE_2008_2025.csv", idp="econdev_bea_sarpp", geos="s", prefix="Regional price parity: ", subtopic="price_parities", family="state"),
    dict(key="sarpi", table="SARPP", stem="SARPI", member="SARPI_STATE_2008_2025.csv", idp="econdev_bea_sarpi", geos="s", prefix="", subtopic="price_parities", family="state"),
    dict(key="sairpd", table="SARPP", stem="SAIRPD", member="SAIRPD_STATE_2008_2025.csv", idp="econdev_bea_sairpd", geos="s", prefix="", subtopic="price_parities", family="state"),
    dict(key="marpp", table="MARPP", stem="MARPP", member="MARPP_MSA_2008_2025.csv", idp="econdev_bea_marpp", geos="m", prefix="Metro area regional price parity: ", subtopic="price_parities", family="cbsa"),
    dict(key="mairpd", table="MARPP", stem="MAIRPD", member="MAIRPD_MSA_2008_2025.csv", idp="econdev_bea_mairpd", geos="m", prefix="", subtopic="price_parities", family="cbsa"),
]
SPEC = {s["key"]: s for s in SPECS}

QUARTERLY = [
    dict(key="sqinc1", table="SQINC", stem="SQINC1", idp="econdev_bea_sqinc1", prefix="Quarterly state series: ", subtopic="quarterly"),
    dict(key="sqgdp1", table="SQGDP", stem="SQGDP1", idp="econdev_bea_sqgdp1", prefix="Quarterly state series: ", subtopic="quarterly"),
]

SHARES_INCOME = [  # (id suffix, label, numerator (table,line), denominator (table,line), direction)
    ("net_earnings_of_personal_income", "Net earnings by place of residence as a share of personal income (BEA)", ("CAINC4", 45), ("CAINC4", 10)),
    ("dividends_interest_rent_of_personal_income", "Dividends, interest, and rent as a share of personal income (BEA)", ("CAINC4", 46), ("CAINC4", 10)),
    ("transfer_receipts_of_personal_income", "Personal current transfer receipts as a share of personal income (BEA)", ("CAINC4", 47), ("CAINC4", 10)),
    ("wages_of_earnings", "Wages and salaries as a share of earnings by place of work (BEA)", ("CAINC4", 50), ("CAINC4", 35)),
    ("supplements_of_earnings", "Supplements to wages and salaries as a share of earnings by place of work (BEA)", ("CAINC4", 60), ("CAINC4", 35)),
    ("proprietors_income_of_earnings", "Proprietors' income as a share of earnings by place of work (BEA)", ("CAINC4", 70), ("CAINC4", 35)),
]


def line_id(spec, rec, taken):
    """Readable, unique id suffix for a table line."""
    key = (spec["key"], rec["line"])
    if key in HEADLINE:
        return HEADLINE[key][0]
    base = slug(nice(rec["desc"]))
    if not base:
        base = f"line_{rec['line']}"
    if base in taken:
        base = f"{base}_l{rec['line']}"
    return base
