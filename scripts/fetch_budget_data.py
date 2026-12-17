#!/usr/bin/env python3
"""Fetch Nebraska federal spending data from USASpending.gov API v2.
Outputs public/data/budget_federal_spending.json

Top-level schema:
  {
    "metadata": { "source": str, "is_synthetic": bool, "generated": str, ... },
    "records": [...]
  }

`is_synthetic` is true whenever the real API call returned too few rows and
generate_synthetic_data()'s fallback ran instead — budget-client.tsx reads
this flag to avoid citing USASpending.gov for data that didn't come from it.

Schema per record:
  geo_fips: 5-digit county FIPS (or "31" for statewide)
  geo_name: county/state name
  geo_type: "county" | "state"
  domain: Atlas domain slug
  fiscal_year: int
  amount_usd: float
  award_count: int
"""

import json
import urllib.request
import urllib.error
import time
from pathlib import Path

BASE_URL = "https://api.usaspending.gov/api/v2"
OUTPUT_FILE = Path(__file__).parent.parent / "public" / "data" / "budget_federal_spending.json"
TIMEOUT = 30

# Contract award types (A=BPA Call, B=Purchase Order, C=Delivery Order, D=Definitive
# Contract) vs. grant/assistance award types (02-05). CFDA (Catalog of Federal Domestic
# Assistance) numbers only exist on grant/assistance awards -- a contract has no CFDA
# code at all, so spending_by_category/cfda can never classify it into a domain.
# Verified directly: for NE FY2024, the grants-only geography total ($5,917,250,540.44)
# matches the CFDA breakdown's own sum to the penny, and grants + contracts
# ($1,291,835,887.63) matches the combined (all award types) geography total exactly
# ($7,209,086,428.07). Confirms contracts are real spending, not noise, and that they
# were being silently excluded from every domain total and from the published "Total
# Federal" figure -- not fabricated data, but a real ~18% undercount for FY2024.
CONTRACT_AWARD_TYPE_CODES = ["A", "B", "C", "D"]
GRANT_AWARD_TYPE_CODES = ["02", "03", "04", "05"]
ALL_AWARD_TYPE_CODES = CONTRACT_AWARD_TYPE_CODES + GRANT_AWARD_TYPE_CODES

CFDA_DOMAIN_MAP = {
    # Health
    "93.268": "health", "93.283": "health", "93.600": "child_family_welfare",
    "93.645": "child_family_welfare", "93.658": "child_family_welfare",
    "93.667": "social_services", "93.778": "health", "93.994": "health",
    # Education
    "84.002": "education", "84.010": "education", "84.027": "education",
    "84.173": "education", "84.206": "education", "84.358": "education",
    "84.367": "education", "84.395": "education",
    # Housing
    "14.218": "housing", "14.228": "housing", "14.871": "housing",
    "14.235": "housing", "14.239": "housing",
    # Criminal Justice
    "16.523": "criminal_justice", "16.540": "criminal_justice",
    "16.575": "criminal_justice", "16.588": "criminal_justice",
    "16.593": "criminal_justice",
    # Workforce
    "17.207": "workforce", "17.258": "workforce", "17.278": "workforce",
    "17.283": "workforce",
    # Infrastructure
    "20.205": "infrastructure", "20.509": "infrastructure",
    "20.516": "infrastructure", "66.034": "infrastructure",
    # Social Services
    "93.569": "social_services", "93.575": "social_services",
    "93.596": "social_services",
}

# Prefix fallback mapping
CFDA_PREFIX_MAP = {
    "93": "health", "84": "education", "14": "housing",
    "16": "criminal_justice", "17": "workforce",
    "20": "infrastructure", "66": "infrastructure",
    "10": "social_services",
}

DOMAIN_LABELS = {
    "health": "Health",
    "education": "Education",
    "housing": "Housing",
    "criminal_justice": "Criminal Justice",
    "workforce": "Workforce",
    "infrastructure": "Infrastructure",
    "social_services": "Social Services",
    "child_family_welfare": "Child & Family Welfare",
    "other": "Other",
}

