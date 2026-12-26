"""Fixture tests (no network) for the TRI rules: unit conversion, form dedup, land residual, carcinogen, Form A, suppression of per-100k rates."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(__file__))
from epa_tri_core import GRAMS_PER_POUND, facility_year, parse_basic_csv, per_100k, roll_up  # noqa: E402

HEAD = ['1. YEAR', '2. TRIFD', '3. FRS ID', '4. FACILITY NAME', '6. CITY', '7. COUNTY', '9. ZIP', '12. LATITUDE', '13. LONGITUDE', '30. PRIMARY NAICS', '36. DOC_CTRL_NUM',
        '37. CHEMICAL', '46. CARCINOGEN', '50. FORM TYPE', '51. UNIT OF MEASURE', '52. 5.1 - FUGITIVE AIR', '53. 5.2 - STACK AIR', '54. 5.3 - WATER',
        '66. ON-SITE RELEASE TOTAL', '89. OFF-SITE RELEASE TOTAL', '108. TOTAL RELEASES', '68. 6.1 - POTW - TRNS RLSE']


def csv_text(rows):
    q = lambda r: ','.join('"%s"' % x for x in r)  # noqa: E731
    return '\n'.join([q(HEAD)] + [q(r) for r in rows]).encode('utf-8-sig')


def rec(year, fid, doc, chem, carc, form, unit, fug, stack, water, onsite, offsite, total, potw='0'):
    return [str(year), fid, '1100', 'F', 'OMAHA', 'DOUGLAS', '68102', '41.2', '-95.9', '3118', doc, chem, carc, form, unit, fug, stack, water, onsite, offsite, total, potw]


class TriTests(unittest.TestCase):
    def forms(self):
        return parse_basic_csv(csv_text([
            rec(2022, 'A1', 'd1', 'Benzene', 'YES', 'R', 'Pounds', '10', '20', '5', '100', '40', '140'),
            rec(2022, 'A1', 'd2', 'Zinc', 'NO', 'A', 'Pounds', '0', '0', '0', '0', '0', '0'),
            rec(2022, 'A1', 'd1', 'Benzene', 'YES', 'R', 'Pounds', '10', '20', '5', '100', '40', '140'),   # same document control number twice
            rec(2022, 'B2', 'd3', 'Dioxin', 'YES', 'R', 'Grams', '453.59237', '0', '0', '453.59237', '0', '453.59237'),
            rec(2021, 'A1', 'd4', 'Lead', 'NO', 'R', 'Pounds', '1', '1', '1', '3', '0', '3'),
        ]))

    def test_grams_converted_to_pounds(self):
        f = [x for x in self.forms() if x['trifd'] == 'B2'][0]
        self.assertAlmostEqual(f['q']['total'], 1.0)
        self.assertAlmostEqual(f['q']['fug_air'], 1.0)
        self.assertAlmostEqual(GRAMS_PER_POUND, 453.59237)

    def test_document_control_number_is_deduplicated_and_form_a_counts_as_a_facility_year(self):
        fy = facility_year(self.forms())
        a = fy[('A1', 2022)]
        self.assertEqual(a['n_forms'], 2)            # d1 once + d2 (Form A)
        self.assertEqual(a['n_form_a'], 1)
        self.assertEqual(a['total'], 140.0)          # Form A adds nothing, duplicate d1 not double counted

    def test_land_is_residual_and_carcinogen_uses_total_releases(self):
        a = facility_year(self.forms())[('A1', 2022)]
        self.assertEqual(a['air'], 30.0)
        self.assertEqual(a['water'], 5.0)
        self.assertEqual(a['land'], 100.0 - 30.0 - 5.0)   # on-site minus air minus water (underground + land disposal)
        self.assertEqual(a['onsite'], 100.0)
        self.assertEqual(a['offsite'], 40.0)
        self.assertEqual(a['carcinogen'], 140.0)

    def test_land_rounding_noise_is_not_a_negative_release(self):
        f = parse_basic_csv(csv_text([rec(2003, 'C3', 'd9', 'PAC', 'NO', 'R', 'Pounds', '1.0', '2.0', '0.002', '3.001', '0', '3.001')]))
        self.assertEqual(facility_year(f)[('C3', 2003)]['land'], 0.0)

    def test_roll_up_skips_facilities_without_geography_and_counts_facilities_once(self):
        fy = facility_year(self.forms())
        r = roll_up(fy, {'A1': '31055', 'B2': None})
        self.assertEqual(r[('31055', 2022)]['facilities'], 1)
        self.assertNotIn(('None', 2022), r)
        self.assertEqual(r[('31055', 2021)]['total'], 3.0)
        self.assertEqual(len({k for k in r if k[1] == 2022}), 1)

    def test_per_100k_suppresses_tiny_or_missing_denominators(self):
        self.assertAlmostEqual(per_100k(3, 60000), 5.0)
        self.assertIsNone(per_100k(1, 99))
        self.assertIsNone(per_100k(1, None))
        self.assertEqual(per_100k(0, 5000), 0.0)     # a real zero is kept, not suppressed


if __name__ == '__main__':
    unittest.main()
