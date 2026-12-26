"""Indicator specifications for the topic-workforce-jobs ACS pull.

Every measure is a share (percent 0-100) = sum(numerator cells) / sum(denominator cells) of one ACS table.
Cells are located by LABEL (the table's groups/<table>.json for that vintage), never by position, so a layout change in
an old vintage makes the year fail loudly (recorded in the skips list) instead of silently producing wrong numbers.

A selector is (regexes, n): it matches the E-variables whose label path (after 'Estimate' and 'Total', trailing colons
stripped, lower-cased) has exactly len(regexes) segments, each matching its regex; exactly n variables must match.
"""

RACE_ORDER = ["all", "white", "black", "aian", "asian", "nhpi", "multiracial", "hispanic", "other"]
LETTER = {"all": "", "white": "H", "black": "B", "aian": "C", "asian": "D", "nhpi": "E", "multiracial": "G", "hispanic": "I", "other": "F"}
LABEL = {"all": "All", "white": "White", "black": "Black", "aian": "Native American", "asian": "Asian American",
         "nhpi": "Pacific Islander", "multiracial": "Mixed/other", "hispanic": "Latino", "other": "Other"}
ITER_RACES = [r for r in RACE_ORDER if r != "all"]

SRC5 = "U.S. Census Bureau, American Community Survey 5-year estimates"
SRC1 = "U.S. Census Bureau, American Community Survey 1-year estimates"

SEX = r"^(male|female)$"
ITER_BASIS = ("acs_iteration",
              "ACS race-iteration table: White = iteration H (alone, not Hispanic), Black, Native American, Asian American, Pacific Islander, "
              "Mixed/other (two or more) and Other = iterations B-G and F (alone, any ethnicity), Latino = iteration I (any race). Groups overlap "
              "(Latino people appear in the race-alone groups): never sum them. The all-race row is the whole population.")
ALL_BASIS = ("all_race_only", "The Census Bureau publishes this table without race-iteration tables: all residents only, no race detail.")


def S(regexes, n=1):
    return (regexes, n)


def mk(id_, label, defn, direction, family, sets, source_tables, race_basis=ALL_BASIS, existing=False, min_den=100,
       group="workforce", kind="share", per="percent of the universe in the definition"):
    return dict(id=id_, label=label, definition=defn, direction=direction, family=family, sets=sets, source_tables=source_tables,
                race_basis=race_basis, existing=existing, min_den=min_den, domain=group, kind=kind, per=per)


