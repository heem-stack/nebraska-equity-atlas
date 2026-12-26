"""Unit tests (fixtures only, no network) for the non-obvious SDWIS rules in pull_water_sdwa.py.
Run: python -I -m unittest scripts/data-pull/environment/test_water_sdwa.py   (or: python -I test_water_sdwa.py)"""
import datetime
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pull_water_sdwa as W  # noqa: E402


def vrow(**kw):
    base = {'PWSID': 'NE3100001', 'VIOLATION_ID': '1', 'COMPL_PER_BEGIN_DATE': '01/01/2010', 'COMPL_PER_END_DATE': '12/31/2010',
            'NON_COMPL_PER_BEGIN_DATE': '01/01/2010', 'NON_COMPL_PER_END_DATE': '03/31/2011', 'CALCULATED_RTC_DATE': '', 'VIOLATION_STATUS': 'Resolved',
            'VIOLATION_CATEGORY_CODE': 'MCL', 'IS_HEALTH_BASED_IND': 'Y', 'CONTAMINANT_CODE': '1040', 'RULE_FAMILY_CODE': '330',
            'ENFORCEMENT_ID': '', 'ENFORCEMENT_DATE': '', 'ENF_ACTION_CATEGORY': ''}
    base.update(kw)
    return base


class Dates(unittest.TestCase):
    def test_open_ended_marker_is_not_a_date_and_means_open(self):
        self.assertIsNone(W.dt('--->'))
        r = vrow(NON_COMPL_PER_END_DATE='--->', VIOLATION_STATUS='Resolved')
        self.assertEqual(W.viol_end(r), datetime.date(2026, 9, 30))

    def test_end_date_precedence(self):
        self.assertEqual(W.viol_end(vrow()), datetime.date(2011, 3, 31))
        r = vrow(NON_COMPL_PER_END_DATE='', CALCULATED_RTC_DATE='06/30/2012')
        self.assertEqual(W.viol_end(r), datetime.date(2012, 6, 30))
        r = vrow(NON_COMPL_PER_END_DATE='', CALCULATED_RTC_DATE='', COMPL_PER_END_DATE='12/31/2010')
        self.assertEqual(W.viol_end(r), datetime.date(2010, 12, 31))
        r = vrow(NON_COMPL_PER_END_DATE='', VIOLATION_STATUS='Unaddressed')
        self.assertEqual(W.viol_end(r).year, 2026)


class Dedupe(unittest.TestCase):
    def test_violation_repeated_for_each_enforcement_action_counts_once(self):
        rows = [vrow(ENFORCEMENT_ID='10', ENFORCEMENT_DATE='02/01/2010', ENF_ACTION_CATEGORY='Informal'),
                vrow(ENFORCEMENT_ID='11', ENFORCEMENT_DATE='05/01/2010', ENF_ACTION_CATEGORY='Formal'),
                vrow(VIOLATION_ID='', ENFORCEMENT_ID='12', ENFORCEMENT_DATE='06/01/2012', ENF_ACTION_CATEGORY='Formal')]
        old = W.rd
        W.rd = lambda name, d=None: rows
        try:
            viol, enf, skipped = W.load_violations({'NE3100001': {}})
        finally:
            W.rd = old
        self.assertEqual(len(viol), 1)
        self.assertEqual(len(enf), 3)  # three distinct enforcement ids; the enforcement-only row has no violation
        self.assertEqual(skipped, 0)
        v = next(iter(viol.values()))
        self.assertTrue(v['hb'] and not v['mr'] and v['fam'] == 'inorganic' and v['by'] == 2010 and v['ey'] == 2011)

    def test_monitoring_categories_are_not_health_based(self):
        for cat in ('MR', 'MON', 'RPT'):
            old = W.rd
            W.rd = lambda name, d=None, c=cat: [vrow(VIOLATION_CATEGORY_CODE=c, IS_HEALTH_BASED_IND='N')]
            try:
                viol, _, _ = W.load_violations({'NE3100001': {}})
            finally:
                W.rd = old
            v = next(iter(viol.values()))
            self.assertTrue(v['mr'] and not v['hb'])


