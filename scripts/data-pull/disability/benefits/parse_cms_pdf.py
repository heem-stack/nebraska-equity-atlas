"""Parse the CMS 'Medicare Aged and Disabled by State and County' PDFs (as of July 1 of 2008-2012).
Source: https://www.cms.gov/research-statistics-data-and-systems/statistics-trends-and-reports/medicareenrpts/downloads/county<year>.pdf
Columns (header text on the last page): three blocks of TOTAL / AGED / DISABLED for (1) HOSPITAL AND/OR SUPPLEMENTAL MEDICAL, (2) HOSPITAL INSURANCE,
(3) SUPPLEMENTAL MEDICAL INSURANCE. Only block 1 (all Medicare enrollees, aged, disabled) is used. '*' = 10 or fewer (privacy)."""
import io, os, re, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import shared_cache as sc  # noqa: E402
import bcommon as b  # noqa: E402

URLS = {
    2008: 'https://www.cms.gov/research-statistics-data-and-systems/statistics-trends-and-reports/medicareenrpts/downloads/county2008.pdf',
    2009: 'https://www.cms.gov/research-statistics-data-and-systems/statistics-trends-and-reports/medicareenrpts/downloads/county2009.pdf',
    2010: 'https://www.cms.gov/research-statistics-data-and-systems/statistics-trends-and-reports/medicareenrpts/downloads/county2010.pdf',
    2011: 'https://cms.gov/Research-Statistics-Data-and-Systems/Statistics-Trends-and-Reports/MedicareEnrpts/Downloads/County2011.pdf',
    2012: 'https://www.cms.gov/research-statistics-data-and-systems/statistics-trends-and-reports/medicareenrpts/downloads/county2012.pdf',
}
NUM = r'(\*|[\d,]+)'
ROW = re.compile(r'^Nebraska\s+(.+?)\s+' + r'\s+'.join([NUM] * 9) + r'\s*$', re.I)


def pdf_bytes(year):
    return sc.shared_get('cms-medicare-enrollment-county', year, f'county{year}.pdf', URLS[year])


def tok(v):
    return None if v == '*' else int(v.replace(',', ''))


def parse_pypdf(year):
    import pypdf
    r = pypdf.PdfReader(io.BytesIO(pdf_bytes(year)))
    out = {}
    for p in r.pages:
        for line in p.extract_text().split('\n'):
            m = ROW.match(line.strip())
            if m:
                g = m.groups()
                out[g[0].strip()] = {'total': tok(g[1]), 'aged': tok(g[2]), 'disabled': tok(g[3]), 'raw': g[1:4]}
    return out


def parse_plumber(year):
    """Second extraction path (pdfplumber words grouped into lines by position) used by verify_benefits.py."""
    import pdfplumber
    out = {}
    with pdfplumber.open(io.BytesIO(pdf_bytes(year))) as pdf:
        for page in pdf.pages:
            rows = {}
            for w in page.extract_words(keep_blank_chars=False, use_text_flow=False):
                rows.setdefault(round(w['top']), []).append(w)
            for _, ws in sorted(rows.items()):
                line = ' '.join(x['text'] for x in sorted(ws, key=lambda x: x['x0']))
                m = ROW.match(line.strip())
                if m:
                    g = m.groups()
                    out[g[0].strip()] = {'total': tok(g[1]), 'aged': tok(g[2]), 'disabled': tok(g[3]), 'raw': g[1:4]}
    return out


def parse_fitz(year):
    """Third extraction path (PyMuPDF text lines) used by verify_benefits.py."""
    import fitz
    out = {}
    doc = fitz.open(stream=pdf_bytes(year), filetype='pdf')
    for page in doc:
        buf = page.get_text('text').split('\n')
        # PyMuPDF emits one token per line for table cells: re-join the tokens of a row (state, county words..., 9 numbers)
        i = 0
        toks = [t.strip() for t in buf if t.strip()]
        while i < len(toks):
            if toks[i].lower() == 'nebraska':
                j = i + 1
                name = []
                while j < len(toks) and not re.fullmatch(NUM, toks[j]):
                    name.append(toks[j]); j += 1
                nums = toks[j:j + 9]
                if name and len(nums) == 9 and all(re.fullmatch(NUM, n) for n in nums):
                    out[' '.join(name)] = {'total': tok(nums[0]), 'aged': tok(nums[1]), 'disabled': tok(nums[2]), 'raw': tuple(nums[:3])}
                    i = j + 9
                    continue
            i += 1
    return out


def parse_main(year):
    try:
        return parse_pypdf(year)
    except Exception:
        return parse_plumber(year)
