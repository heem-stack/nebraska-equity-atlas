"""Independent verification of the staged USCS cancer files (different code path from build_uscs.py).

A. LIVE RE-PULL: a seeded random sample (SEED) of staged cells (published and suppressed) is re-fetched from the live API with
   plain urllib (no cache, no helper module, hard-coded id maps written independently) and compared value by value.
B. INTERNAL CONSISTENCY: state single-year (trends payload) == Explore payload for the same year; sum of county counts <= state count
   and equals it where no county is suppressed; CI contains the rate.
C. EXTERNAL: state all-sites cancer mortality 1999-2017 (USCS) vs the NCHS series already in the atlas (cdc_mort_cancer_aadr).
Writes fix-reports/cancer-verification.json (no keys exist anywhere in this pipeline).
Run: python -I scripts/data-pull/cancer/verify_uscs.py [--n 400]
"""
import collections, gzip, json, os, random, sys, time, urllib.request

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
OUT = os.path.join(ROOT, 'public', 'data')
REPORT = r'C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports\cancer-verification' + ('-extremes' if '--extremes' in sys.argv else '-run2') + '.json'
SEED = int(sys.argv[sys.argv.index('--seed') + 1]) if '--seed' in sys.argv else 20261223
EXTREMES = '--extremes' in sys.argv
N = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 400
BASE = 'https://gis.cdc.gov/cancerapi/DataVizApi/GetJSON/'
# independently written maps (verified against the Selectors_* payloads on 2026-12-23)
SITE_BY_SLUG = {'all_sites': 1, 'brain_cns': 3, 'cervix': 73, 'colorectal': 76, 'uterine_corpus': 66, 'esophagus': 64, 'female_breast': 5, 'hodgkin_lymphoma': 71,
                'kaposi_sarcoma': 11, 'kidney': 62, 'larynx': 63, 'leukemia': 12, 'liver': 60, 'lung_bronchus': 61, 'melanoma': 58, 'mesothelioma': 19, 'myeloma': 21,
                'non_hodgkin_lymphoma': 40, 'oral_cavity_pharynx': 18, 'ovary': 52, 'pancreas': 53, 'prostate': 57, 'stomach': 28, 'testis': 29, 'thyroid': 30,
                'urinary_bladder': 35}
RACE_ID_INC = {'all': 1, 'white': 8, 'black': 11, 'aian': 12, 'asian': 13, 'hispanic': 6}
RACE_ID_MORT = {'all': 1, 'white': 8, 'black': 11, 'aian': 12, 'asian': 14, 'nhpi': 15, 'hispanic': 6}
YEAR_ID = {'2023': 1, '2024': 26, '2019-2023': 2, '2020-2024': 27}
SUBTYPE_ID = {'hr_pos_her2_neg': 1, 'hr_neg_her2_neg': 2, 'hr_pos_her2_pos': 3, 'hr_neg_her2_pos': 4}
_last = [0.0]


def live(name):
    for attempt in range(5):
        w = 0.3 - (time.time() - _last[0])
        if w > 0:
            time.sleep(w)
        _last[0] = time.time()
        try:
            req = urllib.request.Request(BASE + name, headers={'User-Agent': 'nebraska-equity-atlas-verify'})
            body = urllib.request.urlopen(req, timeout=180).read().decode('utf-8')
            d = json.loads(body)
            if isinstance(d, str):
                d = json.loads(d)
            return list(d[0].values())[0]
        except Exception:
            time.sleep(2 ** attempt)
    raise SystemExit('live fetch failed ' + name)


def load(fn):
    return json.load(open(os.path.join(OUT, fn), encoding='utf-8'))


def parse_id(iid):
    # cancer.<incidence|mortality>_<rate|rate_5yr|count_5yr>.<slug>[_hr_..][_male|_female]
    _, fam, rest = iid.split('.', 2)
    kind = 'inc' if fam.startswith('incidence') else 'mort'
    sex = 1
    if rest.endswith('_male'):
        sex, rest = 2, rest[:-5]
    elif rest.endswith('_female'):
        sex, rest = 3, rest[:-7]
    sub = None
    for k in SUBTYPE_ID:
        if rest.endswith('_' + k):
            sub, rest = SUBTYPE_ID[k], rest[:-(len(k) + 1)]
    return kind, fam.split('_', 1)[1], SITE_BY_SLUG[rest], sub, sex