# USASpending.gov's search endpoints refuse any start_date before 2007-10-01
# (confirmed: a FY2007 query -- start 2006-10-01 -- returns HTTP 422
# "start_date falls before the earliest available search date of 2007-10-01";
# FY2008 -- start 2007-10-01 exactly -- succeeds with real data). FY2015 was
# never a real limit of the API; it was inherited from the old synthetic
# dataset's arbitrary 10-year window. Real data is available back to FY2008,
# so FISCAL_YEARS now covers the full real range instead of leaving 7 years
# of genuinely available USASpending.gov data unused.
#
# Upper bound: verified directly (2026-12-17) that FY2025 (Oct 2024-Sep 2025)
# is complete -- the state-level geography total ($8,399,322,163.36) and a
# 93/93-county breakdown both return full results with no sign of partial
# reporting. FY2026 (Oct 2025-Sep 2026, already calendar-complete by today's
# date) returns only $3,223,508,650.40 -- well below FY2024's and FY2025's
# totals despite being a full year -- consistent with USASpending.gov's known
# reporting lag (sub-award and account-level data can take months to post
# after fiscal year end), not a real spending drop. Including it now would
# draw a misleading cliff on the Year-over-Year Trend chart. FY2027 (just
# started) is obviously partial ($36M). So the real, usable upper bound today
# is FY2025; re-run this script again in a few months to pick up FY2026 once
# it has had time to finish reporting.
FISCAL_YEARS = list(range(2008, 2026))

# Nebraska county populations (2020 Decennial Census, table P1_001N).
# Verified/corrected against api.census.gov/data/2020/dec/pl directly: the
# previous hardcoded values here (and in components/budget-client.tsx's
# identical copy) were wrong for 92 of 93 counties -- not stale, factually
# incorrect (e.g. Douglas County was off by +13,199, a 2.3% error; Lincoln
# County by -1,744, -5%), while summing to within 0.2% of the correct state
# total (1,961,504), suggesting a bad single-county-level source rather than
# a wrong vintage. This matters directly: every per-capita figure on the
# Budget page (the "Least-Served County" stat, the per-capita choropleth and
# rankings) divides real spending by this table.
NE_COUNTY_POPS = {
    "31001": ("Adams", 31205), "31003": ("Antelope", 6295),
    "31005": ("Arthur", 434), "31007": ("Banner", 674),
    "31009": ("Blaine", 431), "31011": ("Boone", 5379),
    "31013": ("Box Butte", 10842), "31015": ("Boyd", 1810),
    "31017": ("Brown", 2903), "31019": ("Buffalo", 50084),
    "31021": ("Burt", 6722), "31023": ("Butler", 8369),
    "31025": ("Cass", 26598), "31027": ("Cedar", 8380),
    "31029": ("Chase", 3893), "31031": ("Cherry", 5455),
    "31033": ("Cheyenne", 9468), "31035": ("Clay", 6104),
    "31037": ("Colfax", 10582), "31039": ("Cuming", 9013),
    "31041": ("Custer", 10545), "31043": ("Dakota", 21582),
    "31045": ("Dawes", 8199), "31047": ("Dawson", 24111),
    "31049": ("Deuel", 1838), "31051": ("Dixon", 5606),
    "31053": ("Dodge", 37167), "31055": ("Douglas", 584526),
    "31057": ("Dundy", 1654), "31059": ("Fillmore", 5551),
    "31061": ("Franklin", 2889), "31063": ("Frontier", 2519),
    "31065": ("Furnas", 4636), "31067": ("Gage", 21704),
    "31069": ("Garden", 1874), "31071": ("Garfield", 1813),
    "31073": ("Gosper", 1893), "31075": ("Grant", 611),
    "31077": ("Greeley", 2188), "31079": ("Hall", 62895),
    "31081": ("Hamilton", 9429), "31083": ("Harlan", 3073),
    "31085": ("Hayes", 856), "31087": ("Hitchcock", 2616),
    "31089": ("Holt", 10127), "31091": ("Hooker", 711),
    "31093": ("Howard", 6475), "31095": ("Jefferson", 7240),
    "31097": ("Johnson", 5290), "31099": ("Kearney", 6688),
    "31101": ("Keith", 8335), "31103": ("Keya Paha", 769),
    "31105": ("Kimball", 3434), "31107": ("Knox", 8391),
    "31109": ("Lancaster", 322608), "31111": ("Lincoln", 34676),
    "31113": ("Logan", 716), "31115": ("Loup", 607),
    "31117": ("McPherson", 399), "31119": ("Madison", 35585),
    "31121": ("Merrick", 7668), "31123": ("Morrill", 4555),
    "31125": ("Nance", 3380), "31127": ("Nemaha", 7074),
    "31129": ("Nuckolls", 4095), "31131": ("Otoe", 15912),
    "31133": ("Pawnee", 2544), "31135": ("Perkins", 2858),
    "31137": ("Phelps", 8968), "31139": ("Pierce", 7317),
    "31141": ("Platte", 34296), "31143": ("Polk", 5214),
    "31145": ("Red Willow", 10702), "31147": ("Richardson", 7871),
    "31149": ("Rock", 1262), "31151": ("Saline", 14292),
    "31153": ("Sarpy", 190604), "31155": ("Saunders", 22278),
    "31157": ("Scotts Bluff", 36084), "31159": ("Seward", 17609),
    "31161": ("Sheridan", 5127), "31163": ("Sherman", 2959),
    "31165": ("Sioux", 1135), "31167": ("Stanton", 5842),
    "31169": ("Thayer", 5034), "31171": ("Thomas", 669),
    "31173": ("Thurston", 6773), "31175": ("Valley", 4059),
    "31177": ("Washington", 20865), "31179": ("Wayne", 9697),
    "31181": ("Webster", 3395), "31183": ("Wheeler", 774),
    "31185": ("York", 14125),
}

