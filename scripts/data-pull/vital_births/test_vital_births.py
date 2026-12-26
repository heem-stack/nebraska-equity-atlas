"""Unit tests for the vital-births pipeline (fixtures only, no network).  Run:  python -m unittest scripts/data-pull/vital_births/test_vital_births.py
(jest wrapper: __tests__/vital-births-data.test.ts)."""
import io
import math
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402
import pull_acs_births as acs  # noqa: E402
import ingest_wonder_natality as w  # noqa: E402

HERE = os.path.dirname(__file__)
FIXTURE = os.path.abspath(os.path.join(HERE, '..', '..', '..', '__tests__', 'fixtures', 'vital-births'))


def labels_2023():
    """B13002 (all-race) labels, 2023 layout (copied from api.census.gov/data/2023/acs/acs5/groups/B13002.json)."""
    t = 'Estimate!!Total:'
    b = t + '!!Women who had a birth in the past 12 months:'
    nb = t + '!!Women who did not have a birth in the past 12 months:'
    m, u = '!!Now married (including separated and spouse absent):', '!!Unmarried (never married, widowed, and divorced):'
    L = {'B13002_001E': t, 'B13002_002E': b, 'B13002_003E': b + m, 'B13002_004E': b + m + '!!15 to 19 years old', 'B13002_005E': b + m + '!!20 to 34 years old',
         'B13002_006E': b + m + '!!35 to 50 years old', 'B13002_007E': b + u, 'B13002_008E': b + u + '!!15 to 19 years old', 'B13002_009E': b + u + '!!20 to 34 years old',
         'B13002_010E': b + u + '!!35 to 50 years old', 'B13002_011E': nb, 'B13002_012E': nb + m, 'B13002_016E': nb + u, 'B13002_001M': 'Margin of Error!!Total:'}
    return L


class CensusMath(unittest.TestCase):
    def test_proportion_moe_handbook_formula(self):
        p, moe = c.prop_moe(100, 20, 400, 30)
        self.assertAlmostEqual(p, 0.25)
        self.assertAlmostEqual(moe, math.sqrt(20 ** 2 - 0.25 ** 2 * 30 ** 2) / 400, places=9)  # 0.04635

    def test_proportion_moe_falls_back_to_ratio_formula_when_radicand_negative(self):
        p, moe = c.prop_moe(10, 1, 20, 40)  # 1 - .25*1600 < 0
        self.assertAlmostEqual(moe, math.sqrt(1 + 0.25 * 1600) / 20, places=9)

    def test_sum_moe_is_root_sum_of_squares(self):
        self.assertAlmostEqual(c.sum_moe([3, 4]), 5.0)
        self.assertIsNone(c.sum_moe([None]))

    def test_census_jam_values_are_none_not_numbers(self):
        for v in ('-666666666', '-555555555', '-333333333', '-222222222', '-999999999', None, ''):
            self.assertIsNone(c.num(v), v)
        self.assertEqual(c.num('0'), 0.0)
        self.assertEqual(c.num('12'), 12.0)


class VariableResolution(unittest.TestCase):
    def test_exact_depth_match_separates_subtotal_from_age_leaves(self):
        L = labels_2023()
        self.assertEqual(acs.find(L, 'B13002', acs.BIRTH), 'B13002_002E')
        self.assertEqual(acs.find(L, 'B13002', acs.BIRTH, acs.UNM), 'B13002_007E')          # not 008-010 (age leaves)
        self.assertEqual(acs.find(L, 'B13002', acs.BIRTH, acs.MAR), 'B13002_003E')
        self.assertEqual(acs.find(L, 'B13002', acs.NOBIRTH, acs.UNM), 'B13002_016E')
        self.assertEqual(acs.find(L, 'B13002'), 'B13002_001E')                                # root total
        self.assertEqual(acs.find(L, 'B13002', acs.BIRTH, acs.UNM, acs.AGES['15_19']), 'B13002_008E')

    def test_ambiguous_or_missing_label_raises_instead_of_guessing(self):
        L = labels_2023()
        with self.assertRaises(KeyError):
            acs.find(L, 'B13002', r'^no such segment')
        L['B13002_017E'] = L['B13002_016E']  # duplicate path -> ambiguous
        with self.assertRaises(KeyError):
            acs.find(L, 'B13002', acs.NOBIRTH, acs.UNM)

    def test_margin_of_error_and_annotation_variables_are_never_selected(self):
        L = labels_2023()
        L['B13002_002EA'] = L['B13002_002E']
        self.assertEqual(acs.find(L, 'B13002', acs.BIRTH), 'B13002_002E')


