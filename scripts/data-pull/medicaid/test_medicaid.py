"""Unit tests (fixtures only, no network) for the Medicaid topic pulls: python -I -X utf8 -m unittest scripts/data-pull/medicaid/test_medicaid.py"""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402
import pull_acs_hi as acs  # noqa: E402
import pull_cms as pc  # noqa: E402


class TestParse(unittest.TestCase):
    def test_numbers(self):
        self.assertEqual(c.parse_num(' 1,234 '), (1234.0, None))
        self.assertEqual(c.parse_num('10.0%'), (10.0, None))
        self.assertEqual(c.parse_num('*'), (None, '*'))
        self.assertEqual(c.parse_num('N/A'), (None, 'N/A'))
        self.assertEqual(c.parse_num(''), (None, None))
        self.assertEqual(c.parse_num(None), (None, None))

    def test_jam_codes(self):
        self.assertIsNone(c.num('-666666666'))
        self.assertEqual(c.num('12'), 12.0)

    def test_dq_flag(self):
        self.assertEqual(pc.dq('Unusable'), (True, 'taf_dq_unusable'))
        self.assertEqual(pc.dq('Not assessed'), (False, 'taf_dq_not_assessed'))
        self.assertEqual(pc.dq(''), (False, None))

    def test_plan_canon(self):
        self.assertEqual(pc.PLAN_CANON('United Health Care of Nebraska')[0], 'unitedhealthcare')
        self.assertEqual(pc.PLAN_CANON('UnitedHealthcare Community Plan of Nebraska')[0], 'unitedhealthcare')
        self.assertEqual(pc.PLAN_CANON('Healthy Blue Nebraska')[0], 'healthy_blue')


