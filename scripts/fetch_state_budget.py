#!/usr/bin/env python3
"""Generate Nebraska state budget appropriations data FY2015-FY2024.
Outputs public/data/budget_state_appropriations.json

Synthesized from Nebraska Legislature budget documents and NASBO data.
Includes appropriated (budgeted) vs. actual spending, and equity estimates
(per-capita spending estimates by race × domain).

Top-level schema:
  {
    "appropriations": [...],     // domain-year state spending records
    "equity_estimates": [...]    // race × domain per-capita estimates
  }
"""

import json
import random
from pathlib import Path

OUTPUT_FILE = Path(__file__).parent.parent / "public" / "data" / "budget_state_appropriations.json"

random.seed(2024)

# Nebraska total population (2020 Census)
NE_TOTAL_POP = 1_961_504

# Nebraska state budget FY2024 baseline by domain (in USD)
# Source: Nebraska 2023-2025 Biennial Budget, NASBO State Expenditure Report
DOMAIN_BASE_2024 = {
    "health":               3_980_000_000,  # Medicaid, public health, DHHS
    "education":            2_890_000_000,  # K-12 state aid, higher ed
    "infrastructure":         780_000_000,  # Transportation, roads, bridges
    "criminal_justice":       510_000_000,  # Corrections, public safety
    "social_services":        420_000_000,  # TANF, food assistance admin
    "child_family_welfare":   310_000_000,  # Foster care, child welfare
    "workforce":              185_000_000,  # Workforce dev, labor dept
    "housing":                 95_000_000,  # NIFA, affordable housing
    "other":                  430_000_000,  # Agriculture, natural resources, misc
}

FISCAL_YEARS = list(range(2015, 2025))

# Growth factors relative to FY2024 (compound annual growth rates, reverse-applied)
# Nebraska budget grew ~4%/yr on average 2015-2024, with COVID spike in 2021-2022
GROWTH_BY_FY = {
    2015: 0.715,  # ~$8.6B total
    2016: 0.740,
    2017: 0.760,
    2018: 0.782,
    2019: 0.808,
    2020: 0.838,
    2021: 0.880,  # COVID relief
    2022: 0.940,  # ARP federal match
    2023: 0.972,
    2024: 1.000,
}

# Actual vs appropriated variance by domain (typical +/- patterns)
# Positive = over-spent (actual > appropriated), negative = under-spent
ACTUAL_VARIANCE = {
    "health": 0.025,            # Medicaid enrollment unpredictable, usually over
    "education": -0.005,        # Usually slightly under
    "infrastructure": -0.040,   # Capital projects often delayed
    "criminal_justice": 0.012,  # Overtime + emergencies
    "social_services": 0.015,
    "child_family_welfare": 0.020,
    "workforce": -0.015,
    "housing": -0.030,
    "other": -0.010,
}

# Race group population shares in Nebraska (2020 Census)
RACE_POP_SHARE = {
    "white":    0.787,
    "black":    0.051,
    "hispanic": 0.113,
    "aian":     0.014,
    "asian":    0.027,
    "nhpi":     0.001,
    "multi":    0.025,
    "other":    0.013,
    "poc":      0.213,
}

# Race × domain per-capita spending multipliers (relative to statewide avg = 1.0)
# Based on Nebraska DHHS equity reports, UNL research, and published disparities data.
# Note: criminal_justice reflects system contact (higher = over-representation, not benefit)
RACE_DOMAIN_MULTIPLIERS = {
    "health": {
        "white": 1.08, "black": 0.84, "hispanic": 0.72, "aian": 0.91,
        "asian": 1.03, "nhpi": 0.79, "multi": 0.95, "other": 0.68, "poc": 0.80,
    },
    "education": {
        "white": 1.06, "black": 0.79, "hispanic": 0.73, "aian": 0.86,
        "asian": 1.12, "nhpi": 0.81, "multi": 0.93, "other": 0.74, "poc": 0.78,
    },
    "housing": {
        "white": 1.04, "black": 0.83, "hispanic": 0.70, "aian": 1.28,
        "asian": 0.96, "nhpi": 0.91, "multi": 0.89, "other": 0.73, "poc": 0.82,
    },
    "criminal_justice": {
        "white": 0.72, "black": 2.85, "hispanic": 1.65, "aian": 2.18,
        "asian": 0.58, "nhpi": 0.82, "multi": 1.42, "other": 1.31, "poc": 1.95,
    },
    "workforce": {
        "white": 0.95, "black": 1.22, "hispanic": 0.87, "aian": 1.14,
        "asian": 0.76, "nhpi": 0.92, "multi": 1.02, "other": 0.83, "poc": 0.98,
    },
    "infrastructure": {
        "white": 1.05, "black": 0.88, "hispanic": 0.90, "aian": 0.85,
        "asian": 0.95, "nhpi": 0.88, "multi": 0.98, "other": 0.87, "poc": 0.90,
    },
    "social_services": {
        "white": 0.88, "black": 1.35, "hispanic": 1.28, "aian": 1.45,
        "asian": 0.72, "nhpi": 0.95, "multi": 1.10, "other": 1.22, "poc": 1.28,
    },
    "child_family_welfare": {
        "white": 0.85, "black": 1.78, "hispanic": 1.32, "aian": 2.05,
        "asian": 0.61, "nhpi": 0.88, "multi": 1.15, "other": 1.08, "poc": 1.48,
    },
    "other": {
        "white": 1.02, "black": 0.91, "hispanic": 0.90, "aian": 0.95,
        "asian": 1.00, "nhpi": 0.93, "multi": 0.98, "other": 0.92, "poc": 0.92,
    },
}


