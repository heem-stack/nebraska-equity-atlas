"""Back-fill values (FY2010 onward) keyed from published CMS reports, with PDF page / workbook sheet citations.
Each value was read from the Nebraska row of the table named in `table`, extracted with PyMuPDF word positions (build) and re-read with pdfplumber / pandas (verify_stage.py);
printed-row pages were also viewed as rendered images (see report). 'latest release wins': each fiscal year uses the NEWEST report that publishes it.
"""
LTSS_DIR = 'www_medicaid_gov'
# --- 1. CMS-64-based 'Medicaid Expenditures for Long-Term Services and Supports' reports (Truven/Mathematica for CMS), federal fiscal years ---------------
# fy: {ltss, hcbs, share, idd_share, dd_waiver, report (cache name), year-folder, pages: {key: page}}
LTSS_REPORTS = {
    '2014': ('2014', 'ltss_ltss-expenditures-2014.pdf', 'FY2014 report (FY2009-2014 tables)'),
    '2015': ('2015', 'ltss_ltssexpendituresffy2015final.pdf', 'FY2015 report (FY2012-2015 tables)'),
    '2016': ('2016', 'ltss_ltssexpenditures2016.pdf', 'FY2016 report (FY2013-2016 tables)'),
    '2018': ('2018', 'ltss_ltssexpenditures-2017-2018.pdf', 'FY2017-2018 report (FY2016-2018 tables)'),
    '2019': ('2019', 'ltss_ltssexpenditures2019.pdf', 'FY2019 report (FY2017-2019 tables)'),
    '2020': ('2020', 'ltss_ltssexpenditures2020.pdf', 'FY2020 report (FY2018-2020 tables)'),
}
# value, report key, page
LTSS_OLD = {
    2010: dict(ltss=(708443277, '2014', 54), hcbs=(318711765, '2014', 39), share=(45.0, '2014', 73), idd=(84.0, '2014', 75), ddw=(182677644, '2014', 55)),
    2011: dict(ltss=(689639898, '2014', 54), hcbs=(324704803, '2014', 39), share=(47.1, '2014', 73), idd=(87.7, '2014', 75), ddw=(202629400, '2014', 55)),
    2012: dict(ltss=(745222080, '2015', 56), hcbs=(345864213, '2015', 41), share=(46.4, '2015', 75), idd=(79.0, '2015', 77), ddw=(216715025, '2015', 58)),
    2013: dict(ltss=(813023215, '2016', 55), hcbs=(371431125, '2016', 40), share=(45.7, '2016', 74), idd=(72.9, '2016', 76), ddw=(234178219, '2016', 56)),
    2014: dict(ltss=(807396175, '2016', 55), hcbs=(386996536, '2016', 40), share=(47.9, '2016', 74), idd=(76.8, '2016', 76), ddw=(244300494, '2016', 56)),
    2015: dict(ltss=(819872275, '2016', 55), hcbs=(416234749, '2016', 40), share=(50.8, '2016', 74), idd=(80.9, '2016', 76), ddw=(262352265, '2016', 56)),
    2016: dict(ltss=(867715205, '2018', 95), hcbs=(446932663, '2018', 122), share=(51.5, '2018', 181), idd=(79.3, '2018', 185), ddw=(298327060, '2016', 56)),
    2017: dict(ltss=(838378630, '2019', 101), hcbs=(417548372, '2019', 105), share=(49.8, '2019', 107), idd=(76.2, '2018', 185)),
    2018: dict(ltss=(949926399, '2020', 99), hcbs=(500853938, '2020', 103), share=(52.7, '2020', 105), idd=(81.0, '2018', 185)),
    2019: dict(ltss=(968097371, '2020', 99), hcbs=(530278995, '2020', 103), share=(54.8, '2020', 105)),
    2020: dict(ltss=(1035573650, '2020', 99), hcbs=(586496629, '2020', 103), share=(56.6, '2020', 105)),
}
# position of the FY value among the dollar / percent tokens of the Nebraska row (0-based), per report and table, for the verifier's pdfplumber re-read
# --- 2. CMS-372 state totals (1915(c) waivers) ------------------------------------------------------------------------------------------------------
# fy: (participants_all, participants_dd, avg_waiver_exp_all, avg_waiver_exp_dd, source dict)
CMS372 = {
    2010: dict(all=(10174, 'pdf', '2010', 'cms372_cms-372-report.pdf', 45), dd=(4407, 'pdf', '2010', 'cms372_cms-372-report.pdf', 49),
               avg=(25094, 'pdf', '2010', 'cms372_cms-372-report.pdf', 45), avgdd=(42958, 'pdf', '2010', 'cms372_cms-372-report.pdf', 49)),
    2011: dict(all=(10623, 'pdf', '2011', 'cms372_cms-372-report-2011.pdf', 60), dd=(4713, 'pdf', '2011', 'cms372_cms-372-report-2011.pdf', 64),
               avg=(26392, 'pdf', '2011', 'cms372_cms-372-report-2011.pdf', 60), avgdd=(44685, 'pdf', '2011', 'cms372_cms-372-report-2011.pdf', 64)),
    2012: dict(all=(10651, 'pdf', '2012', 'cms372_cms-372-report-2012.pdf', 58), dd=(4726, 'pdf', '2012', 'cms372_cms-372-report-2012.pdf', 62),
               avg=(27720, 'pdf', '2012', 'cms372_cms-372-report-2012.pdf', 58), avgdd=(47981, 'pdf', '2012', 'cms372_cms-372-report-2012.pdf', 62)),
    2013: dict(all=(10727, 'pdf', '2013', 'cms372_cms-372-report-2013.pdf', 56), dd=(4802, 'pdf', '2013', 'cms372_cms-372-report-2013.pdf', 60),
               avg=(28535, 'pdf', '2013', 'cms372_cms-372-report-2013.pdf', 56), avgdd=(49481, 'pdf', '2013', 'cms372_cms-372-report-2013.pdf', 60)),
    2014: dict(all=(10741, 'pdf', '2014', 'cms372_cms-372-report-2014.pdf', 58), dd=(None, 'pdf', '2014', 'cms372_cms-372-report-2014.pdf', 62),
               avg=(28954, 'pdf', '2014', 'cms372_cms-372-report-2014.pdf', 58), avgdd=(None, 'pdf', '2014', 'cms372_cms-372-report-2014.pdf', 62)),
    2015: dict(all=(10871, 'xlsx', '2017', 'cms372_2015-2017-cms-reports.zip', 'B.3 Waiver Data 2015'), dd=(4548, 'pdf', '2015', 'cms372_cms-372-report-2015.pdf', 61),
               avg=(32295.24, 'xlsx', '2017', 'cms372_2015-2017-cms-reports.zip', 'B.3 Waiver Data 2015'), avgdd=(55337, 'pdf', '2015', 'cms372_cms-372-report-2015.pdf', 61)),
    2016: dict(all=(10989, 'xlsx', '2017', 'cms372_2015-2017-cms-reports.zip', 'B.5 State Rankings 2016'), dd=(4740, 'xlsx', '2017', 'cms372_2015-2017-cms-reports.zip', 'B.5 State Rankings 2016'),
               avg=(34079.15, 'xlsx', '2017', 'cms372_2015-2017-cms-reports.zip', 'B.5 State Rankings 2016'), avgdd=(59641.35, 'xlsx', '2017', 'cms372_2015-2017-cms-reports.zip', 'B.5 State Rankings 2016')),
    2017: dict(all=(11418, 'xlsx', '2017', 'cms372_2015-2017-cms-reports.zip', 'B.4 State Rankings 2017'), dd=(4780, 'xlsx', '2017', 'cms372_2015-2017-cms-reports.zip', 'B.4 State Rankings 2017'),
               avg=(33696.58, 'xlsx', '2017', 'cms372_2015-2017-cms-reports.zip', 'B.4 State Rankings 2017'), avgdd=(58796.61, 'xlsx', '2017', 'cms372_2015-2017-cms-reports.zip', 'B.4 State Rankings 2017')),
    2018: dict(all=(11892, 'xlsx', '2018', 'cms372_2017-2018-cms-reports.zip', 'B.3 State Rankings 2018'), dd=(5009, 'xlsx', '2018', 'cms372_2017-2018-cms-reports.zip', 'B.3 State Rankings 2018'),
               avg=(30721.59, 'xlsx', '2019', 'cms372_2018-2019-cms-reports.zip', 'B.2 Waiver Data 2018'), avgdd=(50968.26, 'xlsx', '2018', 'cms372_2017-2018-cms-reports.zip', 'B.3 State Rankings 2018')),
    2019: dict(all=(12034, 'xlsx', '2019', 'cms372_2018-2019-cms-reports.zip', 'B.3 State Rankings 2019'), dd=(4979, 'xlsx', '2019', 'cms372_2018-2019-cms-reports.zip', 'B.3 State Rankings 2019'),
               avg=(38413.12, 'xlsx', '2019', 'cms372_2018-2019-cms-reports.zip', 'B.3 State Rankings 2019'), avgdd=(66430.20, 'xlsx', '2019', 'cms372_2018-2019-cms-reports.zip', 'B.3 State Rankings 2019')),
}
CMS372_FLAGS = {
    (2013, 'all'): 'CMS note on this row: one or more Nebraska CMS 372s for 2013 were not submitted or not accepted; 2012 data are included for those waivers',
    (2014, 'all'): 'CMS note on this row: one or more Nebraska CMS 372s for 2014 were not submitted or not accepted; 2013 data are included for those waivers',
    (2015, 'dd'): 'DD-target total as printed in the 2015 report; the later 2015-2017 workbook lists per-waiver participants that add to 4,813',
    (2017, 'all'): 'taken from the state-rankings table of the 2015-2017 report; the per-waiver table of the later 2017-2018 report lists only 7,716 participants for 2017 (incomplete waiver data) and is not used',
    (2018, 'dd'): 'the 2017-2018 report shows +365 percent against its own incomplete 2017 base; the 2015-2017 report gives 4,780 for 2017',
}
