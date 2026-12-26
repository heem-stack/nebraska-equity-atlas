"""Fixture tests (no network) for the facility/site inventory rules: ECHO flags, RCRA types, major sources, CAFO dedup, CIMC NPL codes, county name matching, aggregation."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(__file__))
from epa_sites_core import aggregate, cafo_facilities, cimc_measures, echo_measures, per_100k, to_num, toks  # noqa: E402
import pull_epa_sites as P  # noqa: E402


class Geo:
    counties = {'31055': 'Douglas County, NE', '31117': 'McPherson County, NE', '31157': 'Scotts Bluff County, NE'}


class SitesTests(unittest.TestCase):
    def test_multi_value_fields(self):
        self.assertEqual(toks('LQG, Operating TSDF'), {'LQG', 'Operating TSDF'})
        self.assertEqual(toks(''), set())

    def test_numbers_na_is_not_zero(self):
        self.assertIsNone(to_num('NA'))
        self.assertIsNone(to_num(''))
        self.assertEqual(to_num('$1,234.5'), 1234.5)

    def test_echo_measures_rcra_and_major(self):
        m = echo_measures({'RCRAFlag': 'Y', 'RCRAPermitTypes': 'LQG, Legacy TSDF', 'CAAPermitTypes': 'Major Emissions, Minor Emissions', 'CWAPermitTypes': 'Non-M',
                           'AIRFlag': 'Y', 'NPDESFlag': 'Y', 'RmpIDs': '1000123', 'FacInspectionCount': '3', 'FacFormalActionCount': 'NA', 'FacTotalPenalties': '2500',
                           'CurrSvFlag': '1', 'Ea5yrFlag': '0'})
        self.assertEqual((m['rcra_lqg'], m['rcra_tsdf'], m['rcra_sqg'], m['rcra_vsqg']), (1, 1, 0, 0))
        self.assertEqual((m['caa_major'], m['npdes_major'], m['rmp']), (1, 0, 1))      # 'Non-M' is a minor NPDES permit, not a major
        self.assertEqual((m['echo_inspections_5yr'], m['echo_formal_actions_5yr'], m['echo_penalties_5yr']), (3.0, 0.0, 2500.0))
        self.assertEqual((m['echo_sig_violation'], m['echo_formal_5yr']), (1, 0))

    def test_cafo_one_facility_with_several_permits_counts_once_and_active_wins(self):
        rows = [{'RegistryID': '11', 'PermitComponents': 'CAFO', 'CWPPermitStatusDesc': 'Terminated', 'SourceID': 'NEG1'},
                {'RegistryID': '11', 'PermitComponents': 'CAFO', 'CWPPermitStatusDesc': 'Effective', 'SourceID': 'NEG2'},
                {'RegistryID': '22', 'PermitComponents': 'POTW, Pretreatment', 'CWPPermitStatusDesc': 'Effective', 'SourceID': 'NE3'},
                {'RegistryID': '33', 'PermitComponents': 'CAFO', 'CWPPermitStatusDesc': 'Expired', 'SourceID': 'NEG4'},
                {'RegistryID': '', 'PermitComponents': 'CAFO', 'CWPPermitStatusDesc': 'Admin Continued', 'SourceID': 'NEG5'}]
        c = cafo_facilities(rows)
        self.assertEqual(set(c), {'11', '33', 'SRC:NEG5'})
        self.assertTrue(c['11']['active'])
        self.assertFalse(c['33']['active'])
        self.assertTrue(c['SRC:NEG5']['active'])

    def test_cimc_npl_codes(self):
        f = cimc_measures({'SF_SITE_ID': 'x', 'SF_NPL_CODE_ALL': 'F'})
        d = cimc_measures({'SF_SITE_ID': 'x', 'SF_NPL_CODE_ALL': 'D'})
        n = cimc_measures({'SF_SITE_ID': 'x', 'SF_NPL_CODE_ALL': 'N'})
        none = cimc_measures({'BF_PROPERTY_ID': 'b', 'BF_ASSESS_IND': 'Y', 'BF_READY_FOR_REUSE_IND': 'N'})
        self.assertEqual((f['sf_npl_final'], f['sf_all'], f['sf_non_npl']), (1, 1, 0))
        self.assertEqual((d['sf_npl_deleted'], d['sf_npl_final']), (1, 0))
        self.assertEqual((n['sf_non_npl'], n['sf_npl_final']), (1, 0))
        self.assertEqual((none['bf_properties'], none['bf_assessment_grants'], none['bf_ready_for_reuse'], none['sf_all']), (1, 1, 0, 0))

    def test_county_name_matching_is_exact_after_normalisation_not_guessing(self):
        g = Geo()
        self.assertEqual(P.exact_county('MC PHERSON', g), '31117')
        self.assertEqual(P.exact_county('Scotts Bluff County', g), '31157')
        self.assertEqual(P.exact_county('SCOTTSBLUFF', g), '31157')
        self.assertIsNone(P.exact_county('PORTABLE SOURCE', g))
        self.assertIsNone(P.exact_county('', g))
        self.assertIsNone(P.exact_county('OMAHA', g))         # a city name is never turned into a county

    def test_aggregate_sums_and_skips_unlocated(self):
        recs = [{'county': '31055', 'meas': {'a': 1, 'b': 0}}, {'county': '31055', 'meas': {'a': 2, 'b': 3}}, {'county': None, 'meas': {'a': 9}}]
        r = aggregate(recs, lambda x: x['county'], ['a', 'b'])
        self.assertEqual(r, {'31055': {'a': 3, 'b': 3}})

    def test_rate_suppressed_below_100_residents(self):
        self.assertIsNone(per_100k(2, 80))
        self.assertAlmostEqual(per_100k(2, 40000), 5.0)


if __name__ == '__main__':
    unittest.main()
