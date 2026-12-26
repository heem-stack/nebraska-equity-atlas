"""Fixture unit tests for the cancer pull scripts (no network). Run from the repo root: python -I scripts/data-pull/cancer/test_cancer_pull.py."""
import os, sys, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_uscs as b
import ingest_scp_export as scp

SCP = '''"Incidence Rates for Lung & Bronchus, 2018-2022, Nebraska"
"Created by statecancerprofiles.cancer.gov on 12/24/2026"
County,FIPS,"Age-Adjusted Incidence Rate([rate note]) - cases per 100,000","Lower 95% Confidence Interval for Age-Adjusted Incidence Rate([rate note]) - cases per 100,000","Upper 95% Confidence Interval for Age-Adjusted Incidence Rate([rate note]) - cases per 100,000","Average Annual Count","Recent Trend","Recent 5-Year Trend ([trend note]) in Incidence Rates"
Nebraska,31000,52.1 (7),51.0,53.2,"1,100",falling,-2.1
"Adams County",31001,60.5,50.1,71.2,28,stable,0.4
"Arthur County",31005,*,*,*,*,*,*
"Box Butte County",31013,48.2 (8),38.0,59.9,10,rising,1.2
"Webster County, Iowa",19187,40.0,30.0,50.0,10,stable,0.0

* = suppressed
'''


class T(unittest.TestCase):
    def test_scp_suppressed_never_zero(self):
        rows = scp.parse(SCP, 'incidence', 'lung_bronchus', 'all', 'both', '2018-2022')
        by = {r['geography_id']: r for r in rows}
        self.assertEqual(sorted(by), ['31000', '31001', '31005', '31013'])  # non-Nebraska FIPS dropped
        self.assertIsNone(by['31005']['value']); self.assertTrue(by['31005']['suppressed'])
        self.assertEqual(by['31013']['value'], 48.2)  # footnote marker "(8)" stripped
        self.assertEqual((by['31001']['ci_low'], by['31001']['ci_high']), (50.1, 71.2))
        self.assertEqual(by['31001']['avg_annual_count'], 28.0)
        self.assertEqual(by['31000']['avg_annual_count'], 1100.0)  # thousands separator handled

    def test_scp_needs_header(self):
        with self.assertRaises(SystemExit):
            scp.parse('a,b\n1,2\n', 'incidence', 'x', 'all', 'both', '2018-2022')

    def test_uscs_suppression_codes(self):
        base = {'YearID': 2, 'GeoLocationID': 1731, 'CancerSiteID': 1, 'DataTypeID': 1, 'RaceID': 11, 'SexID': 1, 'population': 2267}
        geo = ('county', '31001', 'Adams County, NE')
        sup541 = dict(base, value=-1.0, lci=-1.0, uci=-1.0, count=-1, Suppression=541)
        r = b.make_row('inc', 'rate_5yr', 1, None, 1, sup541, geo, '2019-2023', b.RACE_INC)
        self.assertTrue(r['suppressed']); self.assertIsNone(r['value'])
        sup542 = dict(base, value=365.9, lci=244.9, uci=554.6, count=-3, Suppression=542)  # rate shown by the API but count withheld: treated as suppressed
        r = b.make_row('inc', 'rate_5yr', 1, None, 1, sup542, geo, '2019-2023', b.RACE_INC)
        self.assertTrue(r['suppressed']); self.assertIsNone(r['value']); self.assertEqual(r['suppression_flag'], 542)
        ok = dict(base, value=441.3, lci=429.1, uci=453.9, count=5308, Suppression=540)
        r = b.make_row('inc', 'rate_5yr', 1, None, 3, ok, geo, '2019-2023', b.RACE_INC)
        self.assertFalse(r['suppressed']); self.assertEqual((r['value'], r['numerator'], r['denominator'], r['ci_low'], r['ci_high']), (441.3, 5308, 2267, 429.1, 453.9))
        self.assertEqual(r['indicator_id'], 'cancer.incidence_rate_5yr.all_sites_female')
        c = b.make_row('inc', 'count_5yr', 1, None, 3, ok, geo, '2019-2023', b.RACE_INC)
        self.assertEqual((c['value'], c['unit']), (5308, 'count'))

    def test_api_race_flagged(self):
        x = {'YearID': 2, 'GeoLocationID': 28, 'CancerSiteID': 1, 'DataTypeID': 1, 'RaceID': 13, 'SexID': 1, 'value': 200.0, 'lci': 150.0, 'uci': 250.0, 'count': 100, 'population': 5000, 'Suppression': 540}
        r = b.make_row('inc', 'rate_5yr', 1, None, 1, x, ('state', '31', 'Nebraska'), '2019-2023', b.RACE_INC)
        self.assertEqual(r['race_group'], 'asian'); self.assertIn('Pacific Islander combined', r['race_note'])
        m = dict(x, RaceID=14)  # mortality publishes Asian alone: no combined flag
        r = b.make_row('mort', 'rate_5yr', 1, None, 1, m, ('state', '31', 'Nebraska'), '2020-2024', b.RACE_MORT)
        self.assertNotIn('race_note', r)


if __name__ == '__main__':
    unittest.main()
