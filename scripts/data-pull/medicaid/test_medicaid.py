"""Unit tests (fixtures only, no network) for the Medicaid topic pulls: python -I -X utf8 -m unittest scripts/data-pull/medicaid/test_medicaid.py"""
import os
import re
import sys
import unittest

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402
import pull_acs_ext as ext  # noqa: E402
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


class TestSplitLayout(unittest.TestCase):
    """The generators emit the layout split-suppressed.mjs leaves on disk: <name>.json holds the rows that have a value ('[]' when none),
    <name>_suppressed.json holds the suppressed-only rows (absent when there are none); no file is ever over 25 MiB (Cloudflare Pages limit)."""

    @staticmethod
    def row(i, yr, sup):
        r = {'indicator_id': 'x', 'geography_level': 'place', 'geography_id': str(i), 'race_group': 'all', 'year': yr, 'value': None if sup else 1.5, 'suppressed': sup}
        if sup:
            r['suppression_reason'] = 'small_denominator'
        return r

    @staticmethod
    def load(d, name):
        import json
        with open(os.path.join(d, name), encoding='utf-8') as f:
            return json.load(f)

    def test_limit_constants(self):
        self.assertEqual(c.HARD_LIMIT_BYTES, 25 * 1024 * 1024)
        self.assertLess(c.FILE_CAP_BYTES, c.HARD_LIMIT_BYTES)

    def test_mixed_rows_split_into_main_and_companion(self):
        import tempfile
        d = tempfile.mkdtemp()
        rows = [self.row(1, 2020, False), self.row(2, 2020, True), self.row(3, 2020, False)]
        w = c.write_rows_split(d, 'geo_indicators_t_place_2010_2024.json', rows)
        self.assertEqual([(x[0], x[1]) for x in w], [('geo_indicators_t_place_2010_2024.json', 2), ('geo_indicators_t_place_2010_2024_suppressed.json', 1)])
        self.assertEqual([r['geography_id'] for r in self.load(d, 'geo_indicators_t_place_2010_2024.json')], ['1', '3'])
        self.assertEqual([r['geography_id'] for r in self.load(d, 'geo_indicators_t_place_2010_2024_suppressed.json')], ['2'])

    def test_all_suppressed_leaves_a_stub_main_file(self):
        import tempfile
        d = tempfile.mkdtemp()
        c.write_rows_split(d, 'geo_indicators_t_suppressed_county_2010_2024.json', [self.row(1, 2020, True), self.row(2, 2021, True)])
        with open(os.path.join(d, 'geo_indicators_t_suppressed_county_2010_2024.json'), encoding='utf-8') as f:
            self.assertEqual(f.read(), '[]')
        self.assertEqual(len(self.load(d, 'geo_indicators_t_suppressed_county_2010_2024_suppressed.json')), 2)

    def test_no_suppressed_rows_no_companion_and_a_stale_companion_is_removed(self):
        import tempfile
        d = tempfile.mkdtemp()
        stale = os.path.join(d, 'geo_indicators_t_place_2010_2024_suppressed.json')
        with open(stale, 'w') as f:
            f.write('[]')
        c.write_rows_split(d, 'geo_indicators_t_place_2010_2024.json', [self.row(1, 2020, False)])
        self.assertEqual(os.listdir(d), ['geo_indicators_t_place_2010_2024.json'])

    def test_over_cap_goes_per_year_for_both_files_and_conserves_rows(self):
        import tempfile
        d = tempfile.mkdtemp()
        rows = [self.row(i, 2012 + i % 3, i % 2 == 0) for i in range(300)]
        name = 'geo_indicators_t_place_2010_2024.json'
        w = c.write_rows_split(d, name, rows, cap=14000)
        files = sorted(x[0] for x in w)
        self.assertTrue(all(re.fullmatch(r'geo_indicators_t_place_\d{4}(_suppressed)?\.json', f) for f in files), files)
        self.assertEqual(sorted(os.listdir(d)), files)
        self.assertTrue(all(os.path.getsize(os.path.join(d, f)) <= 14000 for f in files))
        back = [r for f in files for r in self.load(d, f)]
        self.assertEqual(sorted((r['geography_id'], r['year']) for r in back), sorted((r['geography_id'], r['year']) for r in rows))
        for f in files:  # every part sits on the same side of the split as the layout says
            self.assertTrue(all(r['suppressed'] == f.endswith('_suppressed.json') for r in self.load(d, f)))

    def test_a_part_over_the_cap_is_refused_and_nothing_is_written(self):
        import tempfile
        d = tempfile.mkdtemp()
        rows = [self.row(i, 2020, True) for i in range(300)]
        with self.assertRaises(RuntimeError):
            c.write_rows_split(d, 'geo_indicators_t_legacy18_suppressed_2020.json', rows, cap=5000)  # one-year name: cannot be split by year
        self.assertEqual(os.listdir(d), [])

    def test_back_under_cap_removes_stale_parts(self):
        import tempfile
        d = tempfile.mkdtemp()
        rows = [self.row(i, 2012 + i % 3, i % 2 == 0) for i in range(300)]
        c.write_rows_split(d, 'geo_indicators_t_place_2010_2024.json', rows, cap=14000)
        c.write_rows_split(d, 'geo_indicators_t_place_2010_2024.json', rows)
        self.assertEqual(sorted(os.listdir(d)), ['geo_indicators_t_place_2010_2024.json', 'geo_indicators_t_place_2010_2024_suppressed.json'])


