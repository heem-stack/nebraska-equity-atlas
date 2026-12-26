"""Records, in every topic-econ-dev series definition (scripts/data-pull/manifests/econ_dev_*_indicator_metadata.json), what precision the staged rows carry and why,
so a series without a margin of error is flagged honestly instead of silently 'unknown' (reliability ask, fix-reports/reliability-exact-asks.md).

For each indicator id the script reads the staged rows (never the network) and writes:
  precision_coverage: {value_rows, with_moe, with_counts, moe_level}      value_rows = rows with a non-null value; with_counts = numerator AND denominator
  precision_basis, one of
    moe                      the source publishes a relative standard error or standard error; carried as rse_percent and a moe at the stated level
    counts                     no moe, but numerator and denominator are carried (proportions/rates computed from published counts)
    exact_count   a count or amount from administrative records or a complete census: no sampling error exists, so none is published
                                       (noise infusion or suppression, where used, is named in reliability_note)
    source_publishes_none      a rate, share, mean, model or derived estimate whose source publishes no moe and whose counts are not carried: flag
                                       'Reliability not reported'; do not infer a margin
  precision_note: one sentence stating the above for this series.
Idempotent. Run: python scripts/data-pull/econ_dev/precision_basis.py   (from scripts/data-pull/econ_dev)
"""
import collections, json, sys
import common as K

NOTE = {
    "moe": "The source publishes a relative standard error; staged as rse_percent and a 90% margin of error (1.645 x RSE x value). Rows whose cell is withheld carry none.",
    "counts": "No margin of error is published; the counts behind the rate or share (numerator and denominator) are carried so a proportion interval can be computed.",
    "exact_count": "Complete count or amount from administrative records or a full census: it has no sampling error, so the source publishes no margin of error. It is not a survey estimate.",
    "source_publishes_none": "The source publishes no margin of error, standard error or counts for this series, so its precision cannot be assessed; show 'Reliability not reported'.",
}


def basis(m, cov, key):
    unit = m.get("unit")
    if cov["with_moe"] > 0:
        return "moe"
    if cov["with_counts"] > 0 and unit in ("percent", "rate"):
        return "counts"
    if key == "bea":
        return "source_publishes_none"      # derived national-accounts estimates
    label = (m.get("label") or m.get("indicator") or "").lower()
    if any(w in label for w in ("average", "mean ", "median", " per ", "rate", "share", "percent", "ratio", "index")):
        return "source_publishes_none"      # a mean, median, rate or composite is not a count
    if unit in ("count", "usd", "dollars"):
        return "exact_count"
    return "source_publishes_none"


def run():
    out = {}
    for mf in sorted(K.MANIFESTS.glob("econ_dev_*.json")):
        if mf.name.endswith("_indicator_metadata.json"):
            continue
        key = mf.stem[len("econ_dev_"):]
        mmf = K.MANIFESTS / f"econ_dev_{key}_indicator_metadata.json"
        if not mmf.exists():
            continue
        man = json.loads(mf.read_text(encoding="utf-8"))
        meta = json.loads(mmf.read_text(encoding="utf-8"))
        agg = collections.defaultdict(lambda: {"value_rows": 0, "with_moe": 0, "with_counts": 0, "levels": set()})
        for e in man["entries"]:
            p = K.DATA / e["output_file"]
            rows = json.loads(p.read_text(encoding="utf-8-sig"))
            rows = rows if isinstance(rows, list) else rows.get("rows", [])
            for r in rows:
                if r.get("value") is None:
                    continue
                a = agg[r["indicator_id"]]
                a["value_rows"] += 1
                if r.get("moe") is not None:
                    a["with_moe"] += 1
                    if r.get("moe_level") is not None:
                        a["levels"].add(r["moe_level"])
                if r.get("numerator") is not None and r.get("denominator") is not None:
                    a["with_counts"] += 1
            del rows
        n = collections.Counter()
        for ind, m in meta.items():
            a = agg.get(ind)
            if not a:
                continue
            cov = {"value_rows": a["value_rows"], "with_moe": a["with_moe"], "with_counts": a["with_counts"], "moe_level": (sorted(a["levels"])[0] if len(a["levels"]) == 1 else (sorted(a["levels"]) or None))}
            b = basis(m, cov, key)
            m["precision_coverage"] = cov
            m["precision_basis"] = b
            m["precision_note"] = NOTE[b]
            n[b] += 1
        mmf.write_text(json.dumps(meta, indent=1), encoding="utf-8")
        out[key] = dict(n)
        print(key, dict(n), flush=True)
    return out


if __name__ == "__main__":
    run()
