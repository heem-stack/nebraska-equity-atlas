"""Shared constants/parsers for the IDEA Section 618 Nebraska staging (build_idea.py).

The verifier (verify_idea.py) deliberately does NOT import this module: it re-derives cells with its own code.
"""
import csv, io, os, re, sys, functools

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..'))
import dd_common as dd  # noqa: E402

RAW = os.path.join(dd.CACHE, 'raw')
RAW_PREFIX = 'idea_'          # cache name prefix used by fetch_idea.py

RACES = ['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial']
RACE_LABEL = {'all': 'All', 'white': 'White', 'black': 'Black', 'hispanic': 'Hispanic/Latino', 'asian': 'Asian',
              'aian': 'AIAN', 'nhpi': 'NHPI', 'multiracial': 'Multiracial'}   # standard.mjs RACE_LABELS

# canonical disability categories (id slug, reader label fragment)
CATS = [
    ('all_disabilities', 'all disabilities'), ('autism', 'autism'), ('deaf_blindness', 'deaf-blindness'),
    ('developmental_delay', 'developmental delay'), ('emotional_disturbance', 'emotional disturbance'),
    ('hearing_impairment', 'hearing impairment'), ('intellectual_disability', 'intellectual disability'),
    ('multiple_disabilities', 'multiple disabilities'), ('orthopedic_impairment', 'orthopedic impairment'),
    ('other_health_impairment', 'other health impairment'), ('specific_learning_disability', 'specific learning disability'),
    ('speech_language_impairment', 'speech or language impairment'), ('traumatic_brain_injury', 'traumatic brain injury'),
    ('visual_impairment', 'visual impairment'),
]
CAT_LABEL = dict(CATS)


def cat_slug(name):
    """Map every spelling used 2005-2025 (e.g. 'Mental retardation', 'Hearing impairments') to a canonical slug."""
    n = re.sub(r'\s+', ' ', name.strip().lower())
    if n in ('all disabilities', 'total'):
        return 'all_disabilities'
    for key, slug in (('autism', 'autism'), ('deaf', 'deaf_blindness'), ('developmental', 'developmental_delay'),
                      ('emotional', 'emotional_disturbance'), ('hearing', 'hearing_impairment'),
                      ('mental retardation', 'intellectual_disability'), ('intellectual', 'intellectual_disability'),
                      ('multiple', 'multiple_disabilities'), ('orthopedic', 'orthopedic_impairment'),
                      ('other health', 'other_health_impairment'), ('learning', 'specific_learning_disability'),
                      ('speech', 'speech_language_impairment'), ('traumatic', 'traumatic_brain_injury'),
                      ('visual', 'visual_impairment')):
        if key in n:
            return slug
    return None


def race_of(h):
    """Race slug for a column header (any year), 'asianpi' for the pre-2008 combined Asian/Pacific Islander group,
    or None when the header is not a race column."""
    n = re.sub(r'\s+', ' ', h.lower())
    if re.search(r'\btwo or more|\bmultiple races|\bmu\b|multiracial', n):
        return 'multiracial'
    if re.search(r'asian( or |/ ?| / )(other )?pacific', n):
        return 'asianpi'
    if re.search(r'native hawaiian|pacific islander|\bpi\b', n):
        return 'nhpi'
    if re.search(r'american indian|alaska native|\bam\b', n):
        return 'aian'
    if re.search(r'\basian\b|\bas\b$|- as\b', n):
        return 'asian'
    if re.search(r'black|\bbl\b', n):
        return 'black'
    if re.search(r'white|\bwh\b', n):
        return 'white'
    if re.search(r'hispanic|latino|lalino|\bhi\b', n):
        return 'hispanic'
    return None


def pv(s):
    """Parse one source cell. Returns (int|None, flag). flag: None (numeric), '-', 'x', '*', 'blank', 'neg8' ..."""
    s = (s or '').strip().replace(',', '')
    if s == '':
        return None, 'blank'
    if s in ('-', '\u2013', '--'):
        return None, '-'
    if s.lower() == 'x':
        return None, 'x'
    if s == '*':
        return None, '*'
    if re.fullmatch(r'-\d', s):
        return None, 'neg' + s[1:]
    try:
        f = float(s)
    except ValueError:
        return None, 'bad:' + s
    return (int(f) if f == int(f) else f), None


@functools.lru_cache(maxsize=None)
def read_table(fn):
    """(header_clean, rows) for a cached 618 CSV. Header row = first row whose first cell is Year / School Year."""
    path = os.path.join(RAW, RAW_PREFIX + fn)
    text = open(path, 'rb').read().decode('utf-8-sig', errors='replace')
    rows = list(csv.reader(io.StringIO(text)))
    for i, r in enumerate(rows[:15]):
        if r and len(r) > 3 and r[0].strip().lower() in ('year', 'school year'):
            h = [re.sub(r'\s+', ' ', c.strip()) for c in r]
            while h and h[-1] == '':
                h.pop()
            return h, rows[i + 1:]
    raise ValueError('no header row in ' + fn)


def nebraska(rows):
    return [r for r in rows if len(r) > 2 and re.sub(r'[^a-z]', '', r[1].lower()) == 'nebraska']


def sy_text(start):
    return f'{start}-{str(start + 1)[-2:]}'
