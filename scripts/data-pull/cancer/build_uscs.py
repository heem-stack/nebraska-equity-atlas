"""CDC U.S. Cancer Statistics (USCS): cancer incidence and mortality by site, race/ethnicity and sex for Nebraska
(state annual trend 1999-2023/2024; state + 93 counties 5-year pooled and latest single year) -> staged geo_indicators rows.

SOURCE   https://gis.cdc.gov/cancerapi/DataVizApi/GetJSON/<payload>   (the JSON behind CDC's "USCS Data Visualizations";
         public, no key; robots.txt of gis.cdc.gov allows all; USCS = CDC NPCR + NCI SEER registries, ~100% of US population).
         Mortality = NCHS/NVSS underlying cause (ICD-10) death certificates; incidence = registry cases (NPCR/SEER).
PAYLOADS Explore_Inci_By_GeoID_28_CancerSiteID_<s>, Explore_Mort_By_GeoID_28_CancerSiteID_<s> (28 = Nebraska; state + 93 counties),
         TrendsMapData_Inci_byCancerSiteID_<s>, TrendsMapData_Mort_byCancerSiteID_<s> (all states, annual; Nebraska rows used).
UNITS    Rates: age-adjusted to the 2000 US standard population, per 100,000 persons; counts: cases / deaths.
SUPPRESSION  Suppression code in the payload: 540 = published; 541 = suppressed (fewer than 16 cases; rate, CI and count = -1);
         542 = rate published but the count is withheld (count -3): the CDC tool treats every code above 540 as suppressed and so do we
         (value null, reason, the source code kept in `suppression_flag`). Never 0, never imputed.
RACE     Incidence: All, White NH, Black NH, AIAN NH, Asian+Pacific Islander NH (COMBINED: mapped to canonical `asian`, label
         'Asian and Pacific Islander', flagged in `race_note`), Hispanic (any race). Mortality: Asian NH and NHPI NH are separate.
         Hispanic classification uses the registry NHIA algorithm (incidence). Race groups are never summed.
SEX      both / male / female: separate indicator ids (suffix _male / _female), the precedent of the NCHS heart-disease ids.
         Sex-specific sites (female breast, cervix, corpus uterus, ovary; prostate, testis) carry only their sex under the base id.
OUTPUT   public/data/geo_indicators_cancer_uscs_incidence.json, ..._mortality.json (published cells) and
         geo_indicators_cancer_uscs_{incidence,mortality}_suppressed.json (source-suppressed rate cells, value null + reason), manifests/cancer.json and
         manifests/cancer_indicator_metadata.json.  Re-run: python -I scripts/data-pull/cancer/build_uscs.py  (cache-served offline).
"""
import collections, json, os, re, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _uscs_http as h

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
OUT = os.path.join(ROOT, 'public', 'data')
MAN = os.path.join(ROOT, 'scripts', 'data-pull', 'manifests')
NE = 28
RELEASE = 'CDC USCS data visualizations, December 2026 release (incidence through 2023, deaths through 2024)'

SITE_NAME = {1: 'All cancers combined', 3: 'Brain and other nervous system', 73: 'Cervical', 76: 'Colorectal', 66: 'Uterine corpus', 64: 'Esophageal',
             5: 'Female breast', 71: 'Hodgkin lymphoma', 11: 'Kaposi sarcoma', 62: 'Kidney and renal pelvis', 63: 'Laryngeal', 12: 'Leukemia',
             60: 'Liver and intrahepatic bile duct', 61: 'Lung and bronchus', 58: 'Melanoma of the skin', 19: 'Mesothelioma', 21: 'Myeloma',
             40: 'Non-Hodgkin lymphoma', 18: 'Oral cavity and pharynx', 52: 'Ovarian', 53: 'Pancreatic', 57: 'Prostate', 28: 'Stomach',
             29: 'Testicular', 30: 'Thyroid', 35: 'Urinary bladder'}
