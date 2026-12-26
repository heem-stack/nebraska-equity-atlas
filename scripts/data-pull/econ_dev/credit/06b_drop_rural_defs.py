"""Run after 06_build_meta.py. The six rural_usaspending_* ids are DEFINED only by the rural_sources manifest
(topic-rural-data, FY2010-FY2025). Our gapfill file carries their FY2026 rows as extra years of the same series, so we
drop the second definition from econ_dev_credit_indicator_metadata.json and from the manifest's indicator list.
Idempotent. Writes with the file's existing newline convention (CRLF on this checkout)."""
import json
from pathlib import Path
MAN = Path(__file__).resolve().parents[4] / "scripts" / "data-pull" / "manifests"
NOTE = (" The rural_usaspending_* ids in this file are extra years (FY2026 only) of the series defined by the rural_sources manifest, "
        "same id, unit, label, sign convention (net of de-obligations) and federal-fiscal-year basis; FY2026 comes from the topic-econ-dev pull of "
        "2026-12-24 and is the series' latest year. They have no definition here.")

def rw(p, fn):
    b = p.read_bytes(); crlf = b"\r\n" in b
    d = fn(json.loads(b.decode("utf-8")))
    s = json.dumps(d, indent=1, sort_keys=p.name.endswith("metadata.json"))
    if crlf: s = s.replace("\r\n", "\n").replace("\n", "\r\n")
    p.write_bytes(s.encode("utf-8"))

def md(d):
    for k in [k for k in d if k.startswith("rural_usaspending_")]: del d[k]
    return d
def mf(d):
    for e in d["entries"]:
        r = [i for i in e["indicators"] if i.startswith("rural_usaspending_")]
        if r:
            e["indicators"] = [i for i in e["indicators"] if i not in r]
            if "rural_usaspending_" not in e["note"] or "extra years" not in e["note"]:
                e["note"] += NOTE
            e["extends_series_defined_elsewhere"] = r
    return d
rw(MAN / "econ_dev_credit_indicator_metadata.json", md)
rw(MAN / "econ_dev_credit.json", mf)
