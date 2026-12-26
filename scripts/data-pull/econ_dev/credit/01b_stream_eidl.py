"""Stream the SBA COVID-19 EIDL loan file (data.sba.gov dataset covid-19-eidl: DATA Act loan actions approved 2020-04-02 to 2020-11-14, delivered April 2021)
and keep ONLY Nebraska rows (recipient state NE or primary place of performance NE). The 231 MB ZIP is never stored: each member is range-requested, inflated
on the fly (zlib) and filtered; recipient name and street address are dropped at read time. No key, no agreement (U.S. Government Works).
Run:  python -I scripts/data-pull/econ_dev/credit/01b_stream_eidl.py
"""
import csv, json, struct, sys, time, urllib.request, zlib, datetime
from pathlib import Path
ROOT = Path(__file__).resolve().parents[4]
OUT = ROOT / "scripts" / "data-pull" / ".cache" / "econ_dev" / "credit" / "sba_ne" / "eidl_covid_ne.json"
URL = "https://data.sba.gov/sites/default/files/distribution/SBA-ODA-2022-08-002/april-2021-delivery-of-eidl-data-through-november-2020.zip"
UA = "NebraskaEquityAtlas-research (public open-data pull)"
KEEP = ["ACTIONTYPE", "ACTIONDATE", "ASSISTANCETYPE", "RECORDTYPE", "FAIN", "AWARDMODIFICATIONAMENDMENTNUM", "CORRECTIONLATEDELETEIND", "LEGALENTITYCITYNAME", "LEGALENTITYSTATECD",
        "LEGALENTITYZIP5", "BUSINESSTYPES", "CFDA_NUM", "PRIMPLACEOFPERFORMANCECD", "FEDERALACTIONOBLIGATION", "FACEVALUEOFDIRECTLOANORLOANGUARANTEE", "ORIGINALLOANSUBSIDYCOST"]

def rng(a, b=None):
    h = {"User-Agent": UA, "Accept-Encoding": "identity", "Range": f"bytes={a}-" + ("" if b is None else str(b))}
    return urllib.request.urlopen(urllib.request.Request(URL, headers=h), timeout=180)

def members():
    size = int(urllib.request.urlopen(urllib.request.Request(URL, method="HEAD", headers={"User-Agent": UA})).headers["Content-Length"])
    tail = rng(size - 70000, size - 1).read()
    i = tail.rfind(b"PK\x05\x06"); _, _, _, n, _, csz, coff, _ = struct.unpack("<IHHHHIIH", tail[i:i + 22])
    cd = rng(coff, coff + csz - 1).read(); p = 0; ents = []
    for _ in range(n):
        sig, vm, vn, fl, meth, t, d, crc, cs, us, nl, el, cl, ds, ia, ea, off = struct.unpack("<IHHHHHHIIIHHHHHII", cd[p:p + 46])
        ents.append((cd[p + 46:p + 46 + nl].decode(), meth, cs, us, off)); p += 46 + nl + el + cl
    return ents

def lines(resp, nl_el, comp_size):
    resp.read(nl_el)                       # skip local file name + extra (after the 30-byte header already consumed)
    d = zlib.decompressobj(-15); buf = ""; remaining = comp_size
    while remaining > 0:
        chunk = resp.read(min(1 << 20, remaining))
        if not chunk: break
        remaining -= len(chunk)
        buf += d.decompress(chunk).decode("utf-8", "replace")
        parts = buf.split("\n"); buf = parts.pop()
        for ln in parts: yield ln + "\n"
    if buf: yield buf

def main():
    ne, stats = [], []
    for name, meth, cs, us, off in members():
        assert meth == 8
        t0 = time.time(); n = bad = 0; per_state = {}
        resp = rng(off)
        h = resp.read(30); sig, vn, fl, m2, t, d, crc, c2, u2, nl, el = struct.unpack("<IHHHHHIIIHH", h)
        rd = csv.reader(lines(resp, nl + el, cs)); hdr = next(rd)
        ix = {c: i for i, c in enumerate(hdr)}
        for c in KEEP:
            if c not in ix: raise SystemExit(f"header changed: {c} missing in {name}")
        for row in rd:
            if len(row) != len(hdr): bad += 1; continue
            n += 1
            st = row[ix["LEGALENTITYSTATECD"]].strip().upper(); pop = row[ix["PRIMPLACEOFPERFORMANCECD"]].strip().upper()
            per_state[st] = per_state.get(st, 0) + 1
            if st == "NE" or pop.startswith("NE"):
                ne.append({c: row[ix[c]] for c in KEEP})
        stats.append({"member": name, "rows": n, "malformed_skipped": bad, "seconds": round(time.time() - t0), "ne_rows_so_far": len(ne)})
        print(stats[-1], flush=True)
    OUT.write_text(json.dumps({"url": URL, "pulled_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "stats": stats, "ne": ne}), encoding="utf-8")
    print("wrote", OUT, len(ne))

if __name__ == "__main__":
    main()