SITE_SLUG = {1: 'all_sites', 3: 'brain_cns', 73: 'cervix', 76: 'colorectal', 66: 'uterine_corpus', 64: 'esophagus', 5: 'female_breast', 71: 'hodgkin_lymphoma',
             11: 'kaposi_sarcoma', 62: 'kidney', 63: 'larynx', 12: 'leukemia', 60: 'liver', 61: 'lung_bronchus', 58: 'melanoma', 19: 'mesothelioma', 21: 'myeloma',
             40: 'non_hodgkin_lymphoma', 18: 'oral_cavity_pharynx', 52: 'ovary', 53: 'pancreas', 57: 'prostate', 28: 'stomach', 29: 'testis', 30: 'thyroid',
             35: 'urinary_bladder'}
FEMALE_ONLY = {73, 66, 52, 5}
MALE_ONLY = {57, 29}
SUBTYPE = {1: ('hr_pos_her2_neg', 'HR+/HER2- breast'), 2: ('hr_neg_her2_neg', 'HR-/HER2- (triple-negative) breast'),
           3: ('hr_pos_her2_pos', 'HR+/HER2+ breast'), 4: ('hr_neg_her2_pos', 'HR-/HER2+ breast')}
RACE_INC = {1: ('all', 'All'), 8: ('white', 'White'), 11: ('black', 'Black'), 12: ('aian', 'Native American'), 13: ('asian', 'Asian American'), 6: ('hispanic', 'Latino')}
RACE_MORT = {1: ('all', 'All'), 8: ('white', 'White'), 11: ('black', 'Black'), 12: ('aian', 'Native American'), 14: ('asian', 'Asian American'),
             15: ('nhpi', 'Pacific Islander'), 6: ('hispanic', 'Latino'),
             13: ('asian', 'Asian American')}  # 13 = Asian and Pacific Islander combined: the only mortality Asian series before 2018 (14/15 exist from 2018 only)
FIRST_YEAR = 2010  # state annual rows before 2010 are not staged (charter: back to 2010); single-year county / pooled rows are all recent
RACE_NOTE_API = 'Asian and Pacific Islander combined (non-Hispanic): the incidence tables do not separate Asian from Native Hawaiian/Pacific Islander'
RACE_NOTE_MORT = ('Asian and Pacific Islander combined (non-Hispanic): the source publishes Asian and Native Hawaiian/Pacific Islander deaths separately only from 2018; '
                  'earlier years carry the combined group')
SEX_SUFFIX = {1: '', 2: '_male', 3: '_female'}
SEX_LABEL = {1: 'both sexes', 2: 'male', 3: 'female'}
SEX_FIELD = {1: 'both', 2: 'male', 3: 'female'}
SINGLE = {1: 'incidence', 26: 'mortality'}  # latest single-year YearIDs in Explore payloads
POOLED = {2: '2019-2023', 27: '2020-2024'}


REG = {}


def year_names():
    return {x['val']: x['text'] for x in h.get('Selectors_Year')['Selectors_Year']}


def county_map():
    cw = {x['geography_id']: x for x in json.load(open(os.path.join(OUT, 'geo_crosswalk.json'), encoding='utf-8-sig')) if x['geography_type'] == 'county'}
    out = {}
    for x in h.get('Selectors_GeoLocation_County')['Selectors_GeoLocation_County']:
        if x['ParentGeoLocationID'] == NE:
            fips = x['FIPS']
            out[x['GeoLocationID']] = (fips, (cw.get(fips) or {}).get('name') or x['GeoLocation'] + ', Nebraska')
    assert len(out) == 93, len(out)
    return out


def ids(kind, measure, site, subtype, sex):
    """kind inc|mort; measure rate|rate_5yr|count_5yr."""
    base = ('incidence_' if kind == 'inc' else 'mortality_') + measure
    slug = SITE_SLUG[site] + (('_' + SUBTYPE[subtype][0]) if subtype else '')
    sfx = '' if site in FEMALE_ONLY | MALE_ONLY else SEX_SUFFIX[sex]  # sex-specific sites carry only their own sex under the base id
    return f'cancer.{base}.{slug}{sfx}'


