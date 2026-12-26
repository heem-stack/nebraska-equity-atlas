"""Minimal, dependency-free readers for downloaded (untrusted) files: .xlsx (first or named sheet) and .dbf.
Only reads cell text; never executes anything from the file. Run callers with `python -I`."""
import re, struct, zipfile
import xml.etree.ElementTree as ET

NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def _col(ref):
    s = re.match(r"([A-Z]+)", ref).group(1)
    n = 0
    for ch in s:
        n = n * 26 + (ord(ch) - 64)
    return n - 1


def xlsx_sheets(path):
    z = zipfile.ZipFile(path)
    wb = ET.fromstring(z.read("xl/workbook.xml"))
    rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
    rid = {r.get("Id"): r.get("Target") for r in rels}
    out = []
    for s in wb.find("m:sheets", NS):
        r = s.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id")
        t = rid[r]
        out.append((s.get("name"), t if t.startswith("xl/") else "xl/" + t.lstrip("/")))
    return out


def xlsx_rows(path, sheet=None, max_rows=None):
    """Yield rows (list of str|None) for the sheet (name or index; default first)."""
    z = zipfile.ZipFile(path)
    shared = []
    if "xl/sharedStrings.xml" in z.namelist():
        for ev, el in ET.iterparse(z.open("xl/sharedStrings.xml")):
            if el.tag.endswith("}si"):
                shared.append("".join(t.text or "" for t in el.iter() if t.tag.endswith("}t")))
                el.clear()
    sheets = xlsx_sheets(path)
    if sheet is None:
        target = sheets[0][1]
    elif isinstance(sheet, int):
        target = sheets[sheet][1]
    else:
        target = dict(sheets)[sheet]
    n = 0
    for ev, el in ET.iterparse(z.open(target)):
        if el.tag.endswith("}row"):
            row = []
            for c in el:
                if not c.tag.endswith("}c"):
                    continue
                idx = _col(c.get("r"))
                while len(row) <= idx:
                    row.append(None)
                t = c.get("t")
                v = c.find("m:v", NS)
                if t == "s" and v is not None:
                    row[idx] = shared[int(v.text)]
                elif t == "inlineStr":
                    row[idx] = "".join(x.text or "" for x in c.iter() if x.tag.endswith("}t"))
                elif v is not None:
                    row[idx] = v.text
            yield row
            el.clear()
            n += 1
            if max_rows and n >= max_rows:
                return


def dbf_records(path):
    f = open(path, "rb").read()
    n, hl, rl = struct.unpack("<IHH", f[4:12])
    fields, o = [], 32
    while f[o] != 0x0D:
        fields.append((f[o:o + 11].split(b"\0")[0].decode(), f[o + 16]))
        o += 32
    for i in range(n):
        r = f[hl + i * rl: hl + (i + 1) * rl]
        p, d = 1, {}
        for nm, ln in fields:
            d[nm] = r[p:p + ln].decode("latin1").strip()
            p += ln
        yield d
