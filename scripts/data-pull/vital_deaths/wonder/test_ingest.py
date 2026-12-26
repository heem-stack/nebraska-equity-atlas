import os, sys, unittest
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import ingest_wonder_export as w


class Ingest(unittest.TestCase):
    def setUp(self):
        hdr, data = w.read_export(os.path.join(HERE, 'fixtures', 'wonder_state_race_icd113_sample.txt'))
        self.rows, self.ids, self.skipped = w.build_rows(data, 'state', 'ucd_icd113', '2022', 'test')

    def cell(self, race, kind):
        r = [x for x in self.rows if x['race_group'] == race and x['indicator_id'].endswith(kind)]
        self.assertEqual(len(r), 1, (race, kind, len(r)))
        return r[0]

    def test_footer_not_parsed_as_data(self):
        self.assertEqual(len(w.read_export(os.path.join(HERE, 'fixtures', 'wonder_state_race_icd113_sample.txt'))[1]), 6)

    def test_suppressed_is_null_not_zero(self):
        d = self.cell('asian', '_deaths'); self.assertIsNone(d['value']); self.assertTrue(d['suppressed']); self.assertEqual(d['suppression_reason'], 'low_n')
        r = self.cell('asian', 'age_adjusted_rate'); self.assertIsNone(r['value']); self.assertTrue(r['suppressed'])

    def test_unreliable_kept_and_flagged(self):
        r = self.cell('aian', 'age_adjusted_rate'); self.assertEqual(r['value'], 126.3); self.assertEqual(r['quality_flag'], 'unreliable'); self.assertFalse(r['suppressed'])

    def test_values_and_race_basis(self):
        self.assertEqual(self.cell('white', '_deaths')['value'], 3870.0)
        b = self.cell('black', 'age_adjusted_rate'); self.assertEqual((b['value'], b['ci_low'], b['ci_high']), (205.1, 172.0, 238.2))
        h = self.cell('hispanic', 'age_adjusted_rate'); self.assertEqual(h['value'], 98.4)  # Hispanic any race row maps to hispanic

    def test_combined_api_group_not_loaded(self):
        self.assertTrue(any(k.startswith('race_not_canonical:Asian or Pacific Islander') for k in self.skipped))
        self.assertFalse([x for x in self.rows if x['value'] == 60.0])

    def test_one_rate_per_cell(self):
        self.assertFalse([x for x in self.rows if x['indicator_id'].endswith('crude_rate')])


if __name__ == '__main__':
    unittest.main()
