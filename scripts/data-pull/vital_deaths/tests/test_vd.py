import os, sys, unittest
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import _vd as v
import pull_life_expectancy as le
import pull_miov as miov


class Helpers(unittest.TestCase):
    def test_num_sentinels_and_text(self):
        for s in (None, '', 'NA', '*', 'Suppressed', 'Unreliable', '-999', '-999.0000000000000', '-666666666'):
            self.assertIsNone(v.num(s), s)
        self.assertEqual(v.num('1,234.5'), 1234.5)
        self.assertEqual(v.num('0'), 0.0)  # a true zero is a value, not a suppression

    def test_suppressed_rows_are_null_with_reason_never_zero(self):
        r = v.make_row('x', 'X', '31', 'state', 'Nebraska', 'black', 2022, None, 'rate_per_100k', 'S', reason='low_n')
        self.assertIsNone(r['value']); self.assertTrue(r['suppressed']); self.assertEqual(r['suppression_reason'], 'low_n')
        z = v.make_row('x', 'X', '31', 'state', 'Nebraska', 'black', 2022, 0, 'count', 'S')
        self.assertEqual(z['value'], 0); self.assertFalse(z['suppressed'])  # zero deaths is a real count

    def test_write_guard_and_duplicate_keys(self):
        with self.assertRaises(SystemExit):
            v.write_rows('geo_indicators_health_brfss.json', [])
        a = v.make_row('x', 'X', '31', 'state', 'Nebraska', 'all', 2022, 1, 'count', 'S')
        with self.assertRaises(SystemExit):
            v.write_rows('geo_indicators_health_vital_deaths__unit_test.json', [a, dict(a)])

    def test_unknown_race_never_invented(self):
        self.assertEqual(v.make_row('x', 'X', '31', 'state', 'N', 'martian', 2022, 1, 'count', 'S')['race_group'], 'other')


class Rules(unittest.TestCase):
    def test_usaleep_tract_code(self):
        self.assertEqual(le.tract_code('9654.00'), '965400')
        self.assertEqual(le.tract_code('9654.01'), '965401')
        self.assertEqual(le.tract_code('1.00'), '000100')

    def test_miov_ci_parse(self):
        self.assertEqual(miov.parse_ci('8.2-17.4'), (8.2, 17.4))
        self.assertEqual(miov.parse_ci('-999'), (None, None))
        self.assertEqual(miov.parse_ci(None), (None, None))


if __name__ == '__main__':
    unittest.main()
