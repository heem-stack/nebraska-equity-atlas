"""CMS-372 annual report summaries (1915(c) waiver participants and expenditures), CMS PDFs on medicaid.gov, covering FY2010-FY2019.
Finds the Nebraska rows of every state table (word positions via PyMuPDF) -> WORK/cms372_pages.json; build_stage picks the staged tables by page/title."""
import json, os, sys, warnings
warnings.filterwarnings('ignore')
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import common as C, shared_cache as S
import fitz
PDFS = [('2010', 'cms372_cms-372-report.pdf'), ('2011', 'cms372_cms-372-report-2011.pdf'), ('2012', 'cms372_cms-372-report-2012.pdf'), ('2013', 'cms372_cms-372-report-2013.pdf'),
        ('2014', 'cms372_cms-372-report-2014.pdf'), ('2015', 'cms372_cms-372-report-2015.pdf'), ('2017', 'cms372_cms-372-report-2015-2017.pdf'), ('2019', 'cms372_cms-372-report-2018-2019.pdf')]


def page_lines(pg):
    d = {}
    for x0, y0, x1, y1, w, *_ in pg.get_text('words'):
        d.setdefault(round(y0 / 2.5), []).append((x0, w))
    return [' '.join(w for _, w in sorted(d[k])) for k in sorted(d)]


out = {}
for yr, name in PDFS:
    doc = fitz.open(S.path('www_medicaid_gov', yr, name))
    recs = []
    for i, pg in enumerate(doc):
        L = page_lines(pg)
        ne = [l for l in L if l.startswith('Nebraska')]
        if ne:
            recs.append({'page': i + 1, 'head': L[:6], 'ne': ne})
    out[name] = {'pages': len(doc), 'recs': recs}
    print(name, len(doc), len(recs), flush=True)
json.dump(out, open(os.path.join(C.WORK, 'cms372_pages.json'), 'w', encoding='utf-8'))