class ComputeCell(unittest.TestCase):
    def spec(self, **kw):
        s = {'scale': 1000.0, 'min_n': 100, 'kind': 'rate', 'unit': 'rate'}
        s.update(kw)
        return s

    def test_rate_per_1000_value_moe_and_counts(self):
        rec = {'X_001E': '1000', 'X_001M': '80', 'X_002E': '50', 'X_002M': '12'}
        v, moe, n, d, sup, why = acs.compute(self.spec(), rec, ['X_002E'], ['X_001E'], 2023, 'county')
        self.assertFalse(sup)
        self.assertAlmostEqual(v, 50.0)
        self.assertEqual((n, d), (50, 1000))
        self.assertAlmostEqual(moe, math.sqrt(12 ** 2 - 0.05 ** 2 * 80 ** 2) / 1000 * 1000, places=2)

    def test_small_universe_is_suppressed_with_reason_never_zero(self):
        rec = {'X_001E': '80', 'X_001M': '30', 'X_002E': '0', 'X_002M': '12'}
        v, moe, n, d, sup, why = acs.compute(self.spec(), rec, ['X_002E'], ['X_001E'], 2023, 'tract')
        self.assertTrue(sup)
        self.assertIsNone(v)
        self.assertEqual(why, 'low_n')

    def test_zero_population_and_no_estimate(self):
        rec = {'X_001E': '0', 'X_001M': '12', 'X_002E': '0', 'X_002M': '12'}
        self.assertEqual(acs.compute(self.spec(min_n=None), rec, ['X_002E'], ['X_001E'], 2023, 'tract')[5], 'zero_population')
        rec = {'X_001E': '-666666666', 'X_002E': '-666666666'}
        self.assertEqual(acs.compute(self.spec(), rec, ['X_002E'], ['X_001E'], 2023, 'tract')[5], 'api_no_estimate')

    def test_share_is_clipped_to_percent_range_and_keeps_zero_events(self):
        rec = {'X_001E': '200', 'X_001M': '20', 'X_002E': '0', 'X_002M': '11'}
        v, moe, n, d, sup, why = acs.compute(self.spec(kind='share', scale=100.0, min_n=30), rec, ['X_002E'], ['X_001E'], 2023, 'zcta')
        self.assertEqual(v, 0.0)  # a true zero estimate with denominator 200 is a value, not a suppression
        self.assertFalse(sup)

    def test_zero_percent_with_margin_over_9_points_is_suppressed_high_moe_and_keeps_the_margin(self):
        spec = self.spec(kind='share', unit='percent', scale=100.0, min_n=30)
        rec = {'X_001E': '60', 'X_001M': '30', 'X_002E': '0', 'X_002M': '12'}      # 0 of 60: MOE = 12/60*100 = 20 points
        v, moe, n, d, sup, why = acs.compute(spec, rec, ['X_002E'], ['X_001E'], 2023, 'zcta')
        self.assertTrue(sup)
        self.assertIsNone(v)
        self.assertEqual(why, 'high_moe')
        self.assertAlmostEqual(moe, 20.0, places=2)
        self.assertEqual((n, d), (0, 60))
        rec = {'X_001E': '2000', 'X_001M': '60', 'X_002E': '0', 'X_002M': '12'}    # 0 of 2,000: MOE 0.6 points -> stays published
        v, moe, n, d, sup, why = acs.compute(spec, rec, ['X_002E'], ['X_001E'], 2023, 'county')
        self.assertEqual((v, sup, why), (0.0, False, None))
        self.assertLessEqual(moe, 9)
        rate = self.spec(kind='rate', unit='rate', scale=1000.0, min_n=100)            # a zero RATE is not a percent: rule F97 does not apply
        rec = {'X_001E': '150', 'X_001M': '30', 'X_002E': '0', 'X_002M': '12'}
        self.assertEqual(acs.compute(rate, rec, ['X_002E'], ['X_001E'], 2023, 'zcta')[4:], (False, None))
        pos = {'X_001E': '60', 'X_001M': '30', 'X_002E': '1', 'X_002M': '12'}          # a non-zero percent with a wide margin is not suppressed by this rule
        self.assertFalse(acs.compute(spec, pos, ['X_002E'], ['X_001E'], 2023, 'zcta')[4])

    def test_count_indicator_has_no_denominator(self):
        rec = {'X_002E': '1558', 'X_002M': '308'}
        v, moe, n, d, sup, why = acs.compute({'scale': 1.0, 'min_n': None, 'kind': 'count'}, rec, ['X_002E'], None, 2023, 'state')
        self.assertEqual((v, moe, n, d), (1558.0, 308.0, 1558.0, None))


