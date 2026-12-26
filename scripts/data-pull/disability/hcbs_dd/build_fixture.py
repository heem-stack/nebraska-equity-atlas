"""Write __tests__/fixtures/disability-hcbs-dd-sample.json (<= 40 staged rows, hand-checked against the source cells; incl. suppressed and withheld rows).
    python scripts/data-pull/disability/hcbs_dd/build_fixture.py
Each row carries `_check` = where the value was read by hand (workbook sheet/cell label or PDF page)."""
import json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import common as C
ROWS = {}
for f in os.listdir(C.OUT):
    if f.startswith('geo_indicators_disability_hcbs_dd_'):
        for r in json.load(open(os.path.join(C.OUT, f), encoding='utf-8')):
            ROWS[(r['indicator_id'], int(r['year']), r['race_group'])] = r
PICK = [
 ('dd.hcbs.waiver_1915c_users', 2023, 'all', 'C1 1915CByRaceEthn 2023, Nebraska, "1915(c) (total)" = 14,016'),
 ('dd.hcbs.waiver_1915c_users', 2023, 'black', 'C1 1915CByRaceEthn 2023, "Black, non-Hispanic (total)" = 1,334 (9.5%)'),
 ('dd.hcbs.waiver_1915c_users', 2023, 'white', 'C1 1915CByRaceEthn 2023, "White, non-Hispanic (total)" = 10,407 (74.2%)'),
 ('dd.hcbs.waiver_1915c_users', 2019, 'black', 'C1 1915CByRaceEthn 2019, Black = 736 (6.4%)'),
 ('dd.hcbs.hcbs_share_users', 2023, 'black', 'B1 BalanceByRaceEthn 2023 "% HCBS for Black" = 85; C1 HCBS 2,241 / LTSS 2,636'),
 ('dd.hcbs.hcbs_share_users', 2023, 'all', 'B1 2023 "% HCBS" = 72.17 (also A1 All-Total HCBS % of LTSS)'),
 ('dd.hcbs.hcbs_share_users', 2019, 'multiracial', 'B1 2019 multiracial 76.11 published but LTSS denominator 57 < 100: suppressed by the 100-user minimum'),
 ('dd.hcbs.hcbs_share_spending', 2023, 'all', 'B2 2023 "% HCBS" = 61.08; A2 All-Total HCBS $818,183,002 / LTSS $1,339,444,531'),
 ('dd.hcbs.hcbs_share_spending', 2023, 'black', 'B2 2023 "% HCBS for Black" = 76.06'),
 ('dd.hcbs.hcbs_share_spending', 2019, 'all', 'withheld: CMS data notes say Nebraska 2019 and 2020 1915(c) expenditures may be underestimated (published 13.49)'),
 ('dd.hcbs.waiver_1915c_spending', 2023, 'all', 'C2 1915CByRaceEthn 2023 "1915(c) (total)" = $785,362,783'),
 ('dd.hcbs.waiver_1915c_spending', 2020, 'all', 'withheld (state-reported underestimate)'),
 ('dd.hcbs.waiver_1915c_spending_per_user', 2023, 'black', 'C2 Black $91,550,264 / C1 Black 1,334 users, rounded to cents (value = exp / users)'),
 ('dd.hcbs.icf_iid_users', 2023, 'white', 'C1 ICFByRaceEthn 2023 White = 272'),
 ('dd.hcbs.icf_iid_users', 2023, 'black', 'C1 ICFByRaceEthn 2023 Black = 11 (published, 11 > 10 threshold)'),
 ('dd.hcbs.icf_iid_users', 2023, 'asian', 'C1 ICFByRaceEthn 2023 Asian/PI = "DS" (suppressed by the source)'),
 ('dd.hcbs.hcbs_share_users_rural', 2023, 'all', 'B1 BalanceByResidence 2023 rural; C1 HCBS rural 6,591 / LTSS rural 10,678'),
 ('dd.hcbs.hcbs_share_users_idd', 2023, 'all', 'B1 BalanceBySubpop 2023 autism/ID/DD = 86.62; C1 HCBS 3,236 / LTSS 3,736'),
 ('dd.hcbs.waiver_1915c_users_idd', 2023, 'all', 'C1 1915CBySubpop 2023 autism/ID/DD total = 2,810'),
 ('dd.hcbs.medicaid_enrolled_1915c_count', 2022, 'all', 'data.medicaid.gov 1915(c) file: Nebraska 2022 "Enrolled in 1915(c) waiver" = 13,503'),
 ('dd.hcbs.medicaid_enrolled_1915c_share', 2022, 'all', '13,503 / 378,407 = 3.568% (published 3.6)'),
 ('dd.hcbs.medicaid_enrolled_1915c_share', 2020, 'all', '12,041 / 295,321 = 4.077% (published 4.1)'),
 ('dd.hcbs.medicaid_disability_group_avg_monthly', 2022, 'all', 'Major eligibility group by year, Nebraska 2022, Persons with disabilities, average enrollment per month = 38,643'),
 ('dd.nebraska_ddd.served_total', 2025, 'all', 'DDD FY2025 annual report p8: 17,644 persons served'),
 ('dd.nebraska_ddd.served_total', 2023, 'all', 'DDD FY2023 annual report p5: 14,655 (quality_flag: report title differs)'),
 ('dd.nebraska_ddd.served_cdd_waiver', 2025, 'all', 'DDD FY2025 p9: Comprehensive DD waiver 4,961'),
 ('dd.nebraska_ddd.served_race_share', 2025, 'black', 'DDD FY2025 p8 image: Black/African American 11%, of 17,644'),
 ('dd.nebraska_ddd.served_race_share', 2023, 'black', 'DDD FY2023 p5 image: Black or African American 8%, of 14,655'),
 ('dd.nebraska_ddd.dd_waitlist_count', 2024, 'all', 'Biennial report 2024 letter: 1,020 on the registry as of November 1, 2024'),
 ('dd.nebraska_ddd.dd_waitlist_count', 2022, 'all', 'FY2023 annual report p10 chart: 2649 (Jul-22)'),
 ('dd.nebraska_ddd.expenditure_total', 2024, 'all', 'DDD FY2024 p17: $844,317,753'),
 ('dd.nebraska_ddd.cost_per_person_bsdc', 2024, 'all', 'DDD FY2024 p16: $385,655'),
 ('dd.nebraska_ddd.bsdc_census', 2025, 'all', 'DDD FY2025 p14: 73'),
 ('dd.rsa_vr.participants_served', 2024, 'black', 'RSA ETA-9169 PY2024 Nebraska: Black / African American served 333 (table viewed as image)'),
 ('dd.rsa_vr.participants_served', 2024, 'all', 'RSA ETA-9169 PY2024: Total statewide actual served 3,957'),
 ('dd.rsa_vr.participants_exited', 2021, 'nhpi', 'RSA ETA-9169 PY2021: Native Hawaiian / Pacific Islander exited printed "-" (suppressed)'),
 ('dd.rsa_vr.participants_exited', 2024, 'black', 'RSA ETA-9169 PY2024: Black exited 106'),
 ('dd.hcbs.cms64_hcbs_share_ltss_spending', 2010, 'all', 'FY2014 LTSS report p73 (Table AR) FY2010 = 45.0 percent; p54 LTSS $708,443,277, p39 HCBS $318,711,765'),
 ('dd.hcbs.cms372_waiver_participants_dd', 2014, 'all', 'CMS-372 2014 report p62: Nebraska row repeats 2013 (footnote 7), withheld'),
 ('dd.rsa_vr.participants_served', 2025, 'black', 'RSA ETA-9169 PY2025 (Jul 2025-Jun 2026): Black / African American served 391 (table viewed as image)'),
]
out = []
for iid, y, race, chk in PICK:
    r = dict(ROWS[(iid, y, race)])
    r['_check'] = chk
    out.append(r)
assert len(out) <= 40
p = os.path.join(C.ROOT, '__tests__', 'fixtures', 'disability-hcbs-dd-sample.json')
os.makedirs(os.path.dirname(p), exist_ok=True)
json.dump(out, open(p, 'w', encoding='utf-8'), indent=1, ensure_ascii=False)
print(len(out), 'rows ->', p, '| suppressed:', sum(1 for r in out if r['suppressed']))
