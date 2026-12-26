"""Fixture tests (no network, no TIGER files) for geography assignment: even-odd polygon rule with holes, coordinate-precision gate, ZIP -> ZCTA."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(__file__))
from epa_geo import Geo, PolyIndex, good_point  # noqa: E402

SQ = lambda x0, y0, x1, y1: [(x0, y0), (x0, y1), (x1, y1), (x1, y0), (x0, y0)]  # noqa: E731


def fake_geo():
    g = Geo.__new__(Geo)
    g.zcta_ids = {'68102'}
    g.tract_ids = {'31055000100', '31109000200'}
    g.counties = {'31055': 'Douglas County, NE', '31109': 'Lancaster County, NE'}
    g.place_by_fips = {'3137000': {'place_fips': '3137000', 'city_id': 'City:Omaha', 'name': 'Omaha'}}
    # tract 31055000100 is a big square with a hole; the hole belongs to no tract. place covers the lower-left corner
    g.tr = PolyIndex({'31055000100': [SQ(-96.0, 41.0, -95.0, 42.0), SQ(-95.6, 41.4, -95.4, 41.6)], '31109000200': [SQ(-97.0, 40.0, -96.0, 41.0)]})
    g.pl = PolyIndex({'3137000': [SQ(-96.0, 41.0, -95.8, 41.2)]})
    return g


class GeoTests(unittest.TestCase):
    def test_polygon_hole_is_outside(self):
        g = fake_geo()
        self.assertEqual(g.tr.find(-95.9, 41.1), '31055000100')
        self.assertIsNone(g.tr.find(-95.5, 41.5))          # inside the hole
        self.assertEqual(g.tr.find(-96.5, 40.5), '31109000200')

    def test_assignment_uses_tract_county_place_and_zip(self):
        g = fake_geo()
        a = g.assign(41.1, -95.9, '68102-1234', '31109')
        self.assertEqual((a['tract'], a['county'], a['place_id'], a['zcta']), ('31055000100', '31055', 'City:Omaha', '68102'))
        self.assertIn('source_county_differs', a['flags'])  # the point wins over the source county field, and the difference is flagged

    def test_zip_not_in_crosswalk_gets_no_zcta(self):
        self.assertIsNone(fake_geo().assign(41.1, -95.9, '99999')['zcta'])

    def test_imprecise_coordinates_get_county_from_source_but_no_tract_or_place(self):
        g = fake_geo()
        a = g.assign(41.1, -95.9, '68102', '31109', use_point=False)
        self.assertEqual((a['tract'], a['place_id'], a['county'], a['zcta']), (None, None, '31109', '68102'))
        self.assertIn('county_from_source_field', a['flags'])

    def test_out_of_state_point_has_no_tract(self):
        a = fake_geo().assign(45.0, -90.0, None, '31055')
        self.assertIsNone(a['tract'])
        self.assertEqual(a['county'], '31055')
        self.assertIn('no_valid_coordinates', a['flags'])

    def test_precision_gate(self):
        self.assertTrue(good_point('ADDRESS MATCHING-HOUSE NUMBER', '30'))
        self.assertTrue(good_point('GPS CODE (PSEUDO RANGE) STANDARD POSITION (SA OFF)', 100))
        self.assertFalse(good_point('Zip Code Centroid', '30'))
        self.assertFalse(good_point('State Centroid', ''))
        self.assertFalse(good_point('ADDRESS MATCHING-HOUSE NUMBER', '101'))
        self.assertFalse(good_point('ADDRESS MATCHING-BLOCK FACE', '1000'))
        self.assertFalse(good_point('', '17472'))
        self.assertFalse(good_point('INTERPOLATION-PHOTO', ''))


if __name__ == '__main__':
    unittest.main()
