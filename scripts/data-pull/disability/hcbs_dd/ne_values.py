"""Hand-keyed, eye-verified values from published reports (source_type: published_report).

Nebraska DHHS Division of Developmental Disabilities (DDD) annual reports FY2023, FY2024, FY2025, the 2024 and 2021-22 biennial letters to the
Legislature (Neb. Rev. Stat. 83-1209) and the 2024 'Nebraska's Waiting List for DD Services' presentation; RSA ETA-9169 statewide performance reports
(Title IV vocational rehabilitation). Each value has: pdf (cache file), page (1-based PDF page), how (text = found in the PDF text layer, image = read
by eye from the rendered page and re-checked), quote (exact characters printed in the report).
The independent verifier (verify_stage.py) re-extracts every 'text' value with pypdf (different extractor from pdftotext/pdfplumber) and checks
the quote is on the stated page; 'image' values are listed with the page rendered under the verification folder.
"""

# --- DDD annual reports ------------------------------------------------------------------------------------------------
# (id_suffix, year, value, pdf, page, how, quote)
DDD_COUNTS = [
    # people served, all DDD HCBS waiver participants (unduplicated within the report)
    ('served_total', 2023, 14655, 'ne_ddd_annual_fy2023.pdf', 5, 'text', '14,655'),
    ('served_total', 2024, 15566, 'ne_ddd_annual_fy2024.pdf', 6, 'text', '15,566'),
    ('served_total', 2025, 17644, 'ne_ddd_annual_fy2025.pdf', 8, 'text', '17,644'),
    # people served by waiver
    ('served_cdd_waiver', 2023, 5051, 'ne_ddd_annual_fy2023.pdf', 6, 'text', '5,051'),
    ('served_cdd_waiver', 2024, 5023, 'ne_ddd_annual_fy2024.pdf', 7, 'text', '5,023'),
    ('served_cdd_waiver', 2025, 4961, 'ne_ddd_annual_fy2025.pdf', 9, 'text', '4,961'),
    ('served_ddad_waiver', 2023, 674, 'ne_ddd_annual_fy2023.pdf', 6, 'text', '674'),
    ('served_ddad_waiver', 2024, 499, 'ne_ddd_annual_fy2024.pdf', 7, 'text', '499'),
    ('served_ddad_waiver', 2025, 719, 'ne_ddd_annual_fy2025.pdf', 9, 'text', '719'),
    ('served_family_support_waiver', 2024, 19, 'ne_ddd_annual_fy2024.pdf', 7, 'text', '19'),
    ('served_family_support_waiver', 2025, 472, 'ne_ddd_annual_fy2025.pdf', 9, 'text', '472'),
    ('served_ad_waiver', 2023, 8834, 'ne_ddd_annual_fy2023.pdf', 6, 'text', '8,834'),
    ('served_ad_waiver', 2024, 10054, 'ne_ddd_annual_fy2024.pdf', 8, 'text', '10,054'),
    ('served_ad_waiver', 2025, 11635, 'ne_ddd_annual_fy2025.pdf', 9, 'text', '11,635'),
    ('served_tbi_waiver', 2023, 19, 'ne_ddd_annual_fy2023.pdf', 6, 'text', '19'),
    ('served_tbi_waiver', 2024, 21, 'ne_ddd_annual_fy2024.pdf', 8, 'text', '21'),
    ('served_tbi_waiver', 2025, 21, 'ne_ddd_annual_fy2025.pdf', 9, 'text', '21'),
    # Beatrice State Developmental Center (ICF/IID) census at end of fiscal year
    ('bsdc_census', 2023, 77, 'ne_ddd_annual_fy2023.pdf', 7, 'text', '77'),
    ('bsdc_census', 2024, 81, 'ne_ddd_annual_fy2024.pdf', 14, 'text', '81'),
    ('bsdc_census', 2025, 73, 'ne_ddd_annual_fy2025.pdf', 14, 'text', '73'),
    # applications processed
    ('applications_dd_waivers', 2023, 1050, 'ne_ddd_annual_fy2023.pdf', 10, 'text', '1,050'),
    ('applications_dd_waivers', 2024, 1421, 'ne_ddd_annual_fy2024.pdf', 18, 'text', '1,421'),
    ('applications_dd_waivers', 2025, 2043, 'ne_ddd_annual_fy2025.pdf', 15, 'text', '2,043'),
    ('applications_ad_waiver', 2023, 5171, 'ne_ddd_annual_fy2023.pdf', 10, 'text', '5,171'),
    ('applications_ad_waiver', 2024, 5741, 'ne_ddd_annual_fy2024.pdf', 18, 'text', '5,741'),
    ('applications_ad_waiver', 2025, 6723, 'ne_ddd_annual_fy2025.pdf', 15, 'text', '6,723'),
    # people who received a DD waiver funding offer in the fiscal year
    ('dd_funding_offers', 2023, 706, 'ne_ddd_annual_fy2023.pdf', 10, 'text', '706'),
    ('dd_funding_offers', 2024, 975, 'ne_ddd_annual_fy2024.pdf', 18, 'text', '975'),
]

