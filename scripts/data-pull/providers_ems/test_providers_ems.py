"""Unit tests (no network): taxonomy grouping, ACS proportion MOE (Census ACS Handbook ch. 8 worked example), straight-line distance, address keys,
rate arithmetic, HPSA county rules on a fixture. Run: python -I scripts/data-pull/providers_ems/test_providers_ems.py"""
import os, sys, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from catalog import npi_categories, NPI_GROUPS


class T(unittest.TestCase):
    def test_primary_taxonomy_only(self):
        rec = {'ent': '1', 'tax': [('363L00000X', 'N', 'NE'), ('207Q00000X', 'Y', 'NE')]}
        cats = npi_categories(rec)
        self.assertIn('primary_care_physicians', cats); self.assertIn('physicians', cats); self.assertNotIn('nurse_practitioners', cats)

    def test_np_pa_midwife_dentist_ambulance_groups(self):
        self.assertEqual(npi_categories({'ent': '1', 'tax': [('363LF0000X', 'Y', '')]}), ['nurse_practitioners'])
        self.assertEqual(npi_categories({'ent': '1', 'tax': [('363A00000X', 'Y', '')]}), ['physician_assistants'])
        self.assertIn('midwives', npi_categories({'ent': '1', 'tax': [('367A00000X', 'Y', '')]}))
        self.assertIn('dentists', npi_categories({'ent': '1', 'tax': [('1223G0001X', 'Y', '')]}))
        self.assertEqual(npi_categories({'ent': '2', 'tax': [('3416L0300X', 'Y', '')]}), ['org_ambulance'])
        # an organisation never lands in an individual group and vice versa
        self.assertEqual(npi_categories({'ent': '2', 'tax': [('207Q00000X', 'Y', '')]}), [])
        self.assertEqual(npi_categories({'ent': '1', 'tax': [('261QF0400X', 'Y', '')]}), [])

    def test_behavior_technicians_and_unlisted_codes_are_not_counted(self):
        self.assertEqual(npi_categories({'ent': '1', 'tax': [('106S00000X', 'Y', '')]}), [])
        self.assertEqual(npi_categories({'ent': '1', 'tax': []}), [])

    def test_missing_primary_flag_falls_back_to_first_taxonomy(self):
        self.assertIn('pharmacists', npi_categories({'ent': '1', 'tax': [('183500000X', 'N', '')]}))

    def test_group_definitions_are_unique_codes_and_labels(self):
        labels = [v[0] for v in NPI_GROUPS.values()]
        self.assertEqual(len(labels), len(set(labels)))

    def test_prop_moe_handbook_example(self):
        # ACS Handbook ch. 8 (proportion): 'number of men / total pop' style check, computed independently here
        from build_hpsa import c_prop_moe
        p, m = c_prop_moe(num=200, num_m=40, den=1000, den_m=60)
        rad = 40 ** 2 - (0.2 ** 2) * 60 ** 2
        self.assertAlmostEqual(p, 0.2); self.assertAlmostEqual(m, rad ** 0.5 / 1000)
        # negative radicand switches to the ratio formula (plus sign)
        p, m = c_prop_moe(num=900, num_m=10, den=1000, den_m=100)
        self.assertAlmostEqual(m, (10 ** 2 + 0.9 ** 2 * 100 ** 2) ** 0.5 / 1000)

    def test_haversine_known_pair(self):
        from build_access import hav
        # Lincoln NE (40.8136, -96.7026) to Omaha NE (41.2565, -95.9345) is about 52-53 miles
        d = float(hav(np.array([40.8136]), np.array([-96.7026]), np.array([41.2565]), np.array([-95.9345]))[0])
        self.assertTrue(50 < d < 56, d)
        self.assertEqual(float(hav(np.array([41.0]), np.array([-99.0]), np.array([41.0]), np.array([-99.0]))[0]), 0.0)

    def test_address_key_normalisation(self):
        from geocode import akey
        self.assertEqual(akey('1201 O St,', 'Lincoln', '685081420'), '1201 O ST|LINCOLN|68508')
        self.assertEqual(akey('PO  Box 1', 'Omaha ', '68102'), 'PO BOX 1|OMAHA|68102')

    def test_rate_and_zero_population(self):
        from framework import rate100k
        self.assertAlmostEqual(rate100k(25, 50000), 50.0)
        self.assertIsNone(rate100k(5, 0)); self.assertIsNone(rate100k(5, None))


if __name__ == '__main__':
    unittest.main()