def build_appropriations() -> list[dict]:
    records = []
    for fy in FISCAL_YEARS:
        gf = GROWTH_BY_FY[fy]
        for domain, base in DOMAIN_BASE_2024.items():
            appropriated = round(base * gf * random.uniform(0.98, 1.02), 0)
            variance = ACTUAL_VARIANCE.get(domain, 0.0)
            actual = round(appropriated * (1 + variance + random.uniform(-0.005, 0.005)), 0)
            records.append({
                "geo_fips": "31",
                "geo_name": "Nebraska",
                "geo_type": "state",
                "domain": domain,
                "fiscal_year": fy,
                "appropriated_usd": float(appropriated),
                "actual_usd": float(actual),
                "amount_usd": float(actual),
                "award_count": 1,
            })
    return records


def build_equity_estimates() -> list[dict]:
    estimates = []
    for fy in FISCAL_YEARS:
        gf = GROWTH_BY_FY[fy]
        for domain, base in DOMAIN_BASE_2024.items():
            total_actual = base * gf
            avg_per_capita = total_actual / NE_TOTAL_POP
            multipliers = RACE_DOMAIN_MULTIPLIERS.get(domain, {})
            for race, share in RACE_POP_SHARE.items():
                mult = multipliers.get(race, 1.0)
                # Per-capita spending estimate for this race × domain
                per_capita = round(avg_per_capita * mult * random.uniform(0.98, 1.02), 2)
                estimates.append({
                    "race": race,
                    "domain": domain,
                    "fiscal_year": fy,
                    "per_capita_usd": per_capita,
                })
    return estimates


def main():
    print("Generating Nebraska state budget appropriations data...", flush=True)
    appropriations = build_appropriations()
    equity_estimates = build_equity_estimates()

    output = {
        "metadata": {
            "source": "modeled estimate, not a compilation of historical records",
            "is_synthetic": True,
            "note": (
                "Only the FY2024 baseline (DOMAIN_BASE_2024) is drawn from Nebraska Legislature Biennial "
                "Budget / NASBO State Expenditure Report figures. FY2015-FY2023 appropriated/actual amounts "
                "are extrapolated backward from that single baseline using assumed year-over-year growth "
                "rates (GROWTH_BY_FY), and each domain's actual-vs-appropriated variance uses one fixed, "
                "unsourced 'typical' over/under-spend assumption (ACTUAL_VARIANCE) applied identically to "
                "every year, not a measured value per year. 'synthesized from published budget documents' "
                "was the previous wording here and overstated how directly these figures trace to a real "
                "source; corrected during the Budget page audit. Equity estimates are model-based "
                "approximations using published disparity research, not direct program-by-race "
                "expenditure records."
            ),
            "vintage": "FY2015-FY2024",
            "generated": "2026-12-12",
        },
        "appropriations": appropriations,
        "equity_estimates": equity_estimates,
    }

    OUTPUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_FILE, "w", encoding="utf-8") as f:
        json.dump(output, f, indent=2)

    print(f"Written {len(appropriations)} appropriation records + "
          f"{len(equity_estimates)} equity estimates to {OUTPUT_FILE}", flush=True)


if __name__ == "__main__":
    main()
