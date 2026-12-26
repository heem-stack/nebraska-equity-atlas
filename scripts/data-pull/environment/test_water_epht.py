"""Unit tests (fixtures only) for pull_water_epht.py parsing and county aggregation of Tracking Network community-water-system rows."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pull_water_epht as P  # noqa: E402


def r(geo, year, pw, val, pop, cat='Less than or Equal to MCL', parent='Nebraska'):
    return {'geoId': geo, 'temporal': str(year), 'dataValue': val, 'category': cat, 'parentGeo': parent,
            'rollover': [f'Annual Mean: {val}', f'PWS ID: {pw}', 'CWS Name: X', f'Population Served: {pop}']}


class Parse(unittest.TestCase):
    def test_numbers_with_commas_percent_and_text(self):
        self.assertEqual(P.fnum('1,342.58'), 1342.58)
        self.assertEqual(P.fnum('0.32%'), 0.32)
        self.assertIsNone(P.fnum('No Data'))
        self.assertIsNone(P.fnum('Suppressed'))
        self.assertIsNone(P.fnum(None))
        self.assertEqual(P.fnum('0.00'), 0.0)  # a published zero stays a zero

    def test_rollover_parse(self):
        d = P.parse_rollover({'rollover': ['Annual Mean: 2.41', 'PWS ID: NE3100101', 'Population Served: 25152']})
        self.assertEqual(d['PWS ID'], 'NE3100101')
        self.assertEqual(d['Population Served'], '25152')

    def test_suppression_reasons(self):
        self.assertEqual(P.suppress_reason({'suppressionFlag': '1', 'displayValue': 'x'}), 'source_suppressed')
        self.assertEqual(P.suppress_reason({'suppressionFlag': '0', 'displayValue': 'Data Not Available'}), 'data_not_available')
        self.assertEqual(P.suppress_reason({'suppressionFlag': '0', 'displayValue': 'Suppressed'}), 'source_suppressed')


class CountyStats(unittest.TestCase):
    def test_over_mcl_share_and_population_weighting(self):
        rows = [{'geo': '31001', 'year': 2015, 'pwsid': 'A', 'value': 12.0, 'pop': 100.0, 'cat': 'Greater than MCL'},
                {'geo': '31001', 'year': 2015, 'pwsid': 'B', 'value': 2.0, 'pop': 300.0, 'cat': 'Less than or Equal to MCL'},
                {'geo': '31001', 'year': 2015, 'pwsid': 'C', 'value': 0.0, 'pop': None, 'cat': 'Not Detected'}]
        s = P.cws_county_stats(rows, 10.0)[('31001', 2015)]
        self.assertEqual((s['tested'], s['over'], s['max']), (3, 1, 12.0))
        self.assertEqual((s['pop_total'], s['pop_over']), (400.0, 100.0))
        self.assertAlmostEqual(s['wmean'], (12 * 100 + 2 * 300) / 400)

    def test_nondetect_zero_is_kept_as_tested(self):
        rows = [{'geo': '31001', 'year': 2015, 'pwsid': 'C', 'value': 0.0, 'pop': 50.0, 'cat': 'Not Detected'}]
        s = P.cws_county_stats(rows, 10.0)[('31001', 2015)]
        self.assertEqual((s['tested'], s['over'], s['max']), (1, 0, 0.0))


class Filtering(unittest.TestCase):
    def test_other_state_county_with_same_geoid_is_dropped(self):
        # EPHT returned Jefferson County, KS under geoId 31095 next to Jefferson County, NE
        import json
        import tempfile
        rows = [dict(r('31095', 2022, 'NE1', 16, 5), title='Jefferson, NE', parentGeoId='31'),
                dict(r('31095', 2022, 'KS1', 1, 5, parent='Kansas'), title='Jefferson, KS', parentGeoId='20')]
        d = tempfile.mkdtemp()
        json.dump({'status': 'ok', 'rows': rows}, open(os.path.join(d, '742_2.json'), 'w'))
        old = P.D
        P.D = d
        try:
            j = P.load(742)
        finally:
            P.D = old
        self.assertEqual(len(j['rows']), 1)
        self.assertEqual(j['rows'][0]['title'], 'Jefferson, NE')


if __name__ == '__main__':
    unittest.main()
