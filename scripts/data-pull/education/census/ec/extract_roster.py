"""
Extract the Nebraska DHHS Child Care Licensing Roster (open PDF, weekly snapshot) into provider-level JSON
(cache only; provider-level home addresses are NOT staged, only aggregates).
Source: https://dhhs.ne.gov/licensure/Documents/ChildCareRoster.pdf
Usage: python -I extract_roster.py <roster.pdf> <out.json>
"""
import sys, re, json, pdfplumber

LIC = re.compile(r'^[A-Z]{2,4}\d{3,6}$')
ZIP = re.compile(r'^\d{5}(\d{4})?$')
TYPES = ['Family Child Care Home I', 'Family Child Care Home II', 'Child Care Center', 'Preschool']

def lines_of(page):
    ws = page.extract_words(keep_blank_chars=False, use_text_flow=False)
    ws.sort(key=lambda w: (round(w['top']), w['x0']))
    out, cur, ctop = [], [], None
    for w in ws:
        if ctop is None or abs(w['top'] - ctop) > 2.5:
            if cur: out.append(cur)
            cur, ctop = [w], w['top']
        else:
            cur.append(w)
    if cur: out.append(cur)
    return out

def main(pdf, out):
    recs, cur, zipc, zip5, county, snap, pending_county = [], None, None, None, None, None, None
    ztotals = {}
    with pdfplumber.open(pdf) as p:
        for pi, page in enumerate(p.pages):
            if pi < 1: continue
            for ln in lines_of(page):
                txt = ' '.join(w['text'] for w in ln)
                m = re.search(r'Date of Printing:\s*(\S+)', txt)
                if m: snap = m.group(1)
                mt = re.search(r'Total Number in Zip Code:\s*(\d+)', txt)
                if mt:
                    ztotals[zipc] = int(mt.group(1))
                zw = [w for w in ln if w['x0'] < 30 and ZIP.match(w['text']) and 55 < w['top'] < 800 and not txt.startswith('ZIP')]
                if zw:
                    zipc = zw[0]['text']; ztop = zw[0]['top']; zip5 = zipc[:5]
                    county = None; cur = None
                    pending_county = ztop
                    cw = [w['text'] for w in ln if 270 <= w['x0'] < 410]
                    if cw and not any(w['text'] == 'Capacity:' for w in ln): county = ' '.join(cw)
                    # no 'continue': the first provider of a ZIP can share this line
                if (not zw) and pending_county is not None and county is None and 0 <= ln[0]['top'] - pending_county < 8 and all(w['x0'] >= 270 for w in ln):
                    county = ' '.join(w['text'] for w in ln if w['x0'] < 410); continue
                capw = [w for w in ln if w['text'].endswith('Capacity:') and w['x1'] >= 440 and w['x1'] <= 450]
                if capw:
                    lic = [w for w in ln if 140 <= w['x0'] <= 200 and LIC.match(w['text'])]
                    cur = {'zip': zip5, 'zip_header': zipc, 'county': county, 'license': lic[0]['text'] if lic else None, 'capacity': None, 'type': None,
                           'city': None, 'sutq': None, 'accredited': None, 'subsidy_current': None}
                    recs.append(cur)
                if cur is None: continue
                for i, w in enumerate(ln):
                    if w['text'].endswith('Capacity:') and 440 <= w['x1'] <= 450 and i + 1 < len(ln) and ln[i+1]['text'].isdigit() and cur['capacity'] is None:
                        cur['capacity'] = int(ln[i+1]['text'])
                    if w['text'] == 'Quality:':
                        nxt = ln[i+1]['text'] if i + 1 < len(ln) else ''
                        if nxt.isdigit(): cur['sutq'] = int(nxt)
                    if w['text'] == 'Accredited?':
                        nxt = ln[i+1]['text'] if i + 1 < len(ln) else ''
                        if nxt in ('Y', 'N'): cur['accredited'] = nxt
                left = ' '.join(w['text'] for w in ln if 140 <= w['x0'] < 270)
                for t in TYPES:
                    if left.endswith(t) and cur['type'] is None:
                        cur['type'] = t
                        if left.startswith('Provisional'): cur['provisional'] = True
                mm = re.match(r'^(.*?)\s+NE\s+(\d{5})$', ' '.join(w['text'] for w in ln if 270 <= w['x0'] < 410))
                if mm and cur['city'] is None: cur['city'] = mm.group(1).strip()
    json.dump({'snapshot_date': snap, 'zip_totals': ztotals, 'providers': recs}, open(out, 'w'))
    print('providers', len(recs), 'zips', len(ztotals), 'sum totals', sum(ztotals.values()), 'snap', snap)

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
