"""Unit tests (python -m unittest, run with the script dir on the path): annualisation, status-flag handling, labels, race basis, redaction. No network."""
import os, sys, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C
import meta as M
import qwi_build as B
import lodes_build as L


def q(vals, flags):
    return {i + 1: {'Emp': (v, f)} for i, (v, f) in enumerate(zip(vals, flags))}


class T(unittest.TestCase):
    def test_mean_rounds_to_whole_workers(self):
        v, st, reason, fs, qual = B.annual(q([10, 11, 11, 11], ['1'] * 4), 'Emp', 'mean')
        self.assertEqual((v, st, qual, fs), (10.75, 'ok', 'ok', '1111'))
        self.assertEqual(B.whole(v), 11.0)
        self.assertEqual(B.whole(10.5), 11.0)      # half rounds up, not to even

    def test_sum_and_rate(self):
        self.assertEqual(B.annual(q([1, 2, 3, 4], ['1'] * 4), 'Emp', 'sum')[0], 10)
        self.assertAlmostEqual(B.annual(q([0.2, 0.2, 0.2, 0.2], ['1'] * 4), 'Emp', 'rate100')[0], 20.0)

    def test_suppressed_quarter_makes_year_suppressed_with_reason(self):
        v, st, reason, fs, qual = B.annual(q([5, None, 5, 5], ['1', '5', '1', '1']), 'Emp', 'mean')
        self.assertEqual((v, st, reason), (None, 'supp', 'source_suppressed'))

    def test_not_available_and_incomplete(self):
        self.assertEqual(B.annual(q([5, 5, 5, 5], ['1', '-1', '1', '1']), 'Emp', 'sum')[2], 'source_not_available')
        v, st, reason, *_ = B.annual({1: {'Emp': (5, '1')}, 2: {'Emp': (5, '1')}, 3: None, 4: {'Emp': (5, '1')}}, 'Emp', 'sum')
        self.assertEqual((v, st, reason), (None, 'supp', 'incomplete_year'))

    def test_no_record_is_not_enumerated(self):
        self.assertEqual(B.annual({1: None, 2: None, 3: None, 4: None}, 'Emp', 'mean')[1], 'none')

    def test_fuzzed_and_derived_flags_kept_but_marked(self):
        self.assertEqual(B.annual(q([5, 5, 5, 5], ['1', '9', '1', '1']), 'Emp', 'sum')[4], 'fuzzed')
        self.assertEqual(B.annual(q([5, 5, 5, 5], ['1', '6', '1', '1']), 'Emp', 'sum')[4], 'derived')

    def test_labels_unique_and_ids_have_metadata(self):
        labs = [e['label'] for e in M.M.values()]
        self.assertEqual(len(labs), len(set(labs)))
        for i, e in M.M.items():
            self.assertIn(e['unit'], ('count', 'usd', 'percent_0_100'))
            self.assertIn(e['direction'], ('higher_better', 'lower_better', 'neutral'))
            self.assertTrue(e['race_basis'] and e['race_basis_note'])

    def test_existing_ids_keep_registered_labels(self):
        self.assertEqual(M.label('qwi_hires'), 'Hires per year (QWI)')
        self.assertEqual(M.label('lodes_jobs_by_workplace'), 'Jobs located in the area, by worker race (LODES)')

    def test_private_ownership_stated(self):
        self.assertIn('private', M.M['qwi_avg_employment']['definition'].lower())
        self.assertIn('A00', M.M['qwi_avg_employment_all_ownership']['definition'])

    def test_lodes_race_columns_are_alone_any_ethnicity(self):
        self.assertEqual(L.RACES['white'], 'CR01'); self.assertEqual(L.RACES['hispanic'], 'CT02')
        self.assertEqual(M.M['lodes_jobs_by_residence']['race_basis'], 'alone_any_origin')

    def test_redaction(self):
        C.ENV['CENSUS_API_KEY'] = 'abc123SECRET'
        self.assertNotIn('abc123SECRET', C.redact('https://x?key=abc123SECRET&a=1 abc123SECRET'))
        self.assertIn('key=<KEY>', C.redact('https://x?a=1&key=zzz'))


if __name__ == '__main__':
    unittest.main()
