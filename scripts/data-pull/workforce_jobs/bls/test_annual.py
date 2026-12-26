"""Annual-value rule for LAUS (build_v1.ann): 12-month mean, else BLS's published annual average (M13) flagged, else null. Never a mean of fewer than 12 months."""
import unittest
import build_v1 as B

SID = "LAUCN310550000000006"


def series(months, m13=None, y=2025):
    d = {(y, f"M{m:02d}"): v for m, v in enumerate(months, 1)}
    if m13 is not None:
        d[(y, "M13")] = m13
    return {SID: d}


class Annual(unittest.TestCase):
    def test_complete_year_is_the_mean_of_12_and_unflagged(self):
        why, v, basis = B.ann(series([100.0] * 6 + [200.0] * 6, m13=150.0), SID, 2025)
        self.assertEqual((why, v, basis), (None, 150.0, None))

    def test_missing_month_with_published_annual_uses_it_and_says_so(self):
        m = [100.0] * 9 + [None, 100.0, 100.0]          # October not published (2025 shutdown)
        why, v, basis = B.ann(series(m, m13=100.0), SID, 2025)
        self.assertEqual((why, v, basis), (None, 100.0, B.PUBLISHED_ANNUAL))

    def test_missing_month_without_published_annual_is_null_with_reason_never_a_partial_mean(self):
        m = [100.0] * 9 + [None, 100.0, 100.0]
        why, v, basis = B.ann(series(m), SID, 2025)
        self.assertEqual((why, v, basis), ("source_month_missing", None, None))

    def test_partial_current_year_is_null(self):
        why, v, basis = B.ann(series([5.0] * 10 + [None, None]), SID, 2025)
        self.assertIsNone(v); self.assertEqual(why, "source_month_missing")

    def test_no_data_at_all(self):
        self.assertEqual(B.ann({}, SID, 2025), ("no_series_data", None, None))


if __name__ == "__main__":
    unittest.main()
