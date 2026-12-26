"""Rule 8 (rural/local): pooled-area versions of the key IPEDS higher-education series, so that rural Nebraska has a published, labelled value even where no
county has a postsecondary institution of its own.  The pools are the ones defined in advance by topic-rural-data (public/data/geo_rural_classification.json,
pools rural_nonmetro / urban_metro / frontier): an institution belongs to a pool when its county (HD COUNTYCD in that file year) is a member county.
Counts and numerators/denominators are SUMMED (never averaged percentages).  Reads the staged institution (entity) rows written by ipeds_ne.py, so it runs in seconds.
Output: public/data/geo_indicators_education_highered_ipeds_rural_pool_<years>.json (geography_level region, geography_id rural_pool:<key>, pooled true)
Usage: python -I rural_pools.py"""
import sys, os, json, glob, collections, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ipeds_common as ic

PUB = ic.PUB; ENT = os.path.join(PUB, 'education_entities')
POOLS = ['rural_nonmetro', 'urban_metro', 'frontier']
SEL = [r'nea_edu_ipeds_fall_enrollment_all_students', 'nea_edu_ipeds_fall_enrollment_all_share', 'nea_edu_ipeds_fall_enrollment_undergraduate_students', 'nea_edu_ipeds_fall_enrollment_undergraduate_share',
       'nea_edu_ipeds_enrollment_12month_all_students', 'nea_edu_ipeds_enrollment_12month_all_share', 'nea_edu_ipeds_completions_bachelors_awards', 'nea_edu_ipeds_completions_bachelors_share',
       'nea_edu_ipeds_completions_associates_awards', 'nea_edu_ipeds_completions_associates_share', 'nea_edu_ipeds_completions_all_awards', 'nea_edu_ipeds_completions_all_share',
       'nea_edu_ipeds_grad_rate_150_all', 'nea_edu_ipeds_grad_rate_150_bachelors', 'nea_edu_ipeds_grad_rate_100_bachelors', 'nea_edu_ipeds_retention_rate_full_time',
       'nea_edu_ipeds_staff_instructional_by_race_count', 'nea_edu_ipeds_staff_instructional_by_race_share']
SUFFIX = '_rural_pool'
RLABEL = {'all': 'All', 'white': 'White', 'black': 'Black', 'hispanic': 'Latino', 'asian': 'Asian American', 'aian': 'Native American', 'nhpi': 'Pacific Islander', 'multiracial': 'Mixed/other'}
MINDEN = 100

def main():
    t0 = time.time()
    cls = json.load(open(os.path.join(PUB, 'geo_rural_classification.json'), encoding='utf-8-sig'))
    members = {k: set(cls['pools'][k]['members']) for k in POOLS}
    plabel = {k: cls['pools'][k]['label'] for k in POOLS}
    meta = json.load(open(sorted(glob.glob(os.path.join(ic.ROOT, 'scripts', 'data-pull', '.cache', 'education', 'highered', 'stage', 'ipeds_run_EF_EFFY_C_GR_GR200_OM_EFD_ADM_IC_SFA_STAFF.json')))[0]))['meas']
    acc = collections.defaultdict(lambda: [0, 0, 0, None, None])   # (mid, pool, year, race) -> num, den, n_inst, unit, cohort
    rows_in = 0; sel = set(SEL)
    for f in sorted(glob.glob(os.path.join(ENT, 'highered_ipeds_institution_2010_2023_p*.json'))):
        for r in json.load(open(f, encoding='utf-8')):
            if r['indicator_id'] not in sel:
                continue
            rows_in += 1
            c = r.get('county_fips')
            for k in POOLS:
                if c in members[k]:
                    a = acc[(r['indicator_id'], k, r['year'], r['race_group'])]
                    if r['unit'] == 'count':
                        a[0] += r['value'] or 0
                    else:
                        a[0] += r.get('numerator') or 0; a[1] += r.get('denominator') or 0
                    a[2] += 1; a[3] = r['unit']; a[4] = r.get('cohort_year')
    out = []
    for (mid, k, y, race), (num, den, n, unit, co) in sorted(acc.items()):
        m = meta[mid]; pid = mid + SUFFIX
        row = dict(indicator_id=pid, indicator=m['label'].replace(' (colleges located here, IPEDS)', ', pooled area (colleges located in the pooled counties, IPEDS)'), domain='education',
                   geography_id='rural_pool:' + k, geography_level='region', geography_name=plabel[k], race_group=race, raceth_label=RLABEL[race], year=y, period=f'{y}-{str(y + 1)[2:]}')
        if unit == 'count':
            row.update(value=num, unit='count', moe=None, suppressed=False)
        else:
            if den == 0:
                continue
            sup = den < MINDEN
            row.update(value=None if sup else round(100.0 * num / den, 2), unit='percent_0_100', numerator=num, denominator=den, moe=None, suppressed=sup)
            if sup:
                row['suppression_reason'] = 'low_n'
        if co is not None:
            row['cohort_year'] = co
        row.update(pooled=True, pool_key=k, n_members=len(members[k]), n_institutions=n, source='NCES IPEDS complete data files', vintage=m['vintage'],
                   quality_flag='institutions_located_in_pooled_counties_not_residents')
        out.append(row)
    yrs = sorted({r['year'] for r in out})
    name = f'geo_indicators_education_highered_ipeds_rural_pool_{yrs[0]}_{yrs[-1]}.json'
    p = os.path.join(PUB, name)
    open(p + '.tmp', 'w', encoding='utf-8').write(json.dumps(out, separators=(',', ':'), ensure_ascii=False)); os.replace(p + '.tmp', p)
    pmeta = {mid + SUFFIX: dict(meta[mid], label=meta[mid]['label'].replace(' (colleges located here, IPEDS)', ', pooled area (colleges located in the pooled counties, IPEDS)'), pooled=True,
                                pool_definition='Pools defined by topic-rural-data in geo_rural_classification.json: rural_nonmetro (82 non-metropolitan counties), urban_metro (11 metropolitan counties), frontier (38 counties with 6 or fewer people per square mile). Institution assigned by its HD county. Counts, numerators and denominators summed.')
             for mid in SEL}
    json.dump(dict(file=name, rows=len(out), bytes=os.path.getsize(p), meta=pmeta, wall_s=round(time.time() - t0, 1), rows_in=rows_in), open(os.path.join(ic.ROOT, 'scripts', 'data-pull', '.cache', 'education', 'highered', 'stage', 'rural_pool_run.json'), 'w'), indent=1)
    print(name, len(out), 'rows', os.path.getsize(p), 'bytes', round(time.time() - t0, 1), 's')

if __name__ == '__main__':
    main()
