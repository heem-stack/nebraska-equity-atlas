"""Tests for the keyed BLS v2 client and the secret handling (mocked network, throwaway cache). Run: python -m unittest test_v2 -v
No real key is used: a made-up value is injected into the process environment for the test only."""
import json, os, tempfile, unittest, urllib.request
from pathlib import Path
from unittest import mock
import common as C, secure as S, series_plan_v2 as P

FAKE = "TESTKEY-0123456789abcdef"


class Resp:
    def __init__(self, obj): self._b = json.dumps(obj).encode()
    def read(self): return self._b


def ok_payload(series, extra_msg=None):
    return {"status": "REQUEST_SUCCEEDED", "responseTime": 10, "message": extra_msg or [],
            "Results": {"series": [{"seriesID": s, "data": [{"year": "2010", "period": "M01", "periodName": "January", "value": "5.1", "footnotes": [{}]}]} for s in series]}}


class T(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.p_cache = mock.patch.object(C, "CACHE", Path(self.tmp.name))
        self.p_cache.start()
        S._SECRETS.clear(); S._LOADED = True
        self.env = mock.patch.dict(os.environ, {"BLS_API_KEY": FAKE}); self.env.start(); S._SECRETS.add(FAKE)

    def tearDown(self):
        self.env.stop(); self.p_cache.stop(); self.tmp.cleanup(); S._LOADED = False

    def test_key_only_in_post_body_never_in_url_cache_log_or_filename(self):
        seen = {}
        def fake_open(req, timeout=0):
            seen["url"] = req.full_url; seen["body"] = json.loads(req.data)
            # a hostile server echoing the key in a message must still not reach disk
            return Resp(ok_payload(["LAUCN31001000000003"], [f"echo registrationkey={FAKE}"]))
        with mock.patch.object(urllib.request, "urlopen", fake_open), mock.patch.object(C, "throttle", lambda *a, **k: None):
            d = C.post_v2(["LAUCN31001000000003"], 2010, 2026)
        self.assertNotIn(FAKE, seen["url"]); self.assertEqual(seen["body"]["registrationkey"], FAKE); self.assertTrue(seen["body"]["annualaverage"])
        for f in Path(self.tmp.name).iterdir():
            self.assertNotIn(FAKE, f.name); self.assertNotIn(FAKE, f.read_text(encoding="utf-8"))
        self.assertNotIn(FAKE, json.dumps(d))

    def test_cached_query_makes_no_request_and_needs_no_key(self):
        with mock.patch.object(urllib.request, "urlopen", lambda *a, **k: Resp(ok_payload(["S1"]))), mock.patch.object(C, "throttle", lambda *a, **k: None):
            C.post_v2(["S1"], 2010, 2026)
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("BLS_API_KEY", None)
            with mock.patch.object(urllib.request, "urlopen", side_effect=AssertionError("network used")):
                self.assertEqual(C.post_v2(["S1"], 2010, 2026)["status"], "REQUEST_SUCCEEDED")

    def test_missing_key_stops_by_name_only(self):
        os.environ.pop("BLS_API_KEY", None)
        with self.assertRaises(S.MissingKey) as cm:
            C.post_v2(["S2"], 2010, 2026)
        self.assertIn("BLS_API_KEY", str(cm.exception))

    def test_v2_limits_enforced(self):
        with self.assertRaises(ValueError): C.post_v2([f"S{i}" for i in range(51)], 2010, 2026)
        with self.assertRaises(ValueError): C.post_v2(["S"], 2000, 2026)

    def test_threshold_message_raises_quota_and_is_redacted(self):
        bad = {"status": "REQUEST_NOT_PROCESSED", "message": [f"daily threshold reached for key {FAKE}; registrationkey={FAKE}"], "Results": {}}
        with mock.patch.object(urllib.request, "urlopen", lambda *a, **k: Resp(bad)), mock.patch.object(C, "throttle", lambda *a, **k: None):
            with self.assertRaises(C.QuotaExhausted) as cm:
                C.post_v2(["S3"], 2010, 2026)
        self.assertNotIn(FAKE, str(cm.exception))
        self.assertFalse(list(Path(self.tmp.name).glob("v2_*.json")))      # failed responses are not cached

    def test_redact_strips_key_params_and_values(self):
        s = f"https://x/y?a=1&registrationkey={FAKE}&X-API-KEY=abcdefghij&z=2 {FAKE}"
        out = S.redact(s)
        self.assertNotIn(FAKE, out); self.assertNotIn("abcdefghij", out); self.assertIn("a=1", out)

    def test_plan_fits_v2_limits_and_covers_county_measures(self):
        plan = P.plan()
        self.assertTrue(plan and all(len(s) <= C.V2_MAX_SERIES and y1 - y0 + 1 <= C.V2_MAX_YEARS for _, s, y0, y1 in plan))
        ids = {x for _, s, _, _ in plan for x in s}
        for m in ("003", "004", "005", "006"):
            self.assertIn(f"LAUCN31001{'0' * 7}{m}", ids)
        self.assertEqual(len(plan[0][1]), 50)


if __name__ == "__main__":
    unittest.main()
