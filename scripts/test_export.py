import json, os, sys

def test_canonical_extended_schema():
    path = "public/data/canonical_extended.json"
    assert os.path.exists(path), f"Missing {path}"
    rows = json.loads(open(path).read())
    assert len(rows) > 0, "Empty file"
    row = rows[0]
    for f in ("indicator_id", "domain", "geography_id", "race_group", "value", "year"):
        assert f in row, f"Missing field: {f}"

if __name__ == "__main__":
    test_canonical_extended_schema()
    print("PASS")