# expenditures (usd) and average annual cost per person (usd): FY2023 and FY2024 only (FY2025 report publishes neither)
DDD_USD = [
    ('expenditure_total', 2023, 743525528, 'ne_ddd_annual_fy2023.pdf', 8, 'text', '$743,525,528'),
    ('expenditure_total', 2024, 844317753, 'ne_ddd_annual_fy2024.pdf', 17, 'text', '$844,317,753'),
    ('expenditure_cdd_waiver', 2023, 430607893, 'ne_ddd_annual_fy2023.pdf', 8, 'text', '$430,607,893'),
    ('expenditure_cdd_waiver', 2024, 467342835, 'ne_ddd_annual_fy2024.pdf', 17, 'text', '$467,342,835'),
    ('expenditure_ddad_waiver', 2023, 9069533, 'ne_ddd_annual_fy2023.pdf', 8, 'text', '$9,069,533'),
    ('expenditure_ddad_waiver', 2024, 9935624, 'ne_ddd_annual_fy2024.pdf', 17, 'text', '$9,935,624'),
    ('expenditure_tbi_waiver', 2023, 693276, 'ne_ddd_annual_fy2023.pdf', 8, 'text', '$693,276'),
    ('expenditure_tbi_waiver', 2024, 688678, 'ne_ddd_annual_fy2024.pdf', 17, 'text', '$688,678'),
    ('expenditure_ad_waiver', 2023, 273850618, 'ne_ddd_annual_fy2023.pdf', 8, 'text', '$273,850,618'),
    ('expenditure_ad_waiver', 2024, 335112544, 'ne_ddd_annual_fy2024.pdf', 17, 'text', '$335,112,544'),
    ('expenditure_bsdc', 2023, 29304208, 'ne_ddd_annual_fy2023.pdf', 8, 'text', '$29,304,208'),
    ('expenditure_bsdc', 2024, 31238072, 'ne_ddd_annual_fy2024.pdf', 17, 'text', '$31,238,072'),
    ('cost_per_person_cdd_waiver', 2023, 87486, 'ne_ddd_annual_fy2023.pdf', 9, 'text', '$87,486'),
    ('cost_per_person_cdd_waiver', 2024, 93041, 'ne_ddd_annual_fy2024.pdf', 16, 'text', '$93,041'),
    ('cost_per_person_ddad_waiver', 2023, 15066, 'ne_ddd_annual_fy2023.pdf', 9, 'text', '$15,066'),
    ('cost_per_person_ddad_waiver', 2024, 19911, 'ne_ddd_annual_fy2024.pdf', 16, 'text', '$19,911'),
    ('cost_per_person_ad_waiver', 2023, 50717, 'ne_ddd_annual_fy2023.pdf', 9, 'text', '$50,717'),
    ('cost_per_person_ad_waiver', 2024, 33331, 'ne_ddd_annual_fy2024.pdf', 16, 'text', '$33,331'),
    ('cost_per_person_tbi_waiver', 2023, 36488, 'ne_ddd_annual_fy2023.pdf', 9, 'text', '$36,488'),
    ('cost_per_person_tbi_waiver', 2024, 32794, 'ne_ddd_annual_fy2024.pdf', 16, 'text', '$32,794'),
    ('cost_per_person_bsdc', 2023, 357358, 'ne_ddd_annual_fy2023.pdf', 9, 'text', '$357,358'),
    ('cost_per_person_bsdc', 2024, 385655, 'ne_ddd_annual_fy2024.pdf', 16, 'text', '$385,655'),
]