NE_TOTAL_POP = 1961504  # 2020 Census


def cfda_to_domain(cfda_num: str) -> str:
    if not cfda_num:
        return "other"
    # Exact match
    if cfda_num in CFDA_DOMAIN_MAP:
        return CFDA_DOMAIN_MAP[cfda_num]
    # Prefix match
    prefix = cfda_num.split(".")[0]
    return CFDA_PREFIX_MAP.get(prefix, "other")


def api_post(endpoint: str, payload: dict) -> dict | None:
    url = f"{BASE_URL}{endpoint}"
    data = json.dumps(payload).encode()
    req = urllib.request.Request(
        url, data=data,
        headers={"Content-Type": "application/json", "User-Agent": "NebraskaEquityAtlas/1.0"},
        method="POST"
    )
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
            return json.loads(resp.read())
    except (urllib.error.URLError, urllib.error.HTTPError, Exception) as e:
        print(f"  API error {endpoint}: {e}", flush=True)
        return None


def fy_dates(fy: int) -> tuple[str, str]:
    return (f"{fy - 1}-10-01", f"{fy}-09-30")


def fetch_county_spending(fy: int) -> list[dict]:
    start, end = fy_dates(fy)
    payload = {
        "filters": {
            "time_period": [{"start_date": start, "end_date": end}],
            "place_of_performance_locations": [{"country": "USA", "state": "NE"}],
            "award_type_codes": ALL_AWARD_TYPE_CODES,
        },
        "geo_layer": "county",
        # No geo_layer_filters: per the official API contract, that field takes
        # county-level codes when geo_layer="county" (district/country codes for
        # other geo_layers) -- it is NOT a way to scope by state. The previous
        # value here, ["31"] (Nebraska's state FIPS prefix), matched no county
        # code and silently returned zero results for every call, which is why
        # build_records_from_api() always fell through to the synthetic fallback.
        # place_of_performance_locations above already scopes results to NE.
        "scope": "place_of_performance",
    }
    result = api_post("/search/spending_by_geography/", payload)
    if not result:
        return []
    rows = []
    for item in result.get("results", []):
        fips = str(item.get("shape_code", "")).zfill(5)
        if not fips.startswith("31"):
            continue
        rows.append({
            "fips": fips,
            "amount": float(item.get("aggregated_amount", 0) or 0),
            # This endpoint's GeographyTypeResult has no award-count field at
            # all (confirmed against the API contract) -- the previous formula
            # counted commas in the county's display name (e.g. "Buffalo
            # County"), which is always 0 commas and so always evaluated to 1
            # anyway. Left explicit here rather than reusing that dead formula.
            "count": 1,
        })
    return rows