def build_specs():
    out = []

    # ---- 1. commute mode by race (B08105A-I iterations; all-race from B08301). Existing ids: new years/levels/races only. ----
    modes = [
        ("drove_alone", "Commute: drove alone", "drove alone", ["car, truck, or van", "drove alone"], "Workers 16+ who drove alone to work"),
        ("carpooled", "Commute: carpooled", "carpooled", ["car, truck, or van", "carpooled"], "Workers 16+ who carpooled to work"),
        ("public_transit", "Commute: public transportation", "public transportation", ["public transportation.*"], "Workers 16+ who took public transportation to work (excluding taxicab)"),
        ("walked", "Commute: walked", "walked", ["walked"], "Workers 16+ who walked to work"),
        ("worked_from_home", "Worked from home", "worked (at|from) home", ["worked (at|from) home"], "Workers 16+ who worked from home"),
    ]
    for k, lab, itre, allre, d in modes:
        out.append(mk(f"acs_commute_share_{k}", lab, d + " as a percent of all workers 16 and over (ACS B08105A-I; B08301 for all residents).",
                      "neutral", "commute",
                      [dict(races=ITER_RACES, table="B08105", iter=True, num=[S([itre])], den=[S([])]),
                       dict(races=["all"], table="B08301", iter=False, num=[S(allre)], den=[S([])])],
                      "B08105A-I; B08301", race_basis=ITER_BASIS, existing=True))
    # 45+/60+ minute commute (all-race, B08303): existing ids, earlier years
    out.append(mk("acs5_b08303_commute_45plus_min_pct", "Workers with a commute of 45+ minutes (%)",
                  "Workers 16+ who did not work at home whose usual one-way travel time to work was 45 minutes or more (ACS B08303).",
                  "lower_better", "commute",
                  [dict(races=["all"], table="B08303", iter=False, num=[S([r"^(45 to 59|60 to 89|90 or more) minutes$"], 3)], den=[S([])])],
                  "B08303", existing=True))
    out.append(mk("acs5_b08303_commute_60plus_min_pct", "Workers with a commute of 60+ minutes (%)",
                  "Workers 16+ who did not work at home whose usual one-way travel time to work was 60 minutes or more (ACS B08303).",
                  "lower_better", "commute",
                  [dict(races=["all"], table="B08303", iter=False, num=[S([r"^(60 to 89|90 or more) minutes$"], 2)], den=[S([])])],
                  "B08303", existing=True))
    out.append(mk("wf_acs_workers_no_vehicle_share", "Workers living in a household with no vehicle (%)",
                  "Workers 16+ with no vehicle available to their household, as a percent of all workers 16+ (ACS B08014).",
                  "lower_better", "commute",
                  [dict(races=["all"], table="B08014", iter=False, num=[S([r"^no vehicle available$"])], den=[S([])])], "B08014"))

    # ---- 2. full-time year-round work by race (B20005A-I) ----
    FT = r"^worked full-time, year-round"
    low = r"^\$(1 to \$2,499 or loss|2,500 to \$4,999|5,000 to \$7,499|7,500 to \$9,999|10,000 to \$12,499|12,500 to \$14,999|15,000 to \$17,499|17,500 to \$19,999|20,000 to \$22,499|22,500 to \$24,999)$"
    out.append(mk("wf_acs_ftyr_worker_share", "Residents 16+ who worked full time, year-round",
                  "People 16 and over who worked full time (35+ hours a week), year-round (50+ weeks) in the past 12 months, as a percent of all people 16 and over (ACS B20005A-I; B20005 for all residents). Differences between groups reflect age structure, school and caregiving as well as the labor market.",
                  "higher_better", "ftyr",
                  [dict(races=ITER_RACES, table="B20005", iter=True, num=[S([SEX, FT], 2)], den=[S([])]),
                   dict(races=["all"], table="B20005", iter=False, num=[S([SEX, FT], 2)], den=[S([])])],
                  "B20005A-I; B20005", race_basis=ITER_BASIS))
    out.append(mk("wf_acs_ftyr_low_earnings_share", "Full-time, year-round workers earning under $25,000 (%)",
                  "Workers 16+ who worked full time, year-round with earnings of $1 to $24,999 (survey-year dollars, not adjusted across vintages) as a percent of all full-time, year-round workers (ACS B20005A-I; B20005 for all residents).",
                  "lower_better", "ftyr",
                  [dict(races=ITER_RACES, table="B20005", iter=True, num=[S([SEX, FT, r"^with earnings$", low], 20)], den=[S([SEX, FT], 2)]),
                   dict(races=["all"], table="B20005", iter=False, num=[S([SEX, FT, r"^with earnings$", low], 20)], den=[S([SEX, FT], 2)])],
                  "B20005A-I; B20005", race_basis=ITER_BASIS))

    # ---- 3. industry of employed residents (C24030, all residents) ----
    ind = [
        ("agriculture_mining", "agriculture, forestry, fishing, hunting and mining", r"^agriculture, forestry, fishing and hunting, and mining$", 2),
        ("construction", "construction", r"^construction$", 2),
        ("manufacturing", "manufacturing", r"^manufacturing$", 2),
        ("wholesale_trade", "wholesale trade", r"^wholesale trade$", 2),
        ("retail_trade", "retail trade", r"^retail trade$", 2),
        ("transportation_utilities", "transportation, warehousing and utilities", r"^transportation and warehousing, and utilities$", 2),
        ("information", "information", r"^information$", 2),
        ("finance_real_estate", "finance, insurance and real estate", r"^finance and insurance, and real estate", 2),
        ("professional_admin_services", "professional, scientific, management and administrative services", r"^professional, scientific, and management", 2),
        ("arts_food_accommodation", "arts, entertainment, accommodation and food services", r"^arts, entertainment, and recreation, and accommodation", 2),
        ("other_services", "other services, except public administration", r"^other services", 2),
        ("public_administration", "public administration", r"^public administration$", 2),
    ]
    for k, nm, rx, n in ind:
        out.append(mk(f"wf_acs_industry_share_{k}", f"Employed in {nm} (%)",
                      f"Civilian employed residents 16+ working in {nm}, as a percent of all civilian employed residents 16+ (ACS C24030; the industry of the job, by place of residence).",
                      "neutral", "industry", [dict(races=["all"], table="C24030", iter=False, num=[S([SEX, rx], n)], den=[S([])])], "C24030"))
    out.append(mk("wf_acs_industry_share_education", "Employed in educational services (%)",
                  "Civilian employed residents 16+ working in educational services, as a percent of all civilian employed residents 16+ (ACS C24030).",
                  "neutral", "industry",
                  [dict(races=["all"], table="C24030", iter=False, num=[S([SEX, r"^educational services, and health care and social assistance$", r"^educational services$"], 2)], den=[S([])])], "C24030"))
    out.append(mk("wf_acs_industry_share_health_social", "Employed in health care and social assistance (%)",
                  "Civilian employed residents 16+ working in health care and social assistance, as a percent of all civilian employed residents 16+ (ACS C24030).",
                  "neutral", "industry",
                  [dict(races=["all"], table="C24030", iter=False, num=[S([SEX, r"^educational services, and health care and social assistance$", r"^health care and social assistance$"], 2)], den=[S([])])], "C24030"))

    # ---- 4. class of worker (B24080, all residents) ----
    cw = [
        ("private_employee", "Employed as private for-profit employees (%)", "employees of private for-profit companies", [S([SEX, r"^private for-profit wage and salary workers$", r"^employee of private company workers$"], 2)]),
        ("nonprofit_employee", "Employed by private not-for-profit organizations (%)", "employees of private not-for-profit organizations", [S([SEX, r"^private not-for-profit wage and salary workers$"], 2)]),
        ("government_employee", "Employed by federal, state or local government (%)", "federal, state and local government workers", [S([SEX, r"^(local|state|federal) government workers$"], 6)]),
        ("self_employed", "Self-employed (%)", "self-employed in their own incorporated or not-incorporated business", [S([SEX, r"^private for-profit wage and salary workers$", r"^self-employed in own incorporated business workers$"], 2), S([SEX, r"^self-employed in own not incorporated business workers$"], 2)]),
        ("unpaid_family", "Unpaid family workers (%)", "unpaid family workers", [S([SEX, r"^unpaid family workers$"], 2)]),
    ]
    for k, lab, nm, nums in cw:
        out.append(mk(f"wf_acs_class_worker_share_{k}", lab,
                      f"Civilian employed residents 16+ who are {nm}, as a percent of all civilian employed residents 16+ (ACS B24080, class of worker).",
                      "neutral", "class", [dict(races=["all"], table="B24080", iter=False, num=nums, den=[S([])])], "B24080"))

    # ---- 5. employment among groups (all residents) ----
    edu = [("less_than_hs", "less than a high school diploma", r"^less than high school"), ("hs_grad", "a high school diploma or equivalent", r"^high school graduate"),
           ("some_college", "some college or an associate degree", r"^some college"), ("bachelors_plus", "a bachelor's degree or higher", r"^bachelor")]
    for k, nm, rx in edu:
        out.append(mk(f"wf_acs_employment_rate_edu_{k}", f"Employed among adults 25-64 with {nm} (%)",
                      f"Civilian employed people aged 25 to 64 with {nm} as a percent of all people aged 25 to 64 with that education (ACS B23006; includes people not in the labor force).",
                      "higher_better", "workstatus",
                      [dict(races=["all"], table="B23006", iter=False, num=[S([rx, r"^in labor force$", r"^civilian$", r"^employed$"])], den=[S([rx])])], "B23006"))
    out.append(mk("wf_acs_children_under6_all_parents_in_lf", "Children under 6 whose parents are all in the labor force (%)",
                  "Own children under 6 in families whose resident parent or parents are all in the labor force, as a percent of own children under 6 (ACS B23008).",
                  "neutral", "workstatus",
                  [dict(races=["all"], table="B23008", iter=False,
                        num=[S([r"^under 6 years$", r"^living with two parents$", r"^both parents in labor force$"]),
                             S([r"^under 6 years$", r"^living with one parent$", r"^living with (mother|father)$", r"^in labor force$"], 2)],
                        den=[S([r"^under 6 years$"])])], "B23008"))
    out.append(mk("wf_acs_children_6_17_all_parents_in_lf", "Children 6-17 whose parents are all in the labor force (%)",
                  "Own children aged 6 to 17 in families whose resident parent or parents are all in the labor force, as a percent of own children aged 6 to 17 (ACS B23008).",
                  "neutral", "workstatus",
                  [dict(races=["all"], table="B23008", iter=False,
                        num=[S([r"^6 to 17 years$", r"^living with two parents$", r"^both parents in labor force$"]),
                             S([r"^6 to 17 years$", r"^living with one parent$", r"^living with (mother|father)$", r"^in labor force$"], 2)],
                        den=[S([r"^6 to 17 years$"])])], "B23008"))
    WC = r"^with own children( of the householder)? under 18 years$"
    out.append(mk("wf_acs_mothers_under6_in_labor_force", "Women 20-64 with a child under 6 who are in the labor force (%)",
                  "Women aged 20 to 64 with own children under 6 who are in the labor force, as a percent of all women aged 20 to 64 with own children under 6 (ACS B23003).",
                  "higher_better", "workstatus",
                  [dict(races=["all"], table="B23003", iter=False,
                        num=[S([WC, r"^under 6 years only$", r"^in labor force$"]), S([WC, r"^under 6 years and 6 to 17 years$", r"^in labor force$"])],
                        den=[S([WC, r"^under 6 years only$"]), S([WC, r"^under 6 years and 6 to 17 years$"])])], "B23003"))
    for k, rx, nm in (("veterans", r"^veteran$", "veterans"), ("nonveterans", r"^nonveteran$", "non-veterans")):
        out.append(mk(f"wf_acs_unemployment_rate_{k}", f"Unemployment rate of {nm} aged 18-64",
                      f"Unemployed {nm} aged 18 to 64 as a percent of {nm} aged 18 to 64 in the civilian labor force (ACS B21005).",
                      "lower_better", "workstatus",
                      [dict(races=["all"], table="B21005", iter=False,
                            num=[S([r"years", rx, r"^in labor force$", r"^unemployed$"], 3)],
                            den=[S([r"years", rx, r"^in labor force$", r"^(employed|unemployed)$"], 6)])], "B21005"))
    for k, rx, nm in (("with_disability", r"^with a disability$", "with a disability"), ("no_disability", r"^no disability$", "without a disability")):
        out.append(mk(f"wf_acs_employment_rate_{k}", f"Employment rate of people {nm} (16+)",
                      f"Civilian employed people 16+ {nm} as a percent of all people 16+ {nm} (ACS C18120; includes people not in the labor force). Disability status is self-reported in the ACS.",
                      "higher_better", "workstatus",
                      [dict(races=["all"], table="C18120", iter=False,
                            num=[S([r"^in (the )?labor force$", r"^employed$", rx])],
                            den=[S([r"^in (the )?labor force$", r"^(employed|unemployed)$", rx], 2), S([r"^not in (the )?labor force$", rx])])], "C18120"))
    out.append(mk("wf_acs_employed_uninsured_share", "Employed working-age people without health insurance (%)",
                  "Employed people in the civilian labor force with no health insurance coverage, as a percent of all employed people of working age (ACS B27011). Age universe: 19-64 in vintages 2017 and later, 18-64 in vintages 2012-2016 (the table was not published for 2010 or 2011).",
                  "lower_better", "insurance",
                  [dict(races=["all"], table="B27011", iter=False, years=list(range(2017, 2026)), num=[S([r"^in labor force$", r"^employed$", r"^no health insurance coverage$"])],
                        den=[S([r"^in labor force$", r"^employed$"])]),
                   dict(races=["all"], table="B27011", iter=False, years=list(range(2012, 2017)), num=[S([r"^in labor force$", r"^employed$", r"^18 to 64 years$", r"^no health insurance coverage$"])],
                        den=[S([r"^in labor force$", r"^employed$", r"^18 to 64 years$"])])], "B27011"))
    out.append(mk("wf_acs_employed_poverty_rate", "Employed people 16+ with income below the poverty level (%)",
                  "Civilian employed people 16+ with income below the poverty level in the past 12 months as a percent of all civilian employed people 16+ for whom poverty status is determined (ACS B17005).",
                  "lower_better", "workstatus",
                  [dict(races=["all"], table="B17005", iter=False,
                        num=[S([r"^income in the past 12 months below poverty level$", SEX, r"^in labor force$", r"^employed$"], 2)],
                        den=[S([r"^income in the past 12 months below poverty level$", SEX, r"^in labor force$", r"^employed$"], 2),
                             S([r"^income in the past 12 months at or above poverty level$", SEX, r"^in labor force$", r"^employed$"], 2)])], "B17005"))
    out.append(mk("wf_acs_youth_16_19_not_in_school_not_working", "Teens 16-19 neither in school nor working (%)",
                  "People aged 16 to 19 who are not enrolled in school and are not employed (unemployed or not in the labor force), as a percent of all people aged 16 to 19 (ACS B14005).",
                  "lower_better", "workstatus",
                  [dict(races=["all"], table="B14005", iter=False,
                        num=[S([SEX, r"^not enrolled in school$", r"^(high school graduate.*|not high school graduate)$", r"^(unemployed|not in labor force)$"], 8)],
                        den=[S([])])], "B14005"))

    # ---- 6. all-race labor force status for the 2010 ACS 5-year (B23025 starts in 2011; B23001 carries the same counts) ----
    ages = r"years"
    LF, CIV = r"^in labor force$", r"^civilian$"
    def unemp_num(): return [S([SEX, ages, LF, CIV, r"^unemployed$"], 20), S([SEX, ages, LF, r"^unemployed$"], 6)]
    def emp_num(): return [S([SEX, ages, LF, CIV, r"^employed$"], 20), S([SEX, ages, LF, r"^employed$"], 6)]
    def civ_lf(): return [S([SEX, ages, LF, CIV, r"^(employed|unemployed)$"], 40), S([SEX, ages, LF, r"^(employed|unemployed)$"], 12)]
    # 2010 B23001: ages 65+ carry no Armed-Forces split, so employed/unemployed sit directly under 'in labor force' (6 cells) while ages 16-64 sit under 'civilian' (20 cells each)
    out.append(mk("acs_unemployment_rate_v2", "Unemployment rate", "Unemployed civilians as a percent of the civilian labor force (ACS C23002A-I; B23025 for all races; B23001 for the all-race 2010 vintage).",
                  "lower_better", "labor",
                  [dict(races=["all"], table="B23001", iter=False, years=[2010], num=unemp_num(), den=civ_lf())], "B23001", existing=True))
    out.append(mk("acs_labor_force_participation_rate", "Labor force participation rate", "People 16+ in the labor force as a percent of all people 16+ (ACS C23002A-I; B23025 for all races; B23001 for the all-race 2010 vintage).",
                  "higher_better", "labor",
                  [dict(races=["all"], table="B23001", iter=False, years=[2010],
                        num=[S([SEX, ages, LF], 26)], den=[S([])])], "B23001", existing=True))
    out.append(mk("acs_employment_population_ratio", "Employment-to-population ratio", "Employed civilians as a percent of all people 16+ (ACS C23002A-I; B23025 for all races; B23001 for the all-race 2010 vintage).",
                  "higher_better", "labor",
                  [dict(races=["all"], table="B23001", iter=False, years=[2010], num=emp_num(), den=[S([])])], "B23001", existing=True))
    return out
