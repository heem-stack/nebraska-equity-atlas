"""Unit tests for the DOL transforms and client (synthetic rows shaped like the catalog's column metadata; no network, no key).
These rows are test inputs only and are never staged. Run: python -m unittest test_dol -v"""
import datetime, os, tempfile, unittest, urllib.request, json
from pathlib import Path
from unittest import mock
import dol_api as D, dol_build as B, secure as S

FAKE = "DOLTESTKEY-abcdef012345"


def weekly(year_from, year_to, c3=lambda d: 100, c8=lambda d: 1000, st="NE", drop=None):
    rows, d = [], datetime.date(year_from, 1, 6)           # first Saturday of 2010 is Jan 2; use Saturdays
    d = datetime.date(year_from, 1, 1)
    while d.weekday() != 5:
        d += datetime.timedelta(days=1)
    while d.year <= year_to:
        if drop is None or d != drop:
            rows.append({"st": st, "rptdate": d.isoformat() + "T00:00:00", "c2": (d - datetime.timedelta(days=7)).isoformat() + "T00:00:00", "c3": c3(d), "c8": c8(d)})
        d += datetime.timedelta(days=7)
    return rows


class UI(unittest.TestCase):
    def test_complete_years_sum_and_other_states_ignored(self):
        rows = weekly(2018, 2019) + weekly(2018, 2019, st="IA", c3=lambda d: 7)
        out, gaps, summ = B.ui_annual(rows)
        v = {(r["indicator_id"], r["year"]): r["value"] for r in out}
        n = summ["initial"][2019]["weeks"]
        self.assertIn(n, (52, 53)); self.assertEqual(v[("dol_ui_initial_claims_annual", 2019)], 100 * n)
        self.assertTrue(all(r["geography_id"] == "31" and r["race_group"] == "all" for r in out))

    def test_partial_latest_year_not_staged_and_listed_as_gap(self):
        rows = weekly(2018, 2019)
        rows = [r for r in rows if not r["rptdate"].startswith("2019-1")]      # cut the year short
        out, gaps, _ = B.ui_annual(rows)
        self.assertFalse([r for r in out if r["year"] == 2019 and r["indicator_id"] == "dol_ui_initial_claims_annual"])
        self.assertTrue(any("2019" in g for g in gaps))

    def test_missing_week_value_makes_year_null_with_reason_never_zero(self):
        rows = weekly(2018, 2019); rows[10]["c3"] = None
        out, _, _ = B.ui_annual(rows)
        r = [x for x in out if x["indicator_id"] == "dol_ui_initial_claims_annual" and x["year"] == int(rows[10]["rptdate"][:4]) and x["suppressed"]]
        self.assertTrue(r and r[0]["value"] is None and r[0]["suppression_reason"] == "source_week_missing")

    def test_years_before_2010_not_staged(self):
        out, _, _ = B.ui_annual(weekly(2008, 2011))
        self.assertTrue(min(r["year"] for r in out) >= 2010)


