"""CMS data.cms.gov data-api (open, no key): facility enrollment files, Provider of Services (hospitals), Medicare Dialysis Facilities,
Opioid Treatment Programs, Long-Term Care Facility Characteristics, Medicare FFS Public Provider Enrollment. Nebraska rows only.
(The data.cms.gov/provider-data catalog host returns 403 to automated clients and is not used.)
Writes SCRATCH/stage/cms_ne.json = {dataset_key: {uuid, name, rows:[...]}}."""
import json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import common as c

API = 'https://data.cms.gov/data-api/v1/dataset/{u}/data?size=5000&offset={o}&filter[{f}]=NE'
DATASETS = {  # key: (catalog name, state filter field)
    'pos_hospital': ('Provider of Services File - Quality Improvement and Evaluation System', 'STATE_CD'),
    'enr_hospital': ('Hospital Enrollments', 'STATE'),
    'enr_rhc': ('Rural Health Clinic Enrollments', 'STATE'),
    'enr_fqhc': ('Federally Qualified Health Center Enrollments', 'STATE'),
    'enr_snf': ('Skilled Nursing Facility Enrollments', 'STATE'),
    'enr_hha': ('Home Health Agency Enrollments', 'STATE'),
    'enr_hospice': ('Hospice Enrollments', 'STATE'),
    'ppef': ('Medicare Fee-For-Service  Public Provider Enrollment', 'STATE_CD'),
    'dialysis': ('Medicare Dialysis Facilities', 'state'),
    'otp': ('Opioid Treatment Program Providers', 'STATE'),
    'ltc': ('Long-Term Care Facility Characteristics', 'State'),
}


def main():
    cat = c.http_json('https://data.cms.gov/data-api/v1/dataset-type')['data']
    out = {'pulled_at': c.pulled_at(), 'datasets': {}}
    for k, (name, f) in DATASETS.items():
        m = [x for x in cat if x['name'] == name]
        if len(m) != 1:
            print('MISSING', k); continue
        u = m[0]['latest_version_uuid']
        rows, off = [], 0
        while True:
            d = c.http_json(API.format(u=u, o=off, f=f))
            rows += d
            if len(d) < 5000:
                break
            off += 5000
        out['datasets'][k] = {'uuid': u, 'name': name, 'catalog_last_updated': m[0]['last_updated'], 'state_filter': f, 'n': len(rows), 'rows': rows}
        print(k, len(rows), m[0]['last_updated'], flush=True)
    c.dump_json(os.path.join(c.STAGE, 'cms_ne.json'), out)


if __name__ == '__main__':
    main()