class SpecInvariants(unittest.TestCase):
    def test_every_indicator_id_avoids_the_unit_inference_trap_words(self):
        # lib/canonical/units.ts inferUnit() maps ids containing 'mortality'/'incarcera' to rate_per_100k and 'income|wage|...' to usd.
        import pull_chr_natality as chr_
        ids = [s['id'] for s in acs.build_specs()] + [m[1] for m in chr_.MEASURES]
        for i in ids:
            self.assertNotRegex(i, r'mortality|incarcera|income|wage|earning|salary|revenue|index|score|gini', i)

    def test_race_iteration_covers_exactly_the_site_groups_and_excludes_table_A(self):
        slugs = [r[1] for r in acs.RACE_ITER]
        self.assertEqual(sorted(slugs), sorted(['white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other']))
        self.assertNotIn('A', [r[0] for r in acs.RACE_ITER])  # White alone (any ethnicity) overlaps H and I

    def test_ids_are_unique_and_directions_valid(self):
        S = acs.fix_direction(acs.build_specs())
        ids = [s['id'] for s in S]
        self.assertEqual(len(ids), len(set(ids)))
        for s in S:
            self.assertIn(s['direction'], ('lower_better', 'higher_better', 'neutral'))
            self.assertIn(s['unit'], ('rate', 'percent', 'count'))


class WonderIngest(unittest.TestCase):
    def run_fixture(self, name):
        hdr, body, foot = w.parse(os.path.join(FIXTURE, name))
        ledger = []
        rows = w.run_distribution('birthweight', hdr, body, foot, ledger)
        return rows, ledger

    def test_exact_share_when_no_cell_is_hidden(self):
        rows, _ = self.run_fixture('wonder-birthweight-complete.tsv')
        r = next(x for x in rows if x['race_group'] == 'white' and x['year'] == 2020 and x['indicator_id'] == 'nea_births_wonder_lbw_pct')
        # fixture: White 2020, 11 categories all visible; <2500 g = 20+30+40+50+60 = 200 of 2,000 births
        self.assertFalse(r['suppressed'])
        self.assertAlmostEqual(r['value'], 10.0, places=6)
        self.assertEqual((r['numerator'], r['denominator']), (200, 2000))
        self.assertFalse(r['counts_are_lower_bounds'])

    def test_hidden_cells_are_bounded_and_suppressed_unless_they_round_alike(self):
        rows, ledger = self.run_fixture('wonder-birthweight-hidden.tsv')
        r = next(x for x in rows if x['race_group'] == 'black' and x['year'] == 2020 and x['indicator_id'] == 'nea_births_wonder_lbw_pct')
        # Black 2020: 2 of 11 categories hidden (the 499 g cell is in the numerator): bounds must bracket the true value
        self.assertTrue(r['suppressed'])
        self.assertIsNone(r['value'])
        self.assertLess(r['bounds_low'], r['bounds_high'])
        self.assertIn('hidden cells', r['suppression_reason'])
        # the large group with one hidden non-numerator cell has bounds that round alike -> published, flagged as bounded
        t = next(x for x in rows if x['race_group'] == 'white' and x['year'] == 2020 and x['indicator_id'] == 'nea_births_wonder_lbw_pct')
        self.assertFalse(t['suppressed'])
        self.assertTrue(t['counts_are_lower_bounds'])
        self.assertTrue(t['bounds_low'] <= t['value'] <= t['bounds_high'])
        self.assertEqual(round(t['bounds_low'], 1), round(t['bounds_high'], 1))

    def test_edited_file_with_a_visible_cell_under_10_stops(self):
        with self.assertRaises(SystemExit) as cm:
            self.run_fixture('wonder-birthweight-edited-cell.tsv')
        self.assertIn('visible cell', str(cm.exception))

    def test_unknown_race_label_or_category_code_stops_instead_of_guessing(self):
        for fx in ('wonder-birthweight-bad-race.tsv', 'wonder-birthweight-bad-code.tsv'):
            with self.assertRaises(SystemExit):
                self.run_fixture(fx)

    def test_multi_state_export_is_refused(self):
        with self.assertRaises(SystemExit) as cm:
            self.run_fixture('wonder-birthweight-two-states.tsv')
        self.assertIn('Nebraska only', str(cm.exception))

    def test_wilson_interval_stays_inside_0_100(self):
        lo, hi = w.wilson(0.0, 50)
        self.assertEqual(lo, 0.0)
        self.assertGreater(hi, 0.0)
        lo, hi = w.wilson(1.0, 50)
        self.assertEqual(hi, 1.0)
        self.assertIsNone(w.wilson(0.5, 0)[0])


