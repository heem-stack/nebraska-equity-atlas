"""Unit tests (fixtures only) for the UCMR 5 rules in pull_water_ucmr5.py: unit conversion, non-detects, MCL screening."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pull_water_ucmr5 as U  # noqa: E402


def rec(pw, c, val, sign='=', fac='F1', pt='P1'):
    return {'PWSID': pw, 'Contaminant': c, 'AnalyticalResultsSign': sign, 'AnalyticalResultValue': '' if sign == '<' else str(val), 'FacilityID': fac, 'SamplePointID': pt}


class Rules(unittest.TestCase):
    def test_ug_per_l_converts_to_ng_per_l_and_single_sample_over_mcl_is_strict(self):
        s = U.system_stats([rec('NE1', 'PFOA', 0.0041), rec('NE2', 'PFOA', 0.004), rec('NE3', 'PFOS', 0.0035)])
        self.assertTrue(s['NE1']['pfoa_pfos_single'])
        self.assertFalse(s['NE2']['pfoa_pfos_single'])  # exactly 4.0 ng/L is not above the MCL
        self.assertFalse(s['NE3']['pfoa_pfos_single'])
        self.assertAlmostEqual(s['NE1']['max']['PFOA'], 4.1)

    def test_non_detect_is_not_a_detection_and_counts_as_zero_in_the_mean(self):
        s = U.system_stats([rec('NE1', 'PFOS', 0.0, sign='<'), rec('NE1', 'PFOA', 0.0, sign='<')])
        self.assertFalse(s['NE1']['any_pfas'])
        s = U.system_stats([rec('NE2', 'PFOA', 0.0070), rec('NE2', 'PFOA', 0.0, sign='<')])  # 7 ng/L and non-detect: mean 3.5
        self.assertTrue(s['NE2']['pfoa_pfos_single'])
        self.assertFalse(s['NE2']['pfoa_pfos_mean'])
        s = U.system_stats([rec('NE3', 'PFOA', 0.0070), rec('NE3', 'PFOA', 0.0050)])  # mean 6 > 4
        self.assertTrue(s['NE3']['pfoa_pfos_mean'])

    def test_mean_is_taken_per_sampling_point_not_across_points(self):
        s = U.system_stats([rec('NE1', 'PFOA', 0.0070, pt='A'), rec('NE1', 'PFOA', 0.0, sign='<', pt='B')])
        self.assertTrue(s['NE1']['pfoa_pfos_mean'])  # point A alone averages 7 ng/L

    def test_other_pfas_limit_is_10(self):
        s = U.system_stats([rec('NE1', 'PFHxS', 0.0099), rec('NE2', 'PFNA', 0.0101)])
        self.assertFalse(s['NE1']['other_single'])
        self.assertTrue(s['NE2']['other_single'])

    def test_lithium_stays_in_ug_per_l_and_is_not_pfas(self):
        s = U.system_stats([rec('NE1', 'lithium', 55.2)])
        self.assertEqual(s['NE1']['li_max'], 55.2)
        self.assertFalse(s['NE1']['any_pfas'])


class Aggregate(unittest.TestCase):
    def test_system_counted_in_every_county_it_serves(self):
        S = U.system_stats([rec('NE1', 'PFOA', 0.01)])
        G, mx = U.aggregate(S, {'NE1': ['31001', '31003']})
        self.assertEqual(G['31001']['tested'], 1)
        self.assertEqual(G['31003']['single'], 1)
        self.assertAlmostEqual(mx['31003']['PFOA'], 10.0)


if __name__ == '__main__':
    unittest.main()
