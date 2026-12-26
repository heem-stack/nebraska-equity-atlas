"""Unit tests for the ACS workforce pull (fixtures only, no network). Run: python -m unittest test_acs -v   (from this folder)"""
import unittest, math
import pull as P
import specs as SP

LBL = {  # trimmed B20005-like labels (2024 layout) + a layout-drifted variant
    "B20005_001E": "Estimate!!Total:",
    "B20005_002E": "Estimate!!Total:!!Male:",
    "B20005_003E": "Estimate!!Total:!!Male:!!Worked full-time, year-round in the past 12 months:",
    "B20005_006E": "Estimate!!Total:!!Male:!!Worked full-time, year-round in the past 12 months:!!With earnings:!!$1 to $2,499 or loss",
    "B20005_050E": "Estimate!!Total:!!Female:!!Worked full-time, year-round in the past 12 months:",
    "B20005_053E": "Estimate!!Total:!!Female:!!Worked full-time, year-round in the past 12 months:!!With earnings:!!$1 to $2,499 or loss",
    "B20005_003M": "Margin of Error!!Total:!!Male:!!Worked full-time, year-round in the past 12 months:",
}


class T(unittest.TestCase):
    def test_path_strips_estimate_total_and_colons(self):
        self.assertEqual(P.path_of("Estimate!!Total:!!Male:!!Worked full-time, year-round in the past 12 months:"),
                         ["male", "worked full-time, year-round in the past 12 months"])
        self.assertEqual(P.path_of("Estimate!!Total:"), [])

    def test_resolve_by_label_not_position(self):
        v = P.resolve(LBL, "B20005", [SP.S([SP.SEX, r"^worked full-time, year-round"], 2)])
        self.assertEqual(sorted(v), ["B20005_003E", "B20005_050E"])      # M variables are never selected
        v = P.resolve(LBL, "B20005", [SP.S([])])
        self.assertEqual(v, ["B20005_001E"])

    def test_resolve_fails_loudly_on_layout_change(self):
        with self.assertRaises(P.Layout):
            P.resolve(LBL, "B20005", [SP.S([SP.SEX, r"^worked full-time, year-round"], 3)])   # expected 3 cells, only 2 exist
        with self.assertRaises(P.Layout):
            P.resolve(LBL, "B20005", [SP.S([r"^nonexistent$"], 1)])

    def test_prop_moe_matches_census_handbook(self):
        p, m = P.prop_moe(50.0, 10.0, 200.0, 20.0)       # p=.25 ; radicand = 100 - .0625*400 = 75 -> sqrt(75)/200
        self.assertAlmostEqual(p, 0.25); self.assertAlmostEqual(m, math.sqrt(75) / 200)
        p, m = P.prop_moe(5.0, 0.4, 200.0, 20.0)         # negative radicand -> ratio formula (plus sign)
        self.assertAlmostEqual(m, math.sqrt(0.16 + (0.025 ** 2) * 400) / 200)

    def test_compute_suppression_and_scale(self):
        rec = {"A_001E": "150", "A_001M": "30", "A_002E": "60", "A_002M": "20", "B_001E": "40", "B_001M": "20", "B_002E": "30", "B_002M": "15", "N_001E": "-666666666", "N_001M": "-555555555"}
        v, m, n, d, r = P.compute(["A_002E"], ["A_001E"], rec, 100)
        self.assertEqual((v, n, d, r), (40.0, 60, 150, None)); self.assertGreater(m, 0)          # stored 0-100, counts kept
        v, m, n, d, r = P.compute(["B_002E"], ["B_001E"], rec, 100)                                # denominator 40 < 100
        self.assertIsNone(v); self.assertEqual((n, d, r), (30, 40, "small_denominator"))           # never a number for a thin universe
        v, m, n, d, r = P.compute(["N_001E"], ["A_001E"], rec, 100)                                # Census null numerator
        self.assertIsNone(v); self.assertEqual(r, "no_estimate")                                   # null, not 0
        rec["Z_001E"] = "0"; rec["Z_001M"] = "0"; rec["Z_002E"] = "0"; rec["Z_002M"] = "0"
        self.assertEqual(P.compute(["Z_002E"], ["Z_001E"], rec, 100)[4], "zero_population")
        rec["Q_001E"] = "300"; rec["Q_001M"] = "10"; rec["Q_002E"] = "400"; rec["Q_002M"] = "10"
        self.assertEqual(P.compute(["Q_002E"], ["Q_001E"], rec, 100)[4], "numerator_exceeds_denominator")  # a share above 100% is never published

    def test_tier(self):
        self.assertEqual(P.tier(50.0, 5.0), "high"); self.assertEqual(P.tier(10.0, 8.0), "low"); self.assertIsNone(P.tier(None, 3.0))

    def test_specs_are_well_formed_and_unique(self):
        ss = SP.build_specs(); ids = [s["id"] for s in ss]; labels = [s["label"] for s in ss if not s["existing"]]
        self.assertEqual(len(ids), len(set(ids))); self.assertEqual(len(labels), len(set(labels)))   # no duplicate ids or labels (LABEL_DUP)
        for s in ss:
            self.assertIn(s["direction"], ("higher_better", "lower_better", "neutral"))
            for st in s["sets"]:
                for r in st["races"]: self.assertIn(r, SP.RACE_ORDER)
                self.assertTrue(st["num"] and st["den"])
        iterated = [s for s in ss if any(st["iter"] for st in s["sets"])]
        for s in iterated:     # race-iterated measures always carry the overlap warning
            self.assertEqual(s["race_basis"][0], "acs_iteration"); self.assertIn("never sum", s["race_basis"][1])

    def test_white_is_iteration_h_not_all(self):
        self.assertEqual(SP.LETTER["white"], "H"); self.assertEqual(SP.LETTER["hispanic"], "I"); self.assertEqual(SP.LETTER["black"], "B")


if __name__ == "__main__":
    unittest.main()
