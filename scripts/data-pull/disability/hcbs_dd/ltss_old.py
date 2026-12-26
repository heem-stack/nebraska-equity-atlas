"""Pre-2019 CMS/Truven-Mathematica 'Medicaid Expenditures for Long-Term Services and Supports (LTSS)' reports (CMS-64 based; FY2010-FY2020 coverage).
Finds, per PDF page, the Nebraska row of the state tables (word positions via PyMuPDF so columns stay aligned) -> WORK/ltss_old_pages.json.
    python ltss_old.py            # builds the JSON (all pages of the 7 PDFs; about 1-2 min)
Values staged by build_stage.py are keyed from this output AND eye-verified against rendered pages (see ne_values.LTSS_OLD)."""
import json, os, re, sys, warnings
warnings.filterwarnings('ignore')
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import common as C
import shared_cache as S
import fitz

PDFS = [('2020', 'ltss_ltssexpenditures2020.pdf'), ('2019', 'ltss_ltssexpenditures2019.pdf'), ('2018', 'ltss_ltssexpenditures-2017-2018.pdf'),
        ('2016', 'ltss_ltssexpenditures2016.pdf'), ('2015', 'ltss_ltssexpendituresffy2015final.pdf'), ('2014', 'ltss_ltss-expenditures-2014.pdf'),
        ('2013', 'ltss_ltss-expenditures-fy2013.pdf')]


def page_lines(pg):
    d = {}
    for x0, y0, x1, y1, w, *_ in pg.get_text('words'):
        d.setdefault(round(y0 / 2.5), []).append((x0, w))
    return [' '.join(w for _, w in sorted(d[k])) for k in sorted(d)]


def main():
    out = {}
    for yr, name in PDFS:
        doc = fitz.open(S.path('www_medicaid_gov', yr, name))
        recs = []
        for i, pg in enumerate(doc):
            L = page_lines(pg)
            ne = [l for l in L if l.startswith('Nebraska')]
            if not ne:
                continue
            title = ' '.join(L[:4])[:220]
            recs.append({'page': i + 1, 'head': L[:7], 'ne': ne})
        out[name] = recs
        print(name, len(doc), 'pages;', len(recs), 'pages with Nebraska', flush=True)
    json.dump(out, open(os.path.join(C.WORK, 'ltss_old_pages.json'), 'w', encoding='utf-8'))


if __name__ == '__main__':
    main()