class TestGeneratorWiring(unittest.TestCase):
    """Names the generators route rows to are the names already deployed; both write through the split writer."""

    def test_hi_names(self):
        n = acs.out_name
        self.assertEqual(n('state', 2015, False, False), 'geo_indicators_health_insurance_acs5_statecounty_2010_2024.json')
        self.assertEqual(n('county', 2015, False, False), 'geo_indicators_health_insurance_acs5_statecounty_2010_2024.json')
        self.assertEqual(n('place', 2012, False, False), 'geo_indicators_health_insurance_acs5_place_2012.json')
        self.assertEqual(n('tract', 2020, False, False), 'geo_indicators_health_insurance_acs5_tract_2020.json')
        self.assertEqual(n('place', 2012, True, False), 'geo_indicators_health_insurance_acs5_suppressed_place_2010_2024.json')
        self.assertEqual(n('zcta', 2012, False, True), 'geo_indicators_health_insurance_acs5_c27001_backfill_zcta_2010_2014.json')
        self.assertEqual(n('zcta', 2012, True, True), 'geo_indicators_health_insurance_acs5_c27001_backfill_suppressed_2010_2014.json')

    def test_ext_names(self):
        n = ext.out_name
        self.assertEqual(n(True, 'state', 2019, False), 'geo_indicators_health_insurance_acs1_statecounty_2010_2025.json')
        self.assertEqual(n(True, 'place', 2019, False), 'geo_indicators_health_insurance_acs1_place_2010_2025.json')
        self.assertEqual(n(True, 'place', 2019, True), 'geo_indicators_health_insurance_acs1_suppressed_2010_2025.json')
        self.assertEqual(n(False, 'county', 2013, False), 'geo_indicators_health_insurance_acs5_legacy18_county_2013.json')
        self.assertEqual(n(False, 'county', 2013, True), 'geo_indicators_health_insurance_acs5_legacy18_suppressed_2013.json')

    def test_generators_write_through_the_split_writer(self):
        for mod in (acs, ext):
            src = open(mod.__file__, encoding='utf-8').read()
            self.assertIn('c.write_rows_split(', src, mod.__name__)
            self.assertNotIn('c.write_rows_capped(', src, mod.__name__)


if __name__ == '__main__':
    unittest.main()