class Efficiency(unittest.TestCase):
    """Machine-efficiency protocol: key-free shared cache, incremental skip, write-if-different, per-stage measurements."""

    def test_cache_key_ignores_the_secret_and_param_order_and_routes_by_host(self):
        u1 = 'https://api.census.gov/data/2023/acs/acs5?get=NAME,B13002_001E&for=state:31&key=SECRET123'
        u2 = 'https://api.census.gov/data/2023/acs/acs5?for=state:31&get=NAME,B13002_001E&key=OTHER'
        p1, _, ident1, h1 = c.cache_path(u1)
        p2, _, ident2, h2 = c.cache_path(u2)
        self.assertEqual(h1, h2)
        self.assertNotIn('SECRET', ident1 + p1)
        self.assertIn('census-api', p1)
        self.assertIn('cdc-socrata', c.cache_path('https://data.cdc.gov/resource/ga7k-kycn.json?x=1')[0])
        self.assertIn('chr', c.cache_path('https://www.countyhealthrankings.org/a.csv')[0])

    def test_write_if_different_leaves_identical_files_untouched(self):
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, 'x.json')
            self.assertEqual(acs.write_if_different(p, iter(['[1,', '2]'])), 'written')
            m = os.path.getmtime(p)
            import time
            time.sleep(0.05)
            self.assertEqual(acs.write_if_different(p, iter(['[1,2]'])), 'unchanged')   # same bytes, different chunking
            self.assertEqual(os.path.getmtime(p), m)
            self.assertEqual(acs.write_if_different(p, iter(['[1,3]'])), 'written')
            self.assertEqual(open(p, encoding='utf-8').read(), '[1,3]')
            self.assertEqual([f for f in os.listdir(d) if '.tmp' in f], [])

    def test_streamed_json_equals_json_dumps(self):
        import json
        rows = [{'a': 1, 'b': None, 'c': 'é'}, {'a': 2, 'b': 0.5, 'c': 'x'}]
        s = ''.join(['['] + [('' if i == 0 else ',') + json.dumps(r, separators=(',', ':'), ensure_ascii=False) for i, r in enumerate(rows)] + [']'])
        self.assertEqual(s, json.dumps(rows, separators=(',', ':'), ensure_ascii=False))

    def test_input_signature_changes_with_file_size_and_fails_closed_on_missing_input(self):
        with tempfile.TemporaryDirectory() as d:
            a = os.path.join(d, 'a.bin')
            open(a, 'wb').write(b'12345')
            s1 = acs.input_signature([a])
            open(a, 'wb').write(b'123456')
            self.assertNotEqual(s1, acs.input_signature([a]))
            self.assertIsNone(acs.input_signature([os.path.join(d, 'missing.bin')]))   # missing cached input -> recompute, never skip

    def test_stage_logger_records_wall_cpu_and_rows(self):
        import json
        with tempfile.TemporaryDirectory() as d:
            old = c.STAGE
            c.STAGE = d
            try:
                with c.stage('unit test stage') as st:
                    st.rows = 7
                rec = json.loads(open(os.path.join(d, 'perf_log.jsonl'), encoding='utf-8').read().splitlines()[-1])
            finally:
                c.STAGE = old
            self.assertEqual((rec['stage'], rec['rows']), ('unit test stage', 7))
            self.assertGreaterEqual(rec['wall_s'], 0)
            self.assertIn('cpu_s', rec)

    def test_spec_signature_changes_when_a_spec_or_the_geography_universe_changes(self):
        S = acs.fix_direction(acs.build_specs())
        base = acs.specs_signature(S, {'1': 1}, {'68001'}, {'31001965400'})
        self.assertEqual(base, acs.specs_signature(S, {'1': 1}, {'68001'}, {'31001965400'}))
        self.assertNotEqual(base, acs.specs_signature(S, {'1': 1}, {'68001', '68002'}, {'31001965400'}))
        S2 = [dict(s) for s in S]
        S2[0]['label'] += ' x'
        self.assertNotEqual(base, acs.specs_signature(S2, {'1': 1}, {'68001'}, {'31001965400'}))


if __name__ == '__main__':
    unittest.main()