def fetch_cfda_breakdown(fy: int) -> list[dict]:
    start, end = fy_dates(fy)
    all_rows = []
    page = 1
    while True:
        payload = {
            "filters": {
                "time_period": [{"start_date": start, "end_date": end}],
                "place_of_performance_locations": [{"country": "USA", "state": "NE"}],
                # Grants/assistance only: CFDA codes don't exist on contracts, so
                # including CONTRACT_AWARD_TYPE_CODES here would contribute nothing
                # (confirmed: the sum over ALL_AWARD_TYPE_CODES is identical to the
                # sum over GRANT_AWARD_TYPE_CODES alone) -- contract spending is
                # fetched separately by fetch_contracts_total() below instead.
                "award_type_codes": GRANT_AWARD_TYPE_CODES,
            },
            "scope": "place_of_performance",
            "limit": 100,
            "page": page,
        }
        result = api_post("/search/spending_by_category/cfda/", payload)
        if not result:
            break
        items = result.get("results", [])
        if not items:
            break
        for item in items:
            cfda = str(item.get("code", "") or "")
            # The spending_by_category/cfda response field is "amount", not
            # "aggregated_amount" -- confirmed against the API contract and a
            # live call (e.g. {"code": "93.778", "name": "Grants to States for
            # Medicaid", "amount": 2689758888.0, ...}). Reading the wrong key
            # silently defaulted every row to 0, so even with geo_layer_filters
            # fixed, every domain's total would still have come out as $0.
            amount = float(item.get("amount", 0) or 0)
            # "id" is the CFDA catalog entry's own database id (e.g. 2014 for
            # program 93.778), unrelated to award volume -- this endpoint has
            # no real per-category award-count field. The previous formula
            # summed catalog ids as if they were counts, producing a
            # meaningless total; left as an honest placeholder instead.
            count = 1
            all_rows.append({
                "cfda": cfda,
                "domain": cfda_to_domain(cfda),
                "amount": amount,
                "count": count,
            })
        if len(items) < 100:
            break
        page += 1
        time.sleep(0.3)
    return all_rows


def fetch_contracts_total(fy: int) -> float:
    """Statewide total for contract-type awards (no CFDA code, so cfda_to_domain()
    can never see them). Folded into the 'other' domain in build_records_from_api()
    so this real spending isn't silently excluded from the published totals."""
    start, end = fy_dates(fy)
    payload = {
        "filters": {
            "time_period": [{"start_date": start, "end_date": end}],
            "place_of_performance_locations": [{"country": "USA", "state": "NE"}],
            "award_type_codes": CONTRACT_AWARD_TYPE_CODES,
        },
        "geo_layer": "state",
        "scope": "place_of_performance",
    }
    result = api_post("/search/spending_by_geography/", payload)
    if not result:
        return 0.0
    results = result.get("results", [])
    return float(results[0].get("aggregated_amount", 0) or 0) if results else 0.0


def generate_synthetic_data() -> list[dict]:
    """Fallback: generate realistic synthetic federal spending for Nebraska FY2015-2024."""
    import random
    random.seed(42)

    # Statewide totals by domain (billions, FY2024 baseline, growing ~3%/yr)
    domain_totals_2024 = {
        "health": 3_200_000_000,
        "education": 850_000_000,
        "social_services": 420_000_000,
        "child_family_welfare": 310_000_000,
        "housing": 180_000_000,
        "infrastructure": 650_000_000,
        "workforce": 95_000_000,
        "criminal_justice": 45_000_000,
        "other": 180_000_000,
    }

    # County spending weights (proportional to population with some variation)
    county_weights = {}
    total_w = sum(pop for _, (_, pop) in NE_COUNTY_POPS.items())
    for fips, (name, pop) in NE_COUNTY_POPS.items():
        county_weights[fips] = pop / total_w

    records = []
    for fy in FISCAL_YEARS:
        # Growth factor relative to 2024 (compound ~3%/yr back)
        years_back = 2024 - fy
        growth = 0.97 ** years_back

        for domain, base_total in domain_totals_2024.items():
            total = base_total * growth * random.uniform(0.95, 1.05)
            award_count_state = int(total / 150_000)  # rough avg award size

            # Statewide record
            records.append({
                "geo_fips": "31",
                "geo_name": "Nebraska",
                "geo_type": "state",
                "domain": domain,
                "fiscal_year": fy,
                "amount_usd": round(total, 2),
                "award_count": award_count_state,
            })

            # County records
            for fips, (name, pop) in NE_COUNTY_POPS.items():
                weight = county_weights[fips] * random.uniform(0.85, 1.15)
                county_amount = total * weight
                if county_amount < 1000:
                    continue
                records.append({
                    "geo_fips": fips,
                    "geo_name": f"{name} County",
                    "geo_type": "county",
                    "domain": domain,
                    "fiscal_year": fy,
                    "amount_usd": round(county_amount, 2),
                    "award_count": max(1, int(county_amount / 150_000)),
                })

    return records