# race/ethnicity of people served (whole percent, as printed; whole-percent rounding => shares may sum to 99-101). value order below.
RACE_ORDER = ['aian', 'asian', 'black', 'hispanic', 'multiracial', 'unknown', 'white']
DDD_RACE = {   # year -> ({race: pct}, total served denominator, pdf, page)
    2023: ({'aian': 1, 'asian': 5, 'black': 8, 'hispanic': 6, 'multiracial': 1, 'unknown': 6, 'white': 72}, 14655, 'ne_ddd_annual_fy2023.pdf', 5),
    2024: ({'aian': 1, 'asian': 6, 'black': 10, 'hispanic': 7, 'multiracial': 2, 'unknown': 6, 'white': 69}, 15566, 'ne_ddd_annual_fy2024.pdf', 6),
    2025: ({'aian': 1, 'asian': 6, 'black': 11, 'hispanic': 8, 'multiracial': 2, 'unknown': 6, 'white': 66}, 17644, 'ne_ddd_annual_fy2025.pdf', 8),
}

# DD waiver registry / waiting list: dated point-in-time counts published by DDD (all observations; the staged series uses the latest in each calendar year)
# (as_of, count, pdf, page, how, quote, note)
WAITLIST_OBS = [
    ('2008-11-14', 3465, 'ne_dd_waitlist_pres.pdf', 2, 'text', '3,465', 'Registry of Unmet Needs'),
    ('2020-07-01', 2959, 'ne_dd_waitlist_pres.pdf', 2, 'text', '2,959', 'true waiting list'),
    ('July 2021', 2898, 'ne_hcbs_blueprint.pdf', 3, 'image', '2,898', 'Table 1: Historical Registry Data, bar labelled Jul-21 (also Jul-20 2,959, Jul-22 2,649, Jul-23 2,510)'),
    ('2022-01-01', 2951, 'ne_ddd_biennial_2021_22.pdf', 2, 'text', '2,951', 'registry list'),
    ('July 2022', 2649, 'ne_ddd_annual_fy2023.pdf', 10, 'image', '2649', 'Number of People on the Registry, bar labelled Jul-22'),
    ('2023-01-01', 2304, 'ne_ddd_biennial_2021_22.pdf', 2, 'text', '2,304', 'registry list'),
    ('July 2023', 2510, 'ne_ddd_annual_fy2023.pdf', 10, 'image', '2510', 'Number of People on the Registry, bar labelled Jul-23'),
    ('2023-12-01', 2520, 'ne_ddd_biennial_2024.pdf', 2, 'text', '2,520', 'registry'),
    ('March 2024', 2706, 'ne_ddd_annual_fy2025.pdf', 7, 'text', '2,706', 'March 2024, individuals on the waitlist'),
    ('2024-04-01', 2712, 'ne_dd_waitlist_pres.pdf', 2, 'text', '2,712', 'list'),
    ('2024-11-01', 1020, 'ne_ddd_biennial_2024.pdf', 2, 'text', '1,020', 'waitlist/registry'),
]
# the staged waiting-list series: year -> as_of index (latest observation in the calendar year); 2008 is not staged (12-year gap, different definition)
WAITLIST_STAGED_YEARS = [2020, 2021, 2022, 2023, 2024]