def main():
    rows = []
    for fn in ('geo_indicators_cancer_uscs_incidence.json', 'geo_indicators_cancer_uscs_mortality.json',
               'geo_indicators_cancer_uscs_incidence_suppressed.json', 'geo_indicators_cancer_uscs_mortality_suppressed.json'):
        rows += load(fn)
    rng = random.Random(SEED)
    pub = [r for r in rows if not r['suppressed']]
    sup = [r for r in rows if r['suppressed']]
    sample = rng.sample(pub, min(N, len(pub))) + rng.sample(sup, min(N // 4, len(sup)))
    if EXTREMES:  # highest and lowest published value of every indicator id, plus the largest counts
        byid = collections.defaultdict(list)
        for r in pub:
            byid[r['indicator_id']].append(r)
        for rs in byid.values():
            sample += [max(rs, key=lambda r: r['value']), min(rs, key=lambda r: r['value'])]
    cache, res = {}, collections.Counter()
    bad = []
    cnames = {x['FIPS']: x['GeoLocationID'] for x in live('Selectors_GeoLocation_County') if x['ParentGeoLocationID'] == 28}
    for r in sample:
        kind, fam, site, sub, sex = parse_id(r['indicator_id'])
        nm = ('Explore_Inci_By_GeoID_28_CancerSiteID_%d' if kind == 'inc' else 'Explore_Mort_By_GeoID_28_CancerSiteID_%d') % site
        yearstr = str(r['year'])
        if r['geography_level'] == 'state' and fam == 'rate':
            nm = ('TrendsMapData_Inci_byCancerSiteID_%d' if kind == 'inc' else 'TrendsMapData_Mort_byCancerSiteID_%d') % site
        if nm not in cache:
            cache[nm] = live(nm)
        gid = 28 if r['geography_level'] == 'state' else cnames[r['geography_id']]
        rid = (RACE_ID_INC if kind == 'inc' else RACE_ID_MORT)[r['race_group']]
        if kind == 'mort' and r['race_group'] == 'asian' and int(r['year'] if str(r['year']).isdigit() else 9999) < 2018:
            rid = 13  # Asian and Pacific Islander combined: the only Asian mortality series before 2018
        # year id: trends payload is annual; independent lookup of annual YearID by calling Selectors_Year once
        if 'yr' not in cache:
            cache['yr'] = {x['text']: x['val'] for x in live('Selectors_Year')}
        yid = cache['yr'][yearstr]
        cand = [x for x in cache[nm] if x['GeoLocationID'] == gid and x['RaceID'] == rid and x['SexID'] == (sex if sex != 1 or site not in (73, 66, 52, 5, 57, 29) else {73: 3, 66: 3, 52: 3, 5: 3, 57: 2, 29: 2}[site])
                and x['YearID'] == yid and x.get('CancerSubTypeID') == sub and x['GeoLocationID'] == gid]
        if len(cand) != 1:
            res['no_unique_match'] += 1
            bad.append({'row': r['indicator_id'] + '|' + r['geography_id'] + '|' + r['race_group'] + '|' + yearstr, 'why': f'{len(cand)} matches'})
            continue
        x = cand[0]
        if r['suppressed']:
            ok = x['Suppression'] > 540
        else:
            want = x['count'] if fam.startswith('count') else x['value']
            ok = x['Suppression'] == 540 and abs(want - r['value']) < 1e-9
            if ok and not fam.startswith('count'):
                ok = r.get('ci_low') == x['lci'] and r.get('ci_high') == x['uci'] and r.get('numerator') == x['count'] and r.get('denominator') == x['population'] and r.get('moe') == round((x['uci'] - x['lci']) / 2, 2)
        res['agree' if ok else 'disagree'] += 1
        if not ok:
            bad.append({'row': r['indicator_id'] + '|' + r['geography_id'] + '|' + r['race_group'] + '|' + yearstr, 'staged': r.get('value'), 'live': x})
    # B. consistency
    cons = collections.Counter()
    for kind, kn in (('inc', 'Inci'), ('mort', 'Mort')):
        for site in (1, 61, 76, 5, 57):
            ex = live(f'Explore_{kn}_By_GeoID_28_CancerSiteID_{site}')
            tr = live(f'TrendsMapData_{kn}_byCancerSiteID_{site}')
            yid = 1 if kind == 'inc' else 26
            for x in ex:
                if x['GeoLocationID'] == 28 and x['YearID'] == yid and x.get('CancerSubTypeID') is None:
                    m = [t for t in tr if t['GeoLocationID'] == 28 and t['YearID'] == yid and t['RaceID'] == x['RaceID'] and t['SexID'] == x['SexID']]
                    if len(m) == 1 and m[0]['value'] == x['value'] and m[0]['count'] == x['count'] and m[0]['Suppression'] == x['Suppression']:
                        cons['state_explore_eq_trends'] += 1
                    else:
                        cons['state_explore_ne_trends'] += 1
            pool = 2 if kind == 'inc' else 27
            st = {(x['RaceID'], x['SexID']): x for x in ex if x['GeoLocationID'] == 28 and x['YearID'] == pool and x.get('CancerSubTypeID') is None}
            for (rid, sx), s0 in st.items():
                if s0['Suppression'] != 540:
                    continue
                cs = [x for x in ex if x['GeoLocationID'] != 28 and x['YearID'] == pool and x['RaceID'] == rid and x['SexID'] == sx and x.get('CancerSubTypeID') is None]
                tot = sum(x['count'] for x in cs if x['count'] > 0)
                allpub = all(x['count'] > 0 for x in cs)
                if allpub:
                    cons['county_sum_eq_state' if tot == s0['count'] else 'county_sum_ne_state'] += 1
                else:
                    cons['county_sum_le_state' if tot <= s0['count'] else 'county_sum_gt_state'] += 1
            for x in ex:
                if x['Suppression'] == 540:
                    cons['ci_contains_rate' if x['lci'] <= x['value'] <= x['uci'] else 'ci_excludes_rate'] += 1
    # C. NCHS comparison
    ext = {'compared': 0, 'max_abs_diff': 0, 'mismatch_gt_1': []}
    try:
        nch = [r for r in (load('geo_indicators_health_nchs_mortality.json')) if r.get('indicator_id') == 'cdc_mort_cancer_aadr' and r.get('geo_code_long') in ('31', 31)]
    except Exception:
        nch = []
    if not nch:
        # fall back to scanning all legacy files for the id at state level
        import glob
        for f in glob.glob(os.path.join(OUT, 'geo_indicators_*.json')):
            try:
                if os.path.getsize(f) > 60_000_000:
                    continue
                for r in json.load(open(f, encoding='utf-8')):
                    if r.get('indicator_id') == 'cdc_mort_cancer_aadr' and str(r.get('geography_id', r.get('geo_code_long'))) in ('31',):
                        nch.append(r)
            except Exception:
                pass
        ext['legacy_rows_found'] = len(nch)
    trend = {r['year']: r for r in load('geo_indicators_cancer_uscs_mortality.json') if r['indicator_id'] == 'cancer.mortality_rate.all_sites' and r['race_group'] == 'all'
             and r['geography_id'] == '31' and isinstance(r['year'], int)}
    for r in nch:
        y = r.get('year')
        if (r.get('race_group') in ('all', None) or r.get('raceth') in ('0', 'all')) and y in trend and r.get('value') is not None:
            d = abs(float(r['value']) - trend[y]['value'])
            ext['compared'] += 1
            ext['max_abs_diff'] = max(ext['max_abs_diff'], round(d, 2))
            if d > 1.0:
                ext['mismatch_gt_1'].append({'year': y, 'nchs': r['value'], 'uscs': trend[y]['value']})
    rep = {'seed': SEED, 'sample_published': min(N, len(pub)), 'sample_suppressed': min(N // 4, len(sup)), 'live_recheck': dict(res), 'disagreements': bad[:50],
           'consistency': dict(cons), 'external_nchs_state_all_sites_mortality': ext}
    json.dump(rep, open(REPORT, 'w', encoding='utf-8'), indent=1)
    print(json.dumps({k: v for k, v in rep.items() if k != 'disagreements'}, indent=1)[:3000])
    print('disagreements', len(bad))
    return 1 if bad or cons.get('state_explore_ne_trends') or cons.get('county_sum_ne_state') or cons.get('ci_excludes_rate') else 0


if __name__ == '__main__':
    sys.exit(main())
