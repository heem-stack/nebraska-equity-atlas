"""Query plan for the keyed BLS API v2 (50 series and 20 years per query, 500 queries per day).
Covers the items the keyless v1 budget could not finish (findings topic-workforce-jobs-bls-1 and -4):
  * LAUS county labor force / employed / unemployed / rate, all 93 counties, 2010-2026 (v1 had 2015-2024 only for two measures)
  * state and metro misc series (JOLTS, CES, LAUS), re-pulled so the v2 values can be reconciled against the v1 cache
  * not seasonally adjusted CES state supersectors and JOLTS rates
  * OEWS state occupations (major groups, employment and annual median wage)
Whole plan is about 14 queries, far inside the daily quota."""
import common as C, series_plan as P

Y0, Y1 = 2010, 2026


def laus_county_all():
    names = C.county_names()
    ids = [P.laus_state(m) for m in P.LAUS_M]
    for fips in sorted(names):
        ids += [P.laus_county(fips, m) for m in P.LAUS_M]
    return ids


def plan():
    """[(label, series_list, y0, y1)] in priority order (the items the user asked for first)."""
    p = []
    for i, c in enumerate(P.chunks(laus_county_all(), C.V2_MAX_SERIES)):
        p.append((f"laus_county_v2 chunk{i}", c, Y0, Y1))
    p.append(("nsa_state_v2", P.nsa_state(), Y0, Y1))
    for i, c in enumerate(P.chunks(P.misc_a1() + P.misc_a2(), C.V2_MAX_SERIES)):
        p.append((f"misc_v2 chunk{i}", c, Y0, Y1))
    for i, c in enumerate(P.chunks(P.oews_series(), C.V2_MAX_SERIES)):
        p.append((f"oews_v2 chunk{i}", c, Y0, Y1))
    return p


if __name__ == "__main__":
    pl = plan()
    print(len(pl), "queries;", sum(len(s) for _, s, _, _ in pl), "series")