def label(kind, measure, site, subtype, sex):
    nm = SUBTYPE[subtype][1] if subtype else SITE_NAME[site]
    noun = 'cancer' if site != 1 or subtype else ''
    sx = '' if sex == 1 or site in FEMALE_ONLY | MALE_ONLY else f', {SEX_LABEL[sex]}'
    if site == 1 and not subtype:
        nm = 'All cancers combined'
    else:
        nm = f'{nm} {noun}'
    if measure == 'rate':
        body = f"{nm} {'incidence rate' if kind == 'inc' else 'death rate'}"
    elif measure == 'rate_5yr':
        body = f"{nm} {'incidence rate' if kind == 'inc' else 'death rate'}, 5-year pooled"
    else:
        body = f"{nm} {'new cases' if kind == 'inc' else 'deaths'}, 5-year total"
    return body + sx


def make_row(kind, measure, site, subtype, sex, x, geo, year, race_map):
    sup_code = x['Suppression']
    rg, rl = race_map[x['RaceID']]
    gl, gid, gname = geo
    iid = ids(kind, measure, site, subtype, sex)
    REG[iid] = (kind, measure, site, subtype, sex)
    is_count = measure.startswith('count')
    row = {'indicator_id': iid, 'indicator': label(kind, measure, site, subtype, sex), 'domain': 'health', 'geography_id': gid, 'geography_level': gl,
           'geography_name': gname, 'race_group': rg, 'raceth_label': rl, 'sex': SEX_FIELD[sex],
           'measure': 'count' if is_count else 'rate_per_100k', 'unit': 'count' if is_count else 'rate_per_100k', 'year': year}
    if x['RaceID'] == 13:  # incidence: always combined; mortality: combined for 1999-2017 (split Asian / NHPI series start in 2018)
        row['race_note'] = RACE_NOTE_API if kind == 'inc' else RACE_NOTE_MORT
    if sup_code > 540:
        row.update({'value': None, 'suppressed': True, 'suppression_reason': 'low_n' if sup_code == 541 else 'count_withheld_small_n',
                    'suppression_flag': sup_code})
        if x.get('population') is not None and x['population'] >= 0:
            row['denominator'] = x['population']
    else:
        v = x['count'] if is_count else x['value']
        row['value'] = v
        row['suppressed'] = False
        row['suppression_flag'] = 540
        if not is_count:
            row['numerator'] = x['count']
            row['ci_low'] = x['lci']
            row['ci_high'] = x['uci']
            row['moe_level'] = 0.95
            # symmetric half-width of the (slightly asymmetric) 95% interval, so shard builds that only carry moe/num/den can still classify reliability
            row['moe'] = round((x['uci'] - x['lci']) / 2, 2)
        row['denominator'] = x['population']
    row['source'] = 'CDC-USCS'
    return row


