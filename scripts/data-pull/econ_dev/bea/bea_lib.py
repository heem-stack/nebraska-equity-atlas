"""BEA Regional bulk-file parsing helpers (topic-econ-dev-bea). No network, no keys.

All input comes from the zip files fetched by 00_download.py (untrusted data: read with `python -I`, decoded as latin-1,
parsed with the csv module; nothing from the files is ever executed or used as a path).
"""
import csv, io, re, zipfile
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
CACHE = ROOT / "scripts" / "data-pull" / ".cache" / "econ_dev" / "bea"
RAW = CACHE / "raw"
RAW2 = CACHE / "raw2"
YEAR_MIN = 2010

SRC_NAME = "U.S. Bureau of Economic Analysis (BEA), Regional Economic Accounts"

# BEA unit text -> (site unit, multiplier to site unit, dollars basis, plain-English conversion note)
UNIT_MAP = {
    "Thousands of dollars": ("usd", 1000, "nominal", "published in thousands of current dollars; multiplied by 1,000 to dollars (not adjusted for inflation)"),
    "Millions of dollars": ("usd", 1000000, "nominal", "published in millions of current dollars; multiplied by 1,000,000 to dollars (not adjusted for inflation)"),
    "Millions of current dollars": ("usd", 1000000, "nominal", "published in millions of current dollars; multiplied by 1,000,000 to dollars (not adjusted for inflation)"),
    "Dollars": ("usd", 1, "nominal", "published in current dollars (not adjusted for inflation)"),
    "Thousands of chained 2017 dollars": ("usd", 1000, "real", "published in thousands of chained 2017 dollars; multiplied by 1,000 to chained 2017 dollars (BEA's inflation-adjusted measure; not additive across industries)"),
    "Millions of chained 2017 dollars": ("usd", 1000000, "real", "published in millions of chained 2017 dollars; multiplied by 1,000,000 (inflation-adjusted; not additive)"),
    "Millions of constant 2017 dollars": ("usd", 1000000, "real", "published in millions of constant 2017 dollars (deflated by the regional price deflator); multiplied by 1,000,000"),
    "Constant 2017 dollars": ("usd", 1, "real", "published in constant 2017 dollars (deflated by the regional price deflator)"),
    "Number of persons": ("count", 1, "n/a", "persons, as published"),
    "Number of jobs": ("count", 1, "n/a", "jobs (full-time plus part-time), as published"),
    "Quantity index": ("index", 1, "n/a", "chain-type quantity index, 2017 = 100.0, as published"),
    "Index": ("index", 1, "n/a", "index (U.S. = 100), as published"),
    "Percent change": ("percent_change", 1, "n/a", "percent, as published"),
    "Percentage points": ("percent_change", 1, "n/a", "percentage points, as published"),
    "Ratio": ("ratio", 1, "n/a", "ratio, as published"),
}

FLAG_REASON = {
    "(D)": "withheld_disclosure",       # Not shown to avoid disclosure of confidential information; estimates are included in higher-level totals
    "(NA)": "not_available",            # Not available (early years / not yet published)
    "(NM)": "not_meaningful",           # Not meaningful
    "(L)": "less_than_threshold",       # Less than $50,000 (or fewer than 10 jobs); included in totals
    "(T)": "less_than_threshold",       # SAINC/SAGDP legend: "Less than 10 million dollars, but the estimates for this item are included in the total."
    "(S)": "withheld_other",
}


def zip_path(table, root=RAW):
    return Path(root) / table / f"{table}.zip"


def open_zip(table, root=RAW):
    return zipfile.ZipFile(zip_path(table, root))


def find_member(z, stem, pattern=None):
    """Nebraska file `<stem>_NE_<y0>_<y1>.csv`; falls back to None when the zip only has the ALL_AREAS file."""
    rx = re.compile(rf"^{re.escape(stem)}_NE_\d{{4}}_\d{{4}}\.csv$")
    hits = [n for n in z.namelist() if rx.match(n)]
    return hits[0] if hits else None


