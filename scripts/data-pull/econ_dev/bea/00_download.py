"""BEA Regional bulk downloads (open files, no API key).

Source: https://apps.bea.gov/regional/downloadzip.htm  ->  https://apps.bea.gov/regional/zip/<TABLE>.zip
The BEA API (https://apps.bea.gov/api/) needs a UserID key that this project does not hold; we do NOT register for one.
Each zip is fetched with one GET (no crawling), >= 1.0 s apart (contract limit is 4 req/s), cached under
scripts/data-pull/.cache/econ_dev/bea/raw/<TABLE>/ (one new folder per table: downloaded files are untrusted data).
Usage: python 00_download.py [--second]   (--second writes to raw2/ for the independent re-download check)
No key is read or sent.
"""
import argparse, hashlib, json, sys, time, urllib.request, urllib.error
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
CACHE = ROOT / "scripts" / "data-pull" / ".cache" / "econ_dev" / "bea"
UA = "NebraskaEquityAtlas-research/1.0 (public-data pull; direct file links only)"
BASE = "https://apps.bea.gov/regional/zip/"

# Listed on https://apps.bea.gov/regional/downloadzip.htm (csvType 1, 2) on 2026-12-24, EXCEPT CAEMP25N, CAINC35 and CAINC45: those three are
# served from the same /regional/zip/ folder (HTTP 200, application/x-zip-compressed) but are not on the list page (found by one HEAD probe each).
LISTED = ["CAINC1", "CAINC4", "CAINC5N", "CAINC6N", "CAINC30", "CAINC91",
          "CAEMP25N", "CAINC35", "CAINC45", "CAGDP1", "CAGDP2", "CAGDP8", "CAGDP9", "CAGDP11",
          "SAINC", "SQINC", "SARPP", "MARPP", "PARPP", "SAGDP", "SQGDP", "SASUMMARY", "SAPCE"]
# Not on the list page; probed once each with HEAD (Content-Length 28185 = BEA soft-404 HTML page, not a zip). CAEMP25N is real and is downloaded above.
PROBE = ["CAEMP25S", "CAINC25N", "SAEMP25N", "MAINC1", "MAINC4", "MAGDP1", "MAGDP2", "MAGDP9", "MAEMP25N", "MAINC30"]


def get(url, dest, head=False):
    req = urllib.request.Request(url, headers={"User-Agent": UA}, method="HEAD" if head else "GET")
    last = None
    for a in range(4):
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                if head:
                    return r.status, dict(r.headers)
                body = r.read()
                dest.write_bytes(body)
                return r.status, dict(r.headers)
        except urllib.error.HTTPError as e:
            if e.code in (403, 404):
                return e.code, {}
            last = e.code
            time.sleep(2 ** a)
        except Exception as e:  # noqa
            last = str(e)[:80]
            time.sleep(2 ** a)
    raise RuntimeError(f"fetch failed {url}: {last}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--second", action="store_true")
    a = ap.parse_args()
    raw = CACHE / ("raw2" if a.second else "raw")
    log = {}
    for t in LISTED:
        d = raw / t
        d.mkdir(parents=True, exist_ok=True)
        f = d / f"{t}.zip"
        if f.exists() and f.stat().st_size > 0:
            st, h = 200, {}
        else:
            st, h = get(BASE + t + ".zip", f)
            time.sleep(1.0)
        data = f.read_bytes() if f.exists() else b""
        log[t] = {"status": st, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest() if data else None,
                  "last_modified": h.get("Last-Modified")}
        print(t, st, len(data), h.get("Last-Modified"), flush=True)
    if not a.second:
        for t in PROBE:
            st, h = get(BASE + t + ".zip", None, head=True)
            log[t] = {"status": st, "probe": "HEAD", "content_length": h.get("Content-Length"), "last_modified": h.get("Last-Modified")}
            print("probe", t, st, h.get("Content-Length"), flush=True)
            time.sleep(1.0)
    (CACHE / ("download_log2.json" if a.second else "download_log.json")).write_text(
        json.dumps({"pulled_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "base": BASE, "files": log}, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
