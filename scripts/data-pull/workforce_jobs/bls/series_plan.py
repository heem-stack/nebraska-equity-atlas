"""Series catalogue for the keyless BLS API v1 pulls (LAUS, CES, JOLTS, OEWS) and the query plan in priority order.
Budget: 25 queries per day (25 series x 10 years each). The plan is ordered so a quota stop loses the least valuable queries."""
import common as C

NE = "31"
LAUS_M = {"003": "unemployment_rate", "004": "unemployed", "005": "employed", "006": "labor_force"}
# JOLTS state series: JTS + industry(6) + state(2) + area(5) + size(2) + element(2) + ratelevel(1); industry 000000 = total nonfarm
JOLTS_EL = {"JO": "job_openings", "HI": "hires", "TS": "total_separations", "QU": "quits", "LD": "layoffs_discharges", "OS": "other_separations"}
# CES state supersectors (SMS + state + area 00000 + 8-digit industry + datatype)
CES_SUPER = {"00000000": "Total nonfarm", "05000000": "Total private", "10000000": "Mining and logging", "20000000": "Construction",
             "30000000": "Manufacturing", "40000000": "Trade, transportation and utilities", "50000000": "Information",
             "55000000": "Financial activities", "60000000": "Professional and business services",
             "65000000": "Private education and health services", "70000000": "Leisure and hospitality",
             "80000000": "Other services", "90000000": "Government"}
CES_MSA = {"36540": "Omaha-Council Bluffs, NE-IA", "30700": "Lincoln, NE", "24260": "Grand Island, NE", "43580": "Sioux City, IA-NE-SD"}
OEWS_MAJOR = ["000000", "110000", "130000", "150000", "170000", "190000", "210000", "230000", "250000", "270000", "290000", "310000",
              "330000", "350000", "370000", "390000", "410000", "430000", "450000", "470000", "490000", "510000", "530000"]
OEWS_DT = {"01": "employment", "13": "annual_median_wage"}


def laus_state(m): return f"LAUST{NE}{'0' * 10}{m}"
def laus_county(fips, m): return f"LAUCN{fips}{'0' * 7}{m}"
def jolts(el, rl): return f"JTS000000{NE}00000" + "00" + el + rl
def ces_state(ind, dt): return f"SMS{NE}00000{ind}{dt}"
def ces_msa(area, dt="01"): return f"SMU{NE}{area}00000000{dt}"
def oews_state(occ, dt): return f"OEUS{NE}00000" + "000000" + occ + dt


def misc_a1():
    s = [laus_state(m) for m in LAUS_M]
    s += [jolts(e, r) for e in JOLTS_EL for r in ("R", "L")]
    s += [ces_state("00000000", "01"), ces_state("05000000", "01"), ces_state("05000000", "02"), ces_state("05000000", "03"), ces_state("05000000", "11")]
    s += [ces_msa(a) for a in CES_MSA]
    return s


def laus_msa(area, m): return f"LAUMT{NE}{area}00000{m}"


def misc_a2():
    s = [ces_state(i, "01") for i in CES_SUPER if i not in ("00000000", "05000000")]
    s += [laus_msa(a, m) for a in ("36540", "30700", "24260") for m in ("003", "006")]        # MSA unemployment rate and labor force
    s += [f"SMU{NE}{a}05000000" + "01" for a in ("36540", "30700", "24260")]                      # MSA total private employment
    return s


def nsa_state():
    """Not seasonally adjusted state CES (13 industry rows) and JOLTS rates (annual averages published by BLS are unadjusted)."""
    s = [ces_state(i, "01").replace("SMS", "SMU", 1) for i in CES_SUPER]
    s += [jolts(e, "R").replace("JTS", "JTU", 1) for e in ("JO", "HI", "TS", "QU", "LD")]
    return s


def laus_county_series():
    names = C.county_names()
    ids = []
    for m in ("003", "006"):
        ids.append(f"LASST{NE}{'0' * 10}{m}")        # state SA series, kept only so the cached 2015-2025 queries are reused
        ids += [laus_county(f, m) for f in sorted(names)]
    return ids


def oews_series():
    return [oews_state(o, d) for o in OEWS_MAJOR for d in OEWS_DT]


def chunks(seq, n=25):
    return [seq[i:i + n] for i in range(0, len(seq), n)]


def plan():
    """[(label, series_list, y0, y1)] in priority order."""
    p = []
    for w in ((2010, 2019), (2020, 2026)):
        p.append((f"misc_a1 {w}", misc_a1(), *w))
        p.append((f"misc_a2 {w}", misc_a2(), *w))
    cs = chunks(laus_county_series())
    for i, c in enumerate(cs):
        p.append((f"laus_county chunk{i} (2010, 2014)", c, 2010, 2014))
    for w in ((2010, 2019), (2020, 2026)):
        p.append((f"nsa_state {w}", nsa_state(), *w))
    for i, c in enumerate(cs):
        p.append((f"laus_county chunk{i} (2025, 2026)", c, 2025, 2026))
    oe = chunks(oews_series())
    for w in ((2010, 2019), (2020, 2026)):
        for i, c in enumerate(oe):
            p.append((f"oews chunk{i} {w}", c, *w))
    return p