def find_all_areas(z, stem):
    rx = re.compile(rf"^{re.escape(stem)}__ALL_AREAS_\d{{4}}_\d{{4}}\.csv$")
    hits = [n for n in z.namelist() if rx.match(n)]
    return hits[0] if hits else None


_FOOT = re.compile(r"\s+\d+/(\s*\d+/)*\s*$")
_ASTER = re.compile(r"\s*\*+\s*$")


def clean_desc(d):
    d = d.strip()
    d = _ASTER.sub("", d)
    d = _FOOT.sub("", d).strip()
    return d


def parse_cell(s):
    """-> (Decimal | None, flag | None). Anything that is not a plain number is a BEA footnote code, kept verbatim."""
    s = (s or "").strip()
    if s == "":
        return None, ""
    if re.fullmatch(r"-?\d+(\.\d+)?", s):
        return Decimal(s), None
    return None, s


def read_csv_text(text):
    """-> (header, year_labels, records, footer_lines). A record: dict(geo, name, region, table, line, naics, desc, desc_raw, unit, cells{label: raw})."""
    rd = csv.reader(io.StringIO(text))
    hdr = next(rd)
    labels = hdr[8:]
    recs, foot = [], []
    for r in rd:
        if len(r) != len(hdr):
            foot.append(",".join(r))
            continue
        recs.append({"geo": r[0].strip().strip('"').strip(), "name": r[1].strip(), "region": r[2].strip(), "table": r[3].strip(),
                     "line": int(r[4]), "naics": r[5].strip(), "desc": clean_desc(r[6]), "desc_raw": r[6].strip(),
                     "unit": r[7].strip(), "cells": dict(zip(labels, [c.strip() for c in r[8:]]))})
    return hdr, labels, recs, foot


def load_table(table, stem=None, root=RAW, member=None, geo_filter=None):
    """Nebraska rows of one BEA csv. Uses the *_NE_* member when present, else the ALL_AREAS member filtered to GeoFIPS 31*."""
    z = open_zip(table, root)
    stem = stem or table
    m = member or find_member(z, stem) or find_all_areas(z, stem)
    if m is None:
        raise FileNotFoundError(f"{table}: no member for {stem}")
    text = z.read(m).decode("latin-1")
    hdr, labels, recs, foot = read_csv_text(text)
    recs = [r for r in recs if (geo_filter(r) if geo_filter else r["geo"].startswith("31"))]
    info = {"member": m, "labels": labels, "footer": foot, "release": release_note(foot)}
    return recs, info


def release_note(foot):
    for l in foot:
        m = re.search(r"Last updated:\s*([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})(.*)", l)
        if m:
            return {"last_updated": f"{m.group(1)} {m.group(2)}, {m.group(3)}", "note": m.group(4).strip(' "-')}
    return {"last_updated": None, "note": ""}


def legend(table, root=RAW):
    """Footnote-code legend text from the table's __Footnotes.html files: {'(D)': 'Not shown ...'}."""
    z = open_zip(table, root)
    out = {}
    for n in z.namelist():
        if n.endswith("__Footnotes.html"):
            t = z.read(n).decode("latin-1")
            for m in re.finditer(r"\((D|NA|NM|L|T|S)\)(?:&nbsp;|\s)+([^<]{3,260})", t):
                out.setdefault("(" + m.group(1) + ")", re.sub(r"\s+", " ", m.group(2)).strip())
    return out


def to_site_value(dec, unit_text):
    site_unit, mult, dollars, note = UNIT_MAP[unit_text]
    return float(dec * Decimal(mult)), site_unit, dollars, note


def year_of(label):
    """'2010' -> (2010, None); '2010:Q1' -> (2010, 'Q1')."""
    m = re.fullmatch(r"(\d{4})(?::?Q([1-4]))?", label)
    if not m:
        return None, None
    return int(m.group(1)), ("Q" + m.group(2)) if m.group(2) else None


def slug(s, maxlen=64):
    s = s.lower().replace("&", " and ")
    s = re.sub(r"[^a-z0-9]+", "_", s).strip("_")
    return s[:maxlen].rstrip("_")
