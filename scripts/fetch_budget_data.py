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

FISCAL_YEARS = list(range(2015, 2025))

# Nebraska county populations (2020 Census)
NE_COUNTY_POPS = {
    "31001": ("Adams", 32697), "31003": ("Antelope", 6319),
    "31005": ("Arthur", 460), "31007": ("Banner", 731),
    "31009": ("Blaine", 466), "31011": ("Boone", 5192),
    "31013": ("Box Butte", 10783), "31015": ("Boyd", 1898),
    "31017": ("Brown", 2904), "31019": ("Buffalo", 50561),
    "31021": ("Burt", 6459), "31023": ("Butler", 8060),
    "31025": ("Cass", 27390), "31027": ("Cedar", 8402),
    "31029": ("Chase", 3924), "31031": ("Cherry", 5783),
    "31033": ("Cheyenne", 9830), "31035": ("Clay", 5832),
    "31037": ("Colfax", 10760), "31039": ("Cuming", 8846),
    "31041": ("Custer", 10939), "31043": ("Dakota", 20968),
    "31045": ("Dawes", 8673), "31047": ("Dawson", 24439),
    "31049": ("Deuel", 1794), "31051": ("Dixon", 5636),
    "31053": ("Dodge", 36565), "31055": ("Douglas", 571327),
    "31057": ("Dundy", 1693), "31059": ("Fillmore", 5462),
    "31061": ("Franklin", 2990), "31063": ("Frontier", 2470),
    "31065": ("Furnas", 4731), "31067": ("Gage", 21524),
    "31069": ("Garden", 1839), "31071": ("Garfield", 1980),
    "31073": ("Gosper", 1990), "31075": ("Grant", 614),
    "31077": ("Greeley", 2340), "31079": ("Hall", 62719),
    "31081": ("Hamilton", 9324), "31083": ("Harlan", 3380),
    "31085": ("Hayes", 923), "31087": ("Hitchcock", 2756),
    "31089": ("Holt", 10001), "31091": ("Hooker", 695),
    "31093": ("Howard", 6366), "31095": ("Jefferson", 7054),
    "31097": ("Johnson", 5039), "31099": ("Kearney", 6495),
    "31101": ("Keith", 8099), "31103": ("Keya Paha", 775),
    "31105": ("Kimball", 3480), "31107": ("Knox", 8282),
    "31109": ("Lancaster", 331899), "31111": ("Lincoln", 36420),
    "31113": ("Logan", 748), "31115": ("Loup", 583),
    "31117": ("McPherson", 457), "31119": ("Madison", 35560),
    "31121": ("Merrick", 7762), "31123": ("Morrill", 4714),
    "31125": ("Nance", 3474), "31127": ("Nemaha", 6972),
    "31129": ("Nuckolls", 4071), "31131": ("Otoe", 15741),
    "31133": ("Pawnee", 2560), "31135": ("Perkins", 2830),
    "31137": ("Phelps", 9015), "31139": ("Pierce", 7096),
    "31141": ("Platte", 33470), "31143": ("Polk", 5213),
    "31145": ("Red Willow", 10695), "31147": ("Richardson", 7781),
    "31149": ("Rock", 1326), "31151": ("Saline", 14883),
    "31153": ("Sarpy", 187196), "31155": ("Saunders", 22311),
    "31157": ("Scotts Bluff", 36255), "31159": ("Seward", 17367),
    "31161": ("Sheridan", 5195), "31163": ("Sherman", 3023),
    "31165": ("Sioux", 1255), "31167": ("Stanton", 5940),
    "31169": ("Thayer", 5003), "31171": ("Thomas", 643),
    "31173": ("Thurston", 7141), "31175": ("Valley", 4059),
    "31177": ("Washington", 20701), "31179": ("Wayne", 9566),
    "31181": ("Webster", 3346), "31183": ("Wheeler", 782),
    "31185": ("York", 13561),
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
            "award_type_codes": ["A", "B", "C", "D", "02", "03", "04", "05"],
        },
        "geo_layer": "county",
        "geo_layer_filters": ["31"],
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
            "count": int(item.get("display_name", "").count(",") + 1) if item.get("display_name") else 1,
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
                "award_type_codes": ["A", "B", "C", "D", "02", "03", "04", "05"],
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
            amount = float(item.get("aggregated_amount", 0) or 0)
            count = int(item.get("id", 0) or 0)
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

        # Statewide total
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
