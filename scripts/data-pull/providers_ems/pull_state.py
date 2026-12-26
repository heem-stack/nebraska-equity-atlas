"""Nebraska DHHS published items (public web pages and PDFs, robots.txt allows /OEHS Program Documents and /Pages):
 - Trauma Designated Hospitals list (PDF 'Trauma Designated Hospitals.pdf', last updated 1/10/2025) parsed with PyMuPDF word coordinates;
 - EMS licensure totals from the 'Emergency Medical Services Licensing' page (updated 8/14/2026): licensed providers by level and EMS services.
The DHHS licence look-up and 'Licence search, lists, labels' pages are NOT scraped (lists are sold; look-up terms not reviewed).
Writes SCRATCH/stage/state_ne.json."""
import json, os, re, sys, html, urllib.request
sys.path.insert(0, os.path.dirname(__file__))
import common as c
try:
    import pymupdf as fitz
except ImportError:
    import fitz

BASE = 'https://dhhs.ne.gov/'
RAW = os.path.join(c.SCRATCH, 'raw', 'state')


def fetch(rel, name):
    os.makedirs(RAW, exist_ok=True)
    p = os.path.join(RAW, name)
    if not os.path.exists(p):
        req = urllib.request.Request(BASE + rel, headers={'User-Agent': c.UA})
        open(p, 'wb').write(urllib.request.urlopen(req, timeout=120).read())
    return p


def trauma():
    d = fitz.open(fetch('OEHS%20Program%20Documents/Trauma%20Designated%20Hospitals.pdf', 'trauma.pdf'))
    out = []
    started = False
    for pg in d:
        rows = {}
        for x0, y0, x1, y1, t, *_ in pg.get_text('words'):
            rows.setdefault(round((y0 + y1) / 2 / 2.5), []).append((x0, t.replace('\u200b', '')))
        for k in sorted(rows):
            r = sorted(rows[k])
            lvl = ' '.join(t for x, t in r if x < 110)
            name = ' '.join(t for x, t in r if 110 <= x < 330)
            city = ' '.join(t for x, t in r if 330 <= x < 440)
            if name == 'Facility Name':
                started = True
                continue
            if not started or name in ('', 'This list') or name.startswith('NEBRASKA'):
                continue
            if lvl == 'Level I' and not city:
                pass
            out.append({'level': lvl, 'name': name, 'city': city})
    # two-line level of Nebraska Medicine ('Level I' above, 'Pediatric Level II' below the name row)
    fix_city = {'Bergan Omaha': 'Omaha', 'Nebraska': 'Nebraska City', 'Broken': 'Broken Bow', 'Central': 'Central City', 'Pawnee': 'Pawnee City'}
    fac = []
    for o in out:
        if not o['city']:
            continue
        if o['name'] == 'CHI Health Creighton University Medical Center':
            o['name'] = 'CHI Health Creighton University Medical Center Bergan'
        o['city'] = fix_city.get(o['city'], o['city'])
        if o['name'] == 'Nebraska Medicine':
            o['level'] = 'Level I and Pediatric Level II'
        fac.append(o)
    ltxt = html.unescape(re.sub(r'<[^>]+>', ' ', open(fetch('Pages/EHS-Statewide-Trauma-System-of-Care.aspx', 'trauma_page.html'), encoding='utf-8', errors='replace').read()))
    return fac


def ems_totals():
    t = open(fetch('Pages/EHS-EMS-Licensing.aspx', 'ems_licensing.html'), encoding='utf-8', errors='replace').read()
    t = re.sub(r'<script.*?</script>|<style.*?</style>', '', t, flags=re.S)
    t = html.unescape(re.sub(r'<[^>]+>', ' ', t)).replace('\u200b', '')
    t = re.sub(r'\s+', ' ', t)
    i = t.index('Licensure Level Number of Licensed Providers')
    seg = t[i:i + 700]
    m = re.search(r'Updated (\d+/\d+/\d+)', seg)
    vals = {}
    for lab, key in [('Emergency Medical Responder', 'emr'), ('Emergency Medical Technician', 'emt'), ('Advanced EMT', 'aemt'), ('Paramedic', 'paramedic'),
                     ('Total EMS Providers', 'total_providers'), ('Critical Care Paramedic', 'critical_care_paramedic'), ('Community Care Provider', 'community_care'),
                     ('Total Specialty EMS Providers', 'total_specialty'), ('Basic Emergency Medical Service', 'services_basic'),
                     ('Advanced Emergency Medical Service', 'services_advanced'), ('Total EMS Services', 'total_services'), ('EMS Training Agency (Total)', 'training_agencies'),
                     ('Emergency Medical Service Instructors (Total)', 'instructors')]:
        mm = re.search(re.escape(lab) + r' ([\d,]+)', seg)
        vals[key] = int(mm.group(1).replace(',', '')) if mm else None
    return {'updated': m.group(1) if m else None, 'values': vals}


def main():
    fac = trauma()
    em = ems_totals()
    print(len(fac), em)
    c.dump_json(os.path.join(c.STAGE, 'state_ne.json'), {'pulled_at': c.pulled_at(), 'trauma_list_updated': '2025-01-10', 'trauma': fac, 'ems': em})


if __name__ == '__main__':
    main()