class Appr(unittest.TestCase):
    CN = {"31055": "Douglas County, Nebraska", "31109": "Lancaster County, Nebraska"}

    def rec(self, i, race, eth, fy=2020, tbl="NEW", cty="31055", st="NEW"):
        return {"apprentice_id": i, "table_name": tbl, "fiscal_year": fy, "race": race, "ethnicity": eth, "appr_county_fips": cty, "apprentice_status_code": st}

    def test_groups_do_not_overlap_or_exceed_all(self):
        rows = [self.rec(1, "Black or African American", "2 - Non-Hispanic or Latino"), self.rec(2, "White", "1 - Hispanic or Latino"),
                self.rec(3, "Black or African American", "1 - Hispanic or Latino"), self.rec(4, "Participant Did Not Identify", "9"), self.rec(5, "White", "2")]
        out, summ = B.apprenticeship_counts(rows, self.CN)
        d = {(r["geography_level"], r["geography_id"], r["race_group"]): r["value"] for r in out if r["indicator_id"] == "dol_apprentices_new"}
        self.assertEqual(d[("state", "31", "all")], 5); self.assertEqual(d[("state", "31", "black")], 1)
        self.assertEqual(d[("state", "31", "hispanic")], 2); self.assertEqual(d[("state", "31", "white")], 1)
        parts = sum(v for (lv, g, grp), v in d.items() if lv == "state" and grp != "all")
        self.assertLessEqual(parts, d[("state", "31", "all")])
        self.assertEqual(d[("county", "31055", "all")], 5)

    def test_distinct_apprentice_ids_and_completer_only_from_exiter_with_co(self):
        rows = [self.rec(1, "White", "2"), self.rec(1, "White", "2"), self.rec(2, "White", "2", tbl="EXITER", st="CO"), self.rec(3, "White", "2", tbl="EXITER", st="CA")]
        out, _ = B.apprenticeship_counts(rows, self.CN)
        d = {r["indicator_id"]: r["value"] for r in out if r["geography_level"] == "state" and r["race_group"] == "all"}
        self.assertEqual(d["dol_apprentices_new"], 1); self.assertEqual(d["dol_apprentices_completed"], 1)

    def test_unrecognized_table_and_non_nebraska_county_are_counted_not_guessed(self):
        rows = [self.rec(1, "White", "2", tbl="MYSTERY"), self.rec(2, "White", "2", cty="19153")]
        out, summ = B.apprenticeship_counts(rows, self.CN)
        self.assertEqual(summ["unrecognized_table_or_status"], 1); self.assertEqual(summ["no_valid_nebraska_county"], 1)
        self.assertFalse([r for r in out if r["geography_level"] == "county"])

    def test_live_schema_with_null_year_table_and_status_stages_nothing(self):
        """The live API serves Nebraska rows with fiscal_year, table_name and apprentice_status_code all null (checked 2026-12-24, 34,312 rows).
        Those rows must produce no counts: a record with no year or class is never placed in one, and the wage-quality *_adjust flags are not classes."""
        rows = [{"apprentice_id": i, "table_name": None, "fiscal_year": None, "apprentice_status_code": None, "new_adjust": "1.0", "active_adjust": 1,
                 "completer_adjust": "1.0", "race": "White", "ethnicity": "Non-Hispanic or Latino", "appr_state": "NE", "appr_county_fips": "31055"} for i in range(5)]
        out, summ = B.apprenticeship_counts(rows, self.CN)
        self.assertEqual(out, []); self.assertEqual(summ["staged_rows"], 0); self.assertEqual(summ["unrecognized_table_or_status"], 5)

    def test_county_fips_forms(self):
        self.assertEqual(B.county_fips("055"), "31055"); self.assertEqual(B.county_fips("31055"), "31055"); self.assertIsNone(B.county_fips("19153")); self.assertIsNone(B.county_fips(None))


class Client(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.pc = mock.patch.object(D, "CACHE", Path(self.tmp.name)); self.pc.start()
        S._SECRETS.clear(); S._LOADED = True; S._SECRETS.add(FAKE)
        self.env = mock.patch.dict(os.environ, {"DOL_API_KEY": FAKE}); self.env.start(); D._mode[0] = None

    def tearDown(self):
        self.env.stop(); self.pc.stop(); self.tmp.cleanup(); S._LOADED = False

    def test_header_auth_cache_key_free_and_no_key_on_disk(self):
        seen = {}
        class R:
            def read(s): return json.dumps({"data": [{"a": 1}], "echo": f"X-API-KEY={FAKE}"}).encode()
        def fake(req, timeout=0):
            seen["url"] = req.full_url; seen["h"] = {k.lower(): v for k, v in req.header_items()}; return R()
        with mock.patch.object(urllib.request, "urlopen", fake), mock.patch.object(D, "_throttle", lambda: None):
            d = D.get("/get/ETA/x/json", {"limit": 1})
        self.assertNotIn(FAKE, seen["url"]); self.assertEqual(seen["h"]["x-api-key"], FAKE)
        for f in Path(self.tmp.name).iterdir():
            self.assertNotIn(FAKE, f.name); self.assertNotIn(FAKE, f.read_text(encoding="utf-8"))
        self.assertNotIn(FAKE, json.dumps(d))

    def test_missing_key_stops_by_name(self):
        os.environ.pop("DOL_API_KEY", None)
        with self.assertRaises(S.MissingKey) as cm:
            D.get("/get/ETA/never_cached/json")
        self.assertIn("DOL_API_KEY", str(cm.exception))

    def test_header_rejected_falls_back_to_query_and_redacts(self):
        import urllib.error
        calls = []
        class R:
            def read(s): return b'{"data": []}'
        def fake(req, timeout=0):
            calls.append(req.full_url)
            if "X-API-KEY=" not in req.full_url:
                raise urllib.error.HTTPError(req.full_url, 401, "no", {}, None)
            return R()
        with mock.patch.object(urllib.request, "urlopen", fake), mock.patch.object(D, "_throttle", lambda: None):
            D.get("/get/ETA/y/json", {"limit": 1})
        self.assertEqual(D._mode[0], "query")
        self.assertNotIn(FAKE, (Path(D.CACHE) / "pull_log.jsonl").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
