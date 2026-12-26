"""CDC Disability and Health Data System (DHDS) -> staged state rows for Nebraska.

Source: data.cdc.gov Socrata dataset k62p-6esq (public domain, no key). BRFSS-based, adults 18+, state level, data years 2016-2022.
Endpoint: https://data.cdc.gov/resource/k62p-6esq.json?locationabbr=NE  (key-free; cached under scripts/data-pull/.cache/disability/raw).
Two staged files:
  geo_indicators_disability_dhds_prevalence.json  disability status and the six functional types: age-adjusted by race/ethnicity (7 groups + all adults),
                                                  crude by age group, age-adjusted by sex and by veteran status.
  geo_indicators_disability_dhds_health.json      health, access, risk-behaviour and socioeconomic indicators for adults WITH and WITHOUT a disability,
                                                  all adults and by race/ethnicity (White, Black, Hispanic, Other/multiracial: the four groups the source publishes).
Source suppression: estimates are suppressed by the source when the standard error is >= 30% of the estimate or the unweighted denominator is < 50;
suppressed or missing cells are staged as value null + reason, never 0. Rows carry 95% limits (ci_low/ci_high), moe = half the interval width (moe_level 0.95),
sample_num (the source `number`: unweighted respondents with the attribute) and weighted_num (source `weightednumber`).
Race basis (source): White, Black, Asian, AIAN, NHPI and Other/multiracial are NON-Hispanic; Hispanic is any race.
Age groups, sex and veteran strata of the health indicators (about 4,000 more cells) are NOT staged: the site has no age/sex dimension for them; they remain in the cached raw file.
Usage: python dhds_pull.py
"""
import collections, json, os, re, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import dd_common as d  # noqa: E402

URL = 'https://data.cdc.gov/resource/k62p-6esq.json?$limit=50000&locationabbr=NE'
SRC = 'CDC Disability and Health Data System (DHDS), BRFSS (data.cdc.gov k62p-6esq)'
RACE = {'White, non-Hispanic': 'white', 'Black, non-Hispanic': 'black', 'Hispanic': 'hispanic', 'Asian, non-Hispanic': 'asian',
        'American Indian or Alaska Native, non-Hispanic': 'aian', 'Native Hawaiian or Other Pacific Islander, non-Hispanic': 'nhpi',
        'Other / Multirace, non-Hispanic': 'other'}
TYPE = {'Any Disability': 'any', 'Mobility Disability': 'mobility', 'Vision Disability': 'vision', 'Cognitive Disability': 'cognitive',
        'Hearing Disability': 'hearing', 'Self-care Disability': 'selfcare', 'Independent Living Disability': 'indepliving'}
TYPE_PHRASE = {'any': 'any disability', 'mobility': 'a mobility disability (serious difficulty walking or climbing stairs)',
               'vision': 'a vision disability (blind or serious difficulty seeing)', 'cognitive': 'a cognitive disability (serious difficulty concentrating, remembering or making decisions)',
               'hearing': 'a hearing disability (deaf or serious difficulty hearing)', 'selfcare': 'a self-care disability (difficulty dressing or bathing)',
               'indepliving': 'an independent living disability (difficulty doing errands alone)'}
BASIS_NOTE = ('CDC DHDS (BRFSS) race/ethnicity: White, Black, Asian, American Indian/Alaska Native, Native Hawaiian/Pacific Islander and Other/multiracial are NON-Hispanic; '
              'Hispanic is any race. Other/multiracial combines other single races and two or more races. Groups are mutually exclusive.')


def slug(s, n=48):
    return re.sub(r'_+', '_', re.sub(r'[^a-z0-9]+', '_', s.lower())).strip('_')[:n].strip('_')


