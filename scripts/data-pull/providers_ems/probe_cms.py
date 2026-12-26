import sys, json
sys.path.insert(0, '.')
from common import *
cat = http_json('https://data.cms.gov/data-api/v1/dataset-type')['data']
want = ['Hospital Enrollments','Rural Health Clinic Enrollments','Federally Qualified Health Center Enrollments','Skilled Nursing Facility Enrollments','Home Health Agency Enrollments','Hospice Enrollments','Medicare Fee-For-Service  Public Provider Enrollment','Provider of Services File - Quality Improvement and Evaluation System','Provider of Services File - Internet Quality Improvement and Evaluation System','Medicare Dialysis Facilities','Opioid Treatment Program Providers','Long-Term Care Facility Characteristics','Medicare Physician & Other Practitioners - by Provider','Medicare Physician & Other Practitioners - by Geography and Service','Medicare Provider and Supplier Taxonomy Crosswalk']
for w in want:
    x = [c for c in cat if c['name'] == w]
    if not x:
        print('MISSING', w); continue
    u = x[0]['latest_version_uuid']
    try:
        d = http_json(f'https://data.cms.gov/data-api/v1/dataset/{u}/data?size=2')
        st = http_json(f'https://data.cms.gov/data-api/v1/dataset/{u}/data-viewer/stats') if False else None
        print('OK', w, u, 'cols=', list(d[0].keys()) if d else None)
    except Exception as e:
        print('ERR', w, u, e)