def main():
    yrs = year_names()
    cmap = county_map()
    sites = [x['val'] for x in h.get('Selectors_CancerSites')['Selectors_CancerSites']]
    assert sorted(sites) == sorted(SITE_NAME), 'site list changed'
    out = {'incidence': [], 'mortality': [], 'suppressed_inc': [], 'suppressed_mort': []}
    seen = set()
    stats = collections.Counter()

    def emit(row):
        k = (row['indicator_id'], row['geography_id'], str(row['year']), row['race_group'])
        if k in seen:
            raise SystemExit(f'duplicate key {k}')
        seen.add(k)
        if row['suppressed']:
            if row['unit'] == 'count':  # the suppressed count is implied by the suppressed rate cell of the same key: not staged twice
                stats['suppressed_count_rows_omitted'] += 1
                return
            out['suppressed_inc' if row['indicator_id'].startswith('cancer.incidence') else 'suppressed_mort'].append(row)
            stats['suppressed'] += 1
        else:
            out['incidence' if row['indicator_id'].startswith('cancer.incidence') else 'mortality'].append(row)
            stats['published'] += 1

    for kind, kname in (('inc', 'Inci'), ('mort', 'Mort')):
        race_map = RACE_INC if kind == 'inc' else RACE_MORT
        for s in sites:
            ex = h.get(f'Explore_{kname}_By_GeoID_28_CancerSiteID_{s}')[f'Explore_{kname}_By_GeoID_28_CancerSiteID_{s}']
            tr = h.get(f'TrendsMapData_{kname}_byCancerSiteID_{s}')[f'TrendsMapData_{kname}_byCancerSiteID_{s}']
            single_id = 1 if kind == 'inc' else 26
            pooled_id = 2 if kind == 'inc' else 27

            def sexes_for(x):
                sx = x['SexID']
                if s in FEMALE_ONLY and sx == 1:
                    return None  # identical to the female row (sex-specific site): keep the female row only
                if s in MALE_ONLY and sx == 1:
                    return None
                return sx

            def geo_of(x):
                g = x['GeoLocationID']
                if g == NE:
                    return ('state', '31', 'Nebraska')
                fips, name = cmap[g]
                return ('county', fips, name)

            # state annual series (single years) from the trends payload
            for x in tr:
                if x['GeoLocationID'] != NE or x['RaceID'] not in race_map or x.get('CancerSiteID', s) != s:
                    continue
                sx = sexes_for(x)
                if sx is None:
                    continue
                y = yrs[x['YearID']]
                if not re.fullmatch(r'\d{4}', y) or int(y) < FIRST_YEAR:
                    continue
                if kind == 'mort' and x['RaceID'] == 13 and int(y) >= 2018:
                    continue  # never overlaps in the source; guard so a future payload change cannot duplicate the split series
                emit(make_row(kind, 'rate', s, None, sx, x, ('state', '31', 'Nebraska'), int(y), race_map))
            for x in ex:
                if x['RaceID'] not in race_map:
                    continue
                sx = sexes_for(x)
                if sx is None:
                    continue
                st = x.get('CancerSubTypeID')
                geo = geo_of(x)
                if x['YearID'] == single_id:
                    if geo[0] == 'county':  # state single-year comes from the trends payload (checked equal in verify_uscs.py)
                        emit(make_row(kind, 'rate', s, st, sx, x, geo, int(yrs[x['YearID']]), race_map))
                elif x['YearID'] == pooled_id:
                    yl = yrs[x['YearID']]
                    emit(make_row(kind, 'rate_5yr', s, st, sx, x, geo, yl, race_map))
                    emit(make_row(kind, 'count_5yr', s, st, sx, x, geo, yl, race_map))
                else:
                    raise SystemExit(f'unexpected YearID {x["YearID"]} in Explore payload')
    return out, stats