class TestRows(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        c.reg('t_id', 'Test count', 'count', 'neutral', 'd', 's', '2020', 'x', per='people', kind='count')

    def test_suppressed_never_zero(self):
        r = c.mkrow('t_id', None, 2020, source='s', reason='cms_masked_lt11')
        self.assertTrue(r['suppressed'])
        self.assertIsNone(r['value'])
        self.assertEqual(r['suppression_reason'], 'cms_masked_lt11')

    def test_zero_is_a_value(self):
        r = c.mkrow('t_id', 0, 2020, source='s')
        self.assertFalse(r['suppressed'])
        self.assertEqual(r['value'], 0)

    def test_count_rounded_to_integer(self):
        self.assertEqual(c.mkrow('t_id', 12.0, 2020, source='s')['value'], 12)


class TestAcs(unittest.TestCase):
    LBL = {'C27006_001E': 'Estimate!!Total:', 'C27006_002E': 'Estimate!!Total:!!Male:', 'C27006_003E': 'Estimate!!Total:!!Male:!!Under 19 years:',
           'C27006_004E': 'Estimate!!Total:!!Male:!!Under 19 years:!!With Medicare coverage', 'C27006_005E': 'Estimate!!Total:!!Male:!!Under 19 years:!!No Medicare coverage',
           'C27006_009E': 'Estimate!!Total:!!Male:!!65 years and over:', 'C27006_010E': 'Estimate!!Total:!!Male:!!65 years and over:!!With Medicare coverage'}

    def test_age_cut_is_strict_19(self):
        old = {'C27006_003E': 'Estimate!!Total!!Male!!Under 18 years', 'C27006_004E': 'Estimate!!Total!!Male!!Under 18 years!!With Medicare coverage'}
        self.assertEqual(acs.vars_where(old, 'C27006', acs.sexage_fn('u19', r'^with medicare')), [])
        self.assertEqual(acs.vars_where(self.LBL, 'C27006', acs.sexage_fn('u19', r'^with medicare')), ['C27006_004E'])

    def test_all_ages_sums_age_rows(self):
        self.assertEqual(acs.vars_where(self.LBL, 'C27006', acs.sexage_fn('all', r'^with medicare')), ['C27006_004E', 'C27006_010E'])

    def test_low_denominator_suppressed(self):
        spec = {'min_den': 100}
        rec = {'T_1E': '40', 'T_1M': '10', 'T_2E': '60', 'T_2M': '12'}
        v, moe, n, d, sup, reason = acs.compute(spec, rec, ['T_1E'], ['T_2E'])
        self.assertTrue(sup)
        self.assertEqual(reason, 'low_n')
        self.assertIsNone(v)

    def test_share_and_moe(self):
        spec = {'min_den': 100}
        rec = {'T_1E': '50', 'T_1M': '10', 'T_2E': '200', 'T_2M': '20'}
        v, moe, n, d, sup, reason = acs.compute(spec, rec, ['T_1E'], ['T_2E'])
        self.assertFalse(sup)
        self.assertEqual((n, d), (50, 200))
        self.assertAlmostEqual(v, 25.0)
        self.assertAlmostEqual(moe, 100 * ((10 ** 2 - 0.25 ** 2 * 20 ** 2) ** 0.5) / 200, places=2)

    def test_zero_denominator(self):
        v, moe, n, d, sup, reason = acs.compute({'min_den': 100}, {'T_1E': '0', 'T_1M': '5', 'T_2E': '0', 'T_2M': '5'}, ['T_1E'], ['T_2E'])
        self.assertEqual((sup, reason), (True, 'zero_population'))


class TestCappedWrite(unittest.TestCase):
    """Cloudflare Pages serves at most 25 MiB per file: an oversized row file is written one file per year; nothing is lost or duplicated."""

    def rows(self):
        return [{'indicator_id': 'x', 'geography_id': str(i), 'year': 2012 + i % 3, 'value': None, 'suppressed': True} for i in range(300)]

    def test_under_cap_single_file(self):
        import tempfile
        d = tempfile.mkdtemp()
        w = c.write_rows_capped(d, 'geo_indicators_t_suppressed_place_2010_2024.json', self.rows(), cap=10 ** 7)
        self.assertEqual([x[0] for x in w], ['geo_indicators_t_suppressed_place_2010_2024.json'])

    def test_over_cap_per_year_parts_conserve_rows_and_drop_stale_files(self):
        import json
        import tempfile
        d = tempfile.mkdtemp()
        for stale in ('geo_indicators_t_suppressed_place_2010_2024.json', 'geo_indicators_t_suppressed_place_2010_2024_suppressed.json'):
            open(os.path.join(d, stale), 'w').write('[]')
        rows = self.rows()
        w = c.write_rows_capped(d, 'geo_indicators_t_suppressed_place_2010_2024.json', rows, cap=12000)
        self.assertEqual(sorted(x[0] for x in w), [f'geo_indicators_t_suppressed_place_{y}.json' for y in (2012, 2013, 2014)])
        self.assertEqual(sorted(os.listdir(d)), sorted(x[0] for x in w))  # the oversized single file and its companion are gone
        back = [r for x in w for r in json.load(open(os.path.join(d, x[0]), encoding='utf-8'))]
        self.assertEqual(sorted(r['geography_id'] for r in back), sorted(r['geography_id'] for r in rows))
        self.assertTrue(all(r['year'] == int(x[0][-9:-5]) for x in w for r in json.load(open(os.path.join(d, x[0]), encoding='utf-8'))))

    def test_back_under_cap_removes_stale_parts(self):
        import tempfile
        d = tempfile.mkdtemp()
        c.write_rows_capped(d, 'geo_indicators_t_suppressed_place_2010_2024.json', self.rows(), cap=12000)
        c.write_rows_capped(d, 'geo_indicators_t_suppressed_place_2010_2024.json', self.rows(), cap=10 ** 7)
        self.assertEqual(os.listdir(d), ['geo_indicators_t_suppressed_place_2010_2024.json'])


if __name__ == '__main__':
    unittest.main()