class Aggregation(unittest.TestCase):
    def setUp(self):
        self.systems = {'NE1': {'POPULATION_SERVED_COUNT': '1000'}, 'NE2': {'POPULATION_SERVED_COUNT': '300'}}
        self.geo = {'NE1': ['31001', '31003'], 'NE2': ['31003']}

    def v(self, pw, by, ey, hb=True, fam='microbial', **kw):
        d = {'pwsid': pw, 'by': by, 'ey': ey, 'hb': hb, 'mr': not hb, 'fam': fam, 'cont': '3100', 'open': False, 'cat': 'MCL'}
        d.update(kw)
        return d

    def test_started_counts_in_every_county_and_active_years_span_begin_to_end(self):
        viol = {('NE1', '1'): self.v('NE1', 2010, 2012)}
        a = W.aggregate(self.systems, self.geo, viol, {})
        self.assertEqual(a['hb_started'][('31001', 2010)], 1)
        self.assertEqual(a['hb_started'][('31003', 2010)], 1)
        self.assertEqual(sorted(y for (g, y) in a['hb_systems'] if g == '31001'), [2010, 2011, 2012])

    def test_population_is_split_equally_across_counties_and_systems_are_not_double_counted(self):
        viol = {('NE1', '1'): self.v('NE1', 2010, 2010), ('NE1', '2'): self.v('NE1', 2010, 2010), ('NE2', '3'): self.v('NE2', 2010, 2010)}
        a = W.aggregate(self.systems, self.geo, viol, {})
        self.assertEqual(a['hb_systems'][('31003', 2010)], 2)  # NE1 once even with two violations
        self.assertEqual(a['hb_pop'][('31001', 2010)], 500.0)
        self.assertEqual(a['hb_pop'][('31003', 2010)], 500.0 + 300.0)

    def test_years_outside_2000_2025_are_dropped_and_enforcement_split_formal_informal(self):
        viol = {('NE1', '1'): self.v('NE1', 1995, 1996), ('NE1', '2'): self.v('NE1', 2024, 2030)}
        enf = {('NE1', '9'): (datetime.date(2015, 5, 1), 'Formal'), ('NE1', '8'): (datetime.date(2015, 6, 1), 'Resolving')}
        a = W.aggregate(self.systems, self.geo, viol, enf)
        self.assertNotIn(('31001', 1995), a['hb_started'])
        self.assertEqual(max(y for (g, y) in a['hb_systems']), 2025)
        self.assertEqual(a['enf_formal'][('31001', 2015)], 1)
        self.assertNotIn('enf_informal', a)

    def test_contaminant_and_open_breakdowns(self):
        viol = {('NE1', '1'): self.v('NE1', 2011, 2011, cont='1040', fam='inorganic', open=True)}
        a = W.aggregate(self.systems, self.geo, viol, {})
        self.assertEqual(a['hb_nitrate'][('31001', 2011)], 1)
        self.assertEqual(a['hb_open_started'][('31001', 2011)], 1)
        self.assertEqual(a['hb_inorganic'][('31001', 2011)], 1)


class Shares(unittest.TestCase):
    def test_share_above_100_is_withheld_not_capped(self):
        r = W.pct_row('x', 'l', 'county', '31001', 'A', 1200.0, 1000, 50, 2020, source='s')
        self.assertIsNone(r['value'])
        self.assertTrue(r['suppressed'])
        self.assertEqual(r['suppression_reason'], 'allocated_population_exceeds_county_population')
        self.assertEqual((r['numerator'], r['denominator']), (1200.0, 1000))

    def test_share_carries_numerator_denominator_and_denominator_only_moe(self):
        r = W.pct_row('x', 'l', 'county', '31001', 'A', 250.0, 1000, 100, 2020, source='s')
        self.assertEqual(r['value'], 25.0)
        self.assertAlmostEqual(r['moe'], 2.5)  # 25% * 100/1000
        self.assertEqual(r['moe_level'], 0.9)

    def test_zero_denominator_gives_no_row(self):
        self.assertIsNone(W.pct_row('x', 'l', 'county', '31001', 'A', 5.0, 0, None, 2020))


class Places(unittest.TestCase):
    def test_name_normalisation(self):
        self.assertEqual(W.norm_name('La Vista'), W.norm_name('LAVISTA'))
        self.assertEqual(W.norm_name("O'Neill"), 'ONEILL')


if __name__ == '__main__':
    unittest.main()