def metadata(rows_by_id):
    md = {}
    for iid, (kind, measure, site, subtype, sex) in rows_by_id.items():
        is_count = measure.startswith('count')
        pooled = measure.endswith('5yr')
        period = '2019-2023' if kind == 'inc' else '2020-2024'
        what = 'new cancer cases (incidence)' if kind == 'inc' else 'cancer deaths (underlying cause, ICD-10)'
        sx = '' if sex == 1 or site in FEMALE_ONLY | MALE_ONLY else f' ({SEX_LABEL[sex]} only)'
        if is_count:
            definition = f'Number of {what} for {SUBTYPE[subtype][1] if subtype else SITE_NAME[site]} cancer{sx}, summed over the 5-year period {period}. Counts below 16 are suppressed by the source.'
        else:
            definition = (f'Age-adjusted {"incidence" if kind == "inc" else "death"} rate per 100,000 persons (2000 US standard population) for '
                          f'{SUBTYPE[subtype][1] if subtype else SITE_NAME[site]} cancer{sx}, with 95% confidence limits'
                          f'{", pooled over " + period if pooled else ", one calendar year"}. Source: CDC U.S. Cancer Statistics (NPCR + SEER'
                          f'{" registries" if kind == "inc" else "; deaths from NCHS/NVSS death certificates"}). Rates from fewer than 16 cases are suppressed.')
        md[iid] = {'label': label(kind, measure, site, subtype, sex), 'domain': 'health', 'subTopic': 'cancer', 'unit': 'count' if is_count else 'rate_per_100k',
                   'kind': 'count' if is_count else 'rate', 'decimals': 0 if is_count else 1,
                   'direction': 'neutral' if is_count else 'lower_better', 'comparableAcrossRaces': not is_count,
                   'measureType': 'count' if is_count else 'rate',
                   'definition': definition,
                   'source': 'CDC U.S. Cancer Statistics Data Visualizations (gis.cdc.gov/Cancer/USCS); NPCR + SEER cancer registries' + ('' if kind == 'inc' else '; NCHS National Vital Statistics System mortality'),
                   'vintage': '1999-2023' if kind == 'inc' else '1999-2024', 'pooled': pooled,
                   'race_basis': 'nonhispanic_all',
                   'race_basis_note': ('Single-race groups are non-Hispanic; Hispanic is any race. Incidence "Asian" is Asian and Pacific Islander combined '
                                       '(the source does not separate them for incidence); mortality publishes Asian and Native Hawaiian/Pacific Islander separately from 2018, and the combined group for earlier years (row-level race_note). '
                                   'American Indian/Alaska Native rates depend on how registries classify race against the Census denominators: some county values are several times the all-race rate (for example Douglas County, AI/AN men, 2019-2023); read them with their 95% limits.')}
        if pooled:
            md[iid]['pool_definition'] = f'Single {period} pool of registry cases / deaths and person-years (not an average of annual rates)'
    return md


def write(name, rows):
    rows.sort(key=lambda r: (r['indicator_id'], str(r['year']), r['geography_id'], r['race_group']))
    text = json.dumps(rows, separators=(',', ':'), ensure_ascii=False)
    path = os.path.join(OUT, name)
    if os.path.exists(path) and open(path, 'rb').read() == text.encode('utf-8'):
        return 'unchanged'
    tmp = path + '.tmp'
    with open(tmp, 'w', encoding='utf-8', newline='') as f:
        f.write(text)
    os.replace(tmp, path)
    return 'written'


if __name__ == '__main__':
    out, stats = main()
    files = {'geo_indicators_cancer_uscs_incidence.json': out['incidence'], 'geo_indicators_cancer_uscs_mortality.json': out['mortality'],
             'geo_indicators_cancer_uscs_incidence_suppressed.json': out['suppressed_inc'],
             'geo_indicators_cancer_uscs_mortality_suppressed.json': out['suppressed_mort']}
    info = {}
    for fn, rows in files.items():
        st = write(fn, rows)
        info[fn] = {'rows': len(rows), 'indicator_ids': len({r['indicator_id'] for r in rows}), 'status': st,
                    'levels': sorted({r['geography_level'] for r in rows}), 'races': sorted({r['race_group'] for r in rows}),
                    'years': sorted({str(r['year']) for r in rows})}
        print(fn, info[fn]['rows'], info[fn]['indicator_ids'], st)
    written = {r['indicator_id'] for r in out['incidence'] + out['mortality']}  # metadata only for ids with at least one published row (ids that exist only as suppressed rows are not registry-visible)
    md = {k: v for k, v in metadata(REG).items() if k in written}
    json.dump(md, open(os.path.join(MAN, 'cancer_indicator_metadata.json'), 'w', encoding='utf-8'), indent=1, ensure_ascii=False)
    man = {'domain': 'cancer', 'source': RELEASE, 'endpoint': h.BASE, 'files': info, 'indicators': len(md),
           'suppression_codes': {'540': 'published', '541': 'suppressed (<16 cases)', '542': 'rate shown by API but count withheld; treated as suppressed'},
           'script': 'scripts/data-pull/cancer/build_uscs.py'}
    json.dump(man, open(os.path.join(MAN, 'cancer.json'), 'w', encoding='utf-8'), indent=1)
    print('indicators', len(md), dict(stats))