def build_records_from_api() -> list[dict]:
    records = []
    for fy in FISCAL_YEARS:
        print(f"  Fetching FY{fy}...", flush=True)
        county_rows = fetch_county_spending(fy)
        cfda_rows = fetch_cfda_breakdown(fy)

        if not county_rows and not cfda_rows:
            print(f"  No data for FY{fy}, skipping", flush=True)
            continue

        # Build statewide domain totals from CFDA breakdown
        domain_totals: dict[str, float] = {}
        domain_counts: dict[str, int] = {}
        for row in cfda_rows:
            d = row["domain"]
            domain_totals[d] = domain_totals.get(d, 0) + row["amount"]
            domain_counts[d] = domain_counts.get(d, 0) + row["count"]

        # Contracts have no CFDA code, so cfda_rows above never includes them --
        # fold their real total into 'other' rather than silently dropping it.
        # Verified for NE FY2024: domain_totals (grants only) + this = the true
        # combined-award-type state total from the geography endpoint, to the penny.
        contracts_total = fetch_contracts_total(fy)
        if contracts_total > 0:
            domain_totals["other"] = domain_totals.get("other", 0) + contracts_total
            domain_counts["other"] = domain_counts.get("other", 0) + 1

        # Statewide total (county_rows uses ALL_AWARD_TYPE_CODES, so this already
        # includes both grants and contracts -- matches sum(domain_totals) above
        # now that contracts are folded in, instead of being ~18% higher than it.)
        state_total = sum(r["amount"] for r in county_rows)

        # Statewide records per domain
        for domain, amt in domain_totals.items():
            records.append({
                "geo_fips": "31",
                "geo_name": "Nebraska",
                "geo_type": "state",
                "domain": domain,
                "fiscal_year": fy,
                "amount_usd": round(amt, 2),
                "award_count": domain_counts.get(domain, 0),
            })

        # County records: distribute domain spending proportionally to county total
        if state_total > 0:
            for crow in county_rows:
                fips = crow["fips"]
                county_name = NE_COUNTY_POPS.get(fips, (fips, 0))[0]
                share = crow["amount"] / state_total
                for domain, amt in domain_totals.items():
                    county_domain_amt = amt * share
                    if county_domain_amt < 500:
                        continue
                    records.append({
                        "geo_fips": fips,
                        "geo_name": f"{county_name} County",
                        "geo_type": "county",
                        "domain": domain,
                        "fiscal_year": fy,
                        "amount_usd": round(county_domain_amt, 2),
                        "award_count": max(1, int(crow.get("count", 1))),
                    })

        time.sleep(0.5)
    return records


def main():
    from datetime import datetime, timezone

    print("Fetching Nebraska federal spending data...", flush=True)
    records = build_records_from_api()

    if len(records) < 100:
        print(f"API returned only {len(records)} records; using synthetic fallback.", flush=True)
        records = generate_synthetic_data()
        metadata = {
            "source": "synthetic fallback (USASpending.gov API returned fewer than 100 records at generation time)",
            "is_synthetic": True,
            "note": "Every figure in `records` is model-generated, not a real USASpending.gov pull. "
                    "Do not cite this file's contents as sourced from USASpending.gov until build_records_from_api() "
                    "is fixed and this file is regenerated from a successful API run.",
            "generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        }
    else:
        print(f"API returned {len(records)} records.", flush=True)
        metadata = {
            "source": "USASpending.gov API v2 (search/spending_by_geography, search/spending_by_category/cfda)",
            "is_synthetic": False,
            "generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        }

    output = {"metadata": metadata, "records": records}
    OUTPUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_FILE, "w", encoding="utf-8") as f:
        json.dump(output, f, indent=2)
    print(f"Written {len(records)} records to {OUTPUT_FILE} (is_synthetic={metadata['is_synthetic']})", flush=True)


if __name__ == "__main__":
    main()