# --- RSA ETA-9169 Title IV statewide performance reports: (served, exited); None = source printed '-' (suppressed / not reported) -----------------
# PY2021 = 07/01/2021-06/30/2022 ... PY2024 = 07/01/2024-06/30/2025.
RSA_VR = {
    2021: {'all': (3184, 1301), 'aian': (71, 27), 'asian': (66, 24), 'black': (288, 107), 'hispanic': (316, 135), 'nhpi': (7, None), 'white': (2798, 1160), 'multiracial': (79, 34)},
    2022: {'all': (3219, 1048), 'aian': (70, 28), 'asian': (59, 14), 'black': (272, 77), 'hispanic': (304, 100), 'nhpi': (6, None), 'white': (2841, 929), 'multiracial': (71, 22)},
    2023: {'all': (3760, 1512), 'aian': (89, 37), 'asian': (77, 21), 'black': (297, 98), 'hispanic': (396, 156), 'nhpi': (13, 4), 'white': (3305, 1367), 'multiracial': (89, 36)},
    2024: {'all': (3957, 1459), 'aian': (128, 41), 'asian': (78, 28), 'black': (333, 106), 'hispanic': (472, 168), 'nhpi': (17, 8), 'white': (3411, 1281), 'multiracial': (96, 30)},
}
RSA_PDF = {2021: 'rsa_eta9169_py2021_ne.pdf', 2022: 'rsa_eta9169_py2022_ne.pdf', 2023: 'rsa_eta9169_py2023_ne.pdf', 2024: 'rsa_eta9169_py2024_ne.pdf'}
RSA_PERIOD = {2021: 'PY2021 (Jul 2021 - Jun 2022)', 2022: 'PY2022 (Jul 2022 - Jun 2023)', 2023: 'PY2023 (Jul 2023 - Jun 2024)', 2024: 'PY2024 (Jul 2024 - Jun 2025)'}

RSA_VR.update({
    2017: {'all': (6159, 3032), 'aian': (151, 82), 'asian': (80, 30), 'black': (438, 205), 'hispanic': (485, 236), 'nhpi': (13, 10), 'white': (5594, 2757), 'multiracial': (584, 279)},
    2018: {'all': (3405, 1717), 'aian': (73, 39), 'asian': (49, 19), 'black': (262, 114), 'hispanic': (283, 124), 'nhpi': (4, None), 'white': (3087, 1569), 'multiracial': (342, 148)},
    2019: {'all': (2499, 832), 'aian': (53, 20), 'asian': (42, 9), 'black': (228, 69), 'hispanic': (209, 63), 'nhpi': (5, None), 'white': (2223, 746), 'multiracial': (56, 17)},
    2020: {'all': (2990, 1011), 'aian': (73, 30), 'asian': (54, 11), 'black': (250, 78), 'hispanic': (263, 68), 'nhpi': (6, None), 'white': (2645, 894), 'multiracial': (62, 14)},
    2025: {'all': (4291, 1685), 'aian': (138, 57), 'asian': (79, 32), 'black': (391, 148), 'hispanic': (515, 212), 'nhpi': (12, None), 'white': (3677, 1435), 'multiracial': (114, 35)},
})
for _y in (2017, 2018, 2019, 2020, 2025):
    RSA_PDF[_y] = f'rsa_eta9169_py{_y}_ne.pdf'
    RSA_PERIOD[_y] = f'PY{_y} (Jul {_y} - Jun {_y + 1})'
RSA_VR = dict(sorted(RSA_VR.items()))
RSA_PDF = dict(sorted(RSA_PDF.items()))
RSA_PERIOD = dict(sorted(RSA_PERIOD.items()))
RSA_BREAK_FLAG = 'series break: PY2017 and PY2018 totals (6,159 and 3,405) are 1.2-2.5 times PY2019-PY2022 (2,499-3,219) and the More-Than-One-Race row falls from 584 to 56; the reports give no reason'