def fnum(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def base_row(r, iid, label, domain, race, rlabel):
    v = fnum(r.get('data_value'))
    lo, hi = fnum(r.get('low_confidence_limit')), fnum(r.get('high_confidence_limit'))
    row = dict(indicator_id=iid, indicator=label, domain=domain, geography_id='31', geography_level='state', geography_name='Nebraska',
               race_group=race, raceth_label=rlabel, unit='percent', year=int(r['year']), source='CDC-DHDS-BRFSS')
    row['source_key'] = '|'.join(r.get(k) or '' for k in ('indicatorid', 'responseid', 'stratificationid1', 'stratificationid2', 'datavaluetypeid', 'categoryid'))
    if v is None:
        foot = (r.get('data_value_footnote') or 'no estimate published').strip()
        row.update(value=None, suppressed=True, suppression_reason='source_suppressed' if 'suppress' in foot.lower() else 'source_no_estimate', suppression_note=foot[:200])
    else:
        row.update(value=v, suppressed=False)
        if lo is not None and hi is not None:
            row.update(ci_low=lo, ci_high=hi, moe=round((hi - lo) / 2, 2), moe_level=0.95)
        n, w = fnum(r.get('number')), fnum(r.get('weightednumber'))
        if n is not None: row['sample_num'] = int(n)
        if w is not None: row['weighted_num'] = int(round(w))
        row['reliability'] = d.c.reliability(v, row.get('moe') and row['moe'] / 1.96 * 1.645)
    return row


def direction_for(ind, resp, category):
    t = (ind + ' ' + resp).lower()
    if category == 'Demographics':
        return 'neutral', 'composition'
    bad = ['stroke', 'heart disease', 'arthritis', 'cancer (excluding', 'diabetes', 'asthma', 'copd', 'depression', 'could not see a doctor due to cost',
           'fair or poor', 'long covid', 'fallen', 'binge', 'e-cigarette', 'high blood pressure among', 'ever had high cholesterol']
    good = ['routine check-up', 'flu vaccine', 'mammogram', 'colorectal', 'cervical', 'dentist', 'meeting the physical activity', 'taking medicine for high',
            'attempted to quit', 'health care coverage', 'tested for hiv']
    if 'physically unhealthy days' in t or 'mentally unhealthy days' in t:
        return ('lower_better' if '14+' in resp else 'higher_better' if resp == '0 Days' else 'neutral'), 'share'
    if 'body mass' in t:
        return ('lower_better' if resp in ('Obese',) else 'neutral'), 'share'
    if 'smoking status' in t:
        return ('lower_better' if resp == 'Current Smoker' else 'higher_better' if resp == 'Never Smoker' else 'neutral'), 'share'
    if 'personal doctor' in t:
        return ('lower_better' if resp == 'None' else 'higher_better'), 'share'
    if 'hours of sleep' in t:
        return ('higher_better' if resp == '7-9 Hours' else 'neutral'), 'share'
    if 'aerobic physical activity' in t:
        return 'neutral', 'share'
    if any(k in t for k in bad):
        return 'lower_better' if resp == 'Yes' else 'neutral', 'share'
    if any(k in t for k in good):
        return ('higher_better' if resp == 'Yes' else 'neutral'), 'share'
    return 'neutral', 'share'


def main():
    raw = d.get_json(URL)
    d.c.dump_json(os.path.join(d.CACHE, 'out', 'dhds_ne_raw.json'), raw)
    prev_rows, health_rows, meta = [], [], {}
    # ---- prevalence block
    for r in raw:
        if r['category'] != 'Disability Estimates':
            continue
        ind = r['indicator']; resp = r['response']; s1 = r['stratification1']; sc1 = r['stratificationcategory1']
        if sc1 == 'Disability Status' and s1 != 'Any Disability':
            continue  # the complement (no disability) is 100 minus the any-disability share
        t = TYPE.get(s1) or TYPE.get(resp)
        if t is None:
            continue
        if sc1 == 'Overall':
            # response holds the type; stratification1 is 'Overall'
            t = TYPE.get(resp)
            if t is None:
                continue
            iid, race, rl, basis, strat = f'dd.dhds.prev.{t}', 'all', 'All', 'age-adjusted', 'adults 18 and over'
            label = f'Adults with {TYPE_PHRASE[t]} (CDC DHDS, age-adjusted prevalence)'
        elif ind.endswith('by race/ethnicity'):
            race = RACE.get(resp)
            if race is None: continue
            iid, rl, basis, strat = f'dd.dhds.prev.{t}', d.RACE_LABEL[race], 'age-adjusted', 'adults 18 and over'
            label = f'Adults with {TYPE_PHRASE[t]} (CDC DHDS, age-adjusted prevalence)'
        elif ind.endswith('by age group'):
            g = {'18-44': 'age_18_44', '45-64': 'age_45_64', '65+': 'age_65plus'}[resp]
            iid, race, rl, basis, strat = f'dd.dhds.prev.{t}.{g}', 'all', 'All', 'crude', f'adults {resp}'
            label = f'Adults {resp.replace("65+", "65 and over").replace("-", " to ")} with {TYPE_PHRASE[t]} (CDC DHDS, crude prevalence)'
        elif ind.endswith('by sex'):
            g = resp.lower()
            iid, race, rl, basis, strat = f'dd.dhds.prev.{t}.sex_{g}', 'all', 'All', 'age-adjusted', f'{g} adults'
            label = f'{"Women" if g == "female" else "Men"} 18 and over with {TYPE_PHRASE[t]} (CDC DHDS, age-adjusted prevalence)'
        elif ind.endswith('by veteran status'):
            g = 'veteran' if resp == 'Veteran' else 'non_veteran'
            iid, race, rl, basis, strat = f'dd.dhds.prev.{t}.{g}', 'all', 'All', 'age-adjusted', f'{resp.lower()} adults'
            label = f'{"Veterans" if g == "veteran" else "Non-veterans"} 18 and over with {TYPE_PHRASE[t]} (CDC DHDS, age-adjusted prevalence)'
        else:
            continue
        row = base_row(r, iid, label, 'health', race, rl)
        row['measure_basis'] = basis
        prev_rows.append(row)
        if iid not in meta:
            meta[iid] = dict(label=label, domain='health', subTopic='disability_prevalence', unit='percent_0_100', kind='share', decimals=1, direction='lower_better',
                             comparableAcrossRaces=False,
                             measureType='share',
                             definition=(f'Percent of {strat} (civilian noninstitutionalized, Nebraska) who report {TYPE_PHRASE[t]}, {basis} prevalence, from the CDC Disability and Health Data System '
                                         f'(BRFSS). The source suppresses estimates with a standard error of 30% or more of the estimate or fewer than 50 unweighted respondents.'),
                             source=SRC, vintage='2016-2022', pooled=False, race_basis='nonhispanic_all', race_basis_note=BASIS_NOTE)
    # ---- health block (adults with / without disability)
    used = {}
    for r in raw:
        cat = r['category']
        if cat == 'Disability Estimates' or r['stratificationcategory1'] != 'Disability Status':
            continue
        s2c = r.get('stratificationcategory2')
        if s2c not in (None, 'Race/Ethnicity'):
            continue
        ind, resp = r['indicator'], r['response']
        if resp in ('No',) :
            continue  # complement of Yes
        grp = 'with' if r['stratification1'] == 'Any Disability' else 'without'
        race, rl = 'all', 'All'
        if s2c == 'Race/Ethnicity':
            race = RACE.get(r['stratification2'])
            if race is None: continue
            rl = d.RACE_LABEL[race]
        phrase = re.sub(r'\s+among .*$', '', ind).strip()
        phrase = re.sub(r'\s+in the past (\d+ days|12 months|2 years|year)$', r' in the past \1', phrase)
        who = 'adults with a disability' if grp == 'with' else 'adults without a disability'
        key = slug(phrase, 40) + ('' if resp == 'Yes' else '.' + slug(resp, 20))
        iid = f'dd.dhds.health.{key}.{grp}_disability'
        label = (f'{phrase}, {who} (CDC DHDS)' if resp == 'Yes' else f'{phrase}: {resp}, {who} (CDC DHDS)')
        direction, mtype = direction_for(ind, resp, cat)
        row = base_row(r, iid, label, 'health', race, rl)
        row['measure_basis'] = 'age-adjusted' if r['data_value_type'].startswith('Age') else 'crude'
        # one basis per id: keep age-adjusted when both exist
        used.setdefault(iid, set()).add(row['measure_basis'])
        health_rows.append(row)
        if iid not in meta:
            meta[iid] = dict(label=label, domain='health', subTopic='disability_health_access', unit='percent_0_100', kind='share', decimals=1, direction=direction,
                             comparableAcrossRaces=True, measureType=mtype,
                             definition=(f'{ind} (response: {resp}) among {who} (any of six BRFSS functional disability types) in Nebraska, CDC Disability and Health Data System. '
                                         f'Age-adjusted prevalence where the source publishes it. Source suppression: standard error 30% or more of the estimate, or fewer than 50 unweighted respondents.'),
                             source=SRC, vintage='2016-2022', pooled=False, race_basis='nonhispanic_all', race_basis_note=BASIS_NOTE)
    # keep exactly one basis per id (age-adjusted preferred)
    def keep(rows):
        out, bad = [], 0
        for r in rows:
            if len(used.get(r['indicator_id'], {r['measure_basis']})) > 1 and r['measure_basis'] != 'age-adjusted':
                bad += 1; continue
            out.append(r)
        return out, bad
    health_rows, dropped_crude = keep(health_rows)
    has_race = {r['indicator_id'] for r in prev_rows + health_rows if r['race_group'] != 'all'}
    for iid in meta:
        meta[iid]['comparableAcrossRaces'] = iid in has_race
    for name, rows in (('geo_indicators_disability_dhds_prevalence.json', prev_rows), ('geo_indicators_disability_dhds_health.json', health_rows)):
        # sort for stable output; drop duplicate keys (age-adjusted wins)
        seen = {}
        for r in rows:
            k = (r['indicator_id'], r['geography_id'], r['year'], r['race_group'])
            if k in seen:
                continue
            seen[k] = r
        rows = list(seen.values())
        path, nb = d.write_staged(name, rows)
        print(name, len(rows), nb, 'suppressed', sum(1 for r in rows if r.get('suppressed')))
    d.c.dump_json(os.path.join(d.MANIFEST_DIR, 'disability_dhds_indicator_metadata.json'), meta, indent=1)
    man = {'domain': 'disability_dhds', 'pulled_at': d.pulled_at(), 'source': SRC, 'endpoint': 'https://data.cdc.gov/resource/k62p-6esq.json?locationabbr=NE',
           'script': 'scripts/data-pull/disability/dhds_pull.py', 'ids': len(meta), 'dropped_crude_rows_where_age_adjusted_exists': dropped_crude,
           'files': {}, 'note': 'State-level only (the source publishes no county or sub-state geography). Years 2016-2022.'}
    for name in ('geo_indicators_disability_dhds_prevalence.json', 'geo_indicators_disability_dhds_health.json'):
        rows = json.load(open(os.path.join(d.OUT, name), encoding='utf-8'))
        man['files'][name] = {'rows': len(rows), 'indicator_ids': len({r['indicator_id'] for r in rows}), 'levels': ['state'],
                              'races': sorted({r['race_group'] for r in rows}), 'years': sorted({str(r['year']) for r in rows}),
                              'suppressed_rows': sum(1 for r in rows if r.get('suppressed'))}
    d.c.dump_json(os.path.join(d.MANIFEST_DIR, 'disability_dhds.json'), man, indent=1)
    print('ids', len(meta))


if __name__ == '__main__':
    os.makedirs(os.path.join(d.CACHE, 'out'), exist_ok=True)
    main()
