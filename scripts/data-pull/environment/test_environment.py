"""Unit tests (fixtures, no network) for the non-obvious rules of the environment pullers."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(__file__))
import derive_race_exposure as dre  # noqa: E402
import pull_eji  # noqa: E402
import pull_nri  # noqa: E402
import pull_noaa  # noqa: E402
import stage  # noqa: E402
from stage import row, tract_name  # noqa: E402


class StageRules(unittest.TestCase):
    def test_none_is_suppressed_never_zero(self):
        r = row('x', 'X', 'county', '31055', 'Douglas County, Nebraska', None, 2020, 'count', suppression_reason='low_n')
        self.assertTrue(r['suppressed'])
        self.assertIsNone(r['value'])
        z = row('x', 'X', 'county', '31055', 'Douglas County, Nebraska', 0, 2020, 'count')
        self.assertFalse(z['suppressed'])
        self.assertEqual(z['value'], 0)

    def test_tract_name(self):
        self.assertEqual(tract_name('31001965400'), 'Census Tract 9654; Adams County; Nebraska')
        self.assertEqual(tract_name('31055007402'), 'Census Tract 74.02; Douglas County; Nebraska')


class NriRules(unittest.TestCase):
    def rec(self, **kw):
        a = {'STCOFIPS': '31055', 'TRACTFIPS': '31055007402', 'POPULATION': 3000}
        a.update(kw)
        return a

    def test_zero_expected_loss_is_a_real_zero_but_no_rating_score_is_null(self):
        specs = [s for s in pull_nri.spec() if s[0] in ('nea_env_nri_drought_eal', 'nea_env_nri_drought_risk')]
        rows = pull_nri.rows_for(self.rec(DRGT_EALT=0, DRGT_EALR='No Expected Annual Losses', DRGT_RISKS=0, DRGT_RISKR='No Rating'), 'tract', specs)
        by = {r['indicator_id']: r for r in rows}
        self.assertEqual(by['nea_env_nri_drought_eal']['value'], 0.0)
        self.assertFalse(by['nea_env_nri_drought_eal']['suppressed'])
        self.assertIsNone(by['nea_env_nri_drought_risk']['value'])
        self.assertEqual(by['nea_env_nri_drought_risk']['suppression_reason'], 'nri_no_rating')

    def test_not_applicable_hazard_has_no_row(self):
        specs = [s for s in pull_nri.spec() if s[0] == 'nea_env_nri_tornado_eal']
        self.assertEqual(pull_nri.rows_for(self.rec(TRND_EALT=None, TRND_EALR='Not Applicable'), 'tract', specs), [])

    def test_rated_value_kept_with_rating(self):
        specs = [s for s in pull_nri.spec() if s[0] == 'nea_env_nri_risk_score']
        r = pull_nri.rows_for(self.rec(RISK_SCORE=95.86, RISK_RATNG='Relatively High'), 'county', specs)[0]
        self.assertEqual((r['value'], r['rating'], r['geography_level']), (95.86, 'Relatively High', 'county'))


class DerivedExposure(unittest.TestCase):
    counts = {
        '31001000100': {'all': (1000.0, 100.0), 'black': (300.0, 50.0), 'white': (90.0, 40.0)},
        '31001000200': {'all': (1000.0, 100.0), 'black': (100.0, 30.0), 'white': (800.0, 90.0)},
        '31003000100': {'all': (500.0, 60.0), 'black': (10.0, 15.0), 'white': (400.0, 50.0)},
    }
    pm = {'31001000100': 8.0, '31001000200': 10.0, '31003000100': 6.0}

    def test_population_weighted_mean(self):
        r = dre.aggregate(self.counts, self.pm, mean=True)
        v = r[('county', '31001', 'black')][0]
        self.assertAlmostEqual(v, (300 * 8 + 100 * 10) / 400)
        # state combines all tracts of the group
        st = r[('state', '31', 'all')]
        self.assertAlmostEqual(st[0], (1000 * 8 + 1000 * 10 + 500 * 6) / 2500)

    def test_group_under_100_is_suppressed_not_zero(self):
        r = dre.aggregate(self.counts, self.pm, mean=True)
        v, numer, den, moe, n, why = r[('county', '31003', 'black')]
        self.assertIsNone(v)
        self.assertEqual(why, 'group_population_under_100')

    def test_share_in_high_class_with_moe(self):
        r = dre.aggregate(self.counts, self.pm, high_fn=lambda x: x >= 9.0)
        v, numer, den, moe, n, why = r[('county', '31001', 'white')]
        self.assertAlmostEqual(v, 100.0 * 800 / 890)
        self.assertEqual((numer, den), (800.0, 890.0))
        self.assertGreater(moe, 0)

    def test_groups_are_not_summed(self):
        # the function returns one row per group; 'all' is its own ACS total, never the sum of groups
        r = dre.aggregate(self.counts, self.pm, mean=True)
        self.assertEqual(r[('county', '31001', 'all')][2], 2000.0)


class GateRules(unittest.TestCase):
    def test_zero_pct_high_moe_is_suppressed(self):
        rs = [row('p', 'P', 'county', '31001', 'Adams County, Nebraska', 0.0, 2020, 'percent_0_100', moe=12.0, numerator=0, denominator=80),
              row('p', 'P', 'county', '31003', 'Antelope County, Nebraska', 0.0, 2020, 'percent_0_100', moe=4.0),
              row('p', 'P', 'county', '31005', 'Arthur County, Nebraska', 0.0, 2020, 'proportion', moe=0.2),
              row('p', 'P', 'county', '31007', 'Banner County, Nebraska', 1.5, 2020, 'percent_0_100', moe=30.0),
              row('c', 'C', 'county', '31001', 'Adams County, Nebraska', 0, 2020, 'count', moe=40.0)]
        self.assertEqual(stage.apply_zero_pct_rule(rs), 2)
        self.assertIsNone(rs[0]['value'])
        self.assertEqual((rs[0]['suppression_reason'], rs[0]['denominator']), ('high_moe', 80))
        self.assertEqual(rs[1]['value'], 0.0)       # MOE 4 points: stays published
        self.assertIsNone(rs[2]['value'])            # proportion MOE 0.2 = 20 points
        self.assertEqual(rs[3]['value'], 1.5)       # not zero
        self.assertEqual(rs[4]['value'], 0)         # a count is never a percent

    def test_year_range_name_and_history_name(self):
        f = 'geo_indicators_environment_epa_tri_tract_1987_2021.json'
        self.assertEqual(stage.shard_name(f, [{'year': 1990}, {'year': 2021}]), 'geo_indicators_environment_epa_tri_tract_1990_2021.json')
        self.assertEqual(stage.shard_name('geo_indicators_environment_usdm_county.json', [{'year': 2000}]), 'geo_indicators_environment_usdm_county.json')
        self.assertEqual(stage.history_name(f), 'environment_epa_tri_tract_history_download.json')
        self.assertFalse(stage.history_name(f).startswith('geo_indicators_'))

    def test_top_quintile_cut_keeps_one_scale(self):
        vals = [float(i) for i in range(1, 101)]
        cut = dre.top_quintile_cut(vals)
        self.assertEqual(cut, 80.0)
        self.assertEqual(sum(1 for v in vals if v >= cut), 21)  # nearest rank: the cut itself is included
        self.assertIsNone(dre.top_quintile_cut([1.0] * 10))


class Parsers(unittest.TestCase):
    def test_noaa_money(self):
        self.assertEqual(pull_noaa.money('10.00K'), 10000.0)
        self.assertEqual(pull_noaa.money('1.5M'), 1500000.0)
        self.assertEqual(pull_noaa.money(''), 0.0)
        self.assertEqual(pull_noaa.money('0.00K'), 0.0)

    def test_eji_null_sentinel(self):
        self.assertIsNone(pull_eji.fv('-999'))
        self.assertIsNone(pull_eji.fv(''))
        self.assertEqual(pull_eji.fv('0'), 0.0)
        self.assertEqual(pull_eji.fv('0.5'), 0.5)


if __name__ == '__main__':
    unittest.main()
