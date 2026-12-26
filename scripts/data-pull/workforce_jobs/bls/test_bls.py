"""Unit tests for the BLS transforms (fixtures only, no network). Run: python -m unittest test_bls -v"""
import json, unittest
from pathlib import Path
import qcew, build_v1, common as C

FIX = Path(__file__).resolve().parents[4] / "__tests__" / "fixtures" / "workforce-jobs-bls"
TTL = {"23": "Construction", "11": "Agriculture", "10": "Total", "99": "Unclassified"}


class T(unittest.TestCase):
    def rows(self):
        src = json.loads((FIX / "qcew_slim_fixture.json").read_text(encoding="utf-8"))
        return qcew.convert(src, "31001", "Adams County, Nebraska", 2024, TTL)

    def test_suppressed_cell_is_null_with_reason_never_zero(self):
        r = [x for x in self.rows() if x["naics_code"] == "11"]
        self.assertTrue(r and all(x["value"] is None and x["suppression_reason"] == "source_disclosure_suppressed" and x["suppressed"] for x in r))

    def test_zero_employment_wage_is_undefined_not_zero(self):
        w = [x for x in self.rows() if x["indicator_id"] == "qcew_avg_weekly_wage" and x["ownership"] == "federal government"][0]
        self.assertIsNone(w["value"]); self.assertEqual(w["suppression_reason"], "zero_employment_wage_undefined")
        e = [x for x in self.rows() if x["indicator_id"] == "qcew_employment" and x["ownership"] == "federal government"][0]
        self.assertEqual(e["value"], 0)

    def test_unclassified_sector_dropped_and_sector_has_no_total_wages(self):
        rows = self.rows()
        self.assertFalse([x for x in rows if x["naics_code"] == "99"])
        self.assertFalse([x for x in rows if x["naics_code"] == "23" and x["indicator_id"] == "qcew_total_wages"])
        self.assertEqual({x["geography_level"] for x in rows}, {"county"})

    def test_annual_mean_needs_all_twelve_months(self):
        V = {"S": {(2020, f"M{m:02d}"): float(m) for m in range(1, 13)}, "T": {(2020, f"M{m:02d}"): (None if m == 5 else 1.0) for m in range(1, 13)}}
        self.assertEqual(build_v1.mean12(V, "S", 2020), (None, 6.5))
        self.assertEqual(build_v1.mean12(V, "T", 2020), ("source_month_missing", None))
        self.assertEqual(build_v1.mean12(V, "S", 2019), ("no_series_data", None))


if __name__ == "__main__":
    unittest.main()
