"""CDC U.S. Cancer Statistics: stage at diagnosis for Nebraska (state level) -> staged rows.

PAYLOAD  Stage_byState_Data_byCancerSiteID_<s> (all states; Nebraska = GeoLocationID 28). One row per
         site x race x sex x age group x stage x RateTypeID; fields value (percent of new cases), count, Suppression (540 / 541).
         RateTypeID 4 = percent of STAGED cases (unstaged excluded); RateTypeID 5 = percent of all cases including unstaged.
GEOGRAPHY  State only: USCS publishes stage at diagnosis by state, race, sex and age, never by county.
PERIOD   2019-2023, CONFIRMED BY THE SOURCE: the Data Visualizations tool (gis.cdc.gov/Cancer/USCS, Explore > Stage at Diagnosis, colorectal, United
         States, read 2026-12-24 in Chrome) titles the chart 'Stage Distribution (%) of New Cancer Cases, 2019-2023'; the technical notes index
         (cdc.gov/united-states-cancer-statistics/technical-notes/index.html) gives the release as diagnoses 1999-2023. The payload itself carries
         no year. The earlier reconciliation (staged counts = 99.2% female breast, 99.0% prostate, 96.3% lung, 97.7% colorectal of the 2019-2023
         incidence counts; shifted windows fail) agrees. Recorded as `year_basis: source_chart_title`.
STAGES   Localized, Regional, Distant, Unstaged (+ Regional/Distant combined for brain/CNS where the source does not split them).
DERIVED  late_stage_pct = (regional + distant, or regional/distant) / (localized + regional + distant) x 100 from the published COUNTS;
         numerator / denominator carried; suppressed when any component count is suppressed (source suppression is < 16 cases).
"""
import collections, json, os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _uscs_http as h
import build_uscs as b

PERIOD = '2019-2023'
YEAR_BASIS = 'source_chart_title'  # CDC USCS Stage at Diagnosis chart title, read 2026-12-24 (was inferred before)
STAGE_SLUG = {4: 'localized', 3: 'regional', 5: 'distant', 2: 'unstaged', 6: 'regional_distant', 1: 'in_situ'}
STAGE_NAME = {4: 'localized stage', 3: 'regional stage', 5: 'distant stage', 2: 'unstaged', 6: 'regional or distant stage', 1: 'in situ'}
AGE = {23: ('', 'all ages'), 25: ('_under65', 'under 65'), 28: ('_65plus', '65 and over'), 24: ('_under45', 'under 45'), 26: ('_45_54', '45-54'),
       27: ('_55_64', '55-64'), 29: ('_65_74', '65-74'), 30: ('_75plus', '75 and over')}
SEXES_ALL = (1, 2, 3)
REG = {}
NO_STAGE = {12: 'API returns HTTP 500 (hematologic cancers are not staged)', 29: 'API returns an empty payload'}


def sid(kind, site, sub, sex, age, stage=None):
    slug = b.SITE_SLUG[site] + (('_' + b.SUBTYPE[sub][0]) if sub else '')
    sx = '' if site in b.FEMALE_ONLY | b.MALE_ONLY else b.SEX_SUFFIX[sex]
    if stage is None:
        return f'cancer.late_stage_pct.{slug}{sx}{AGE[age][0]}'
    return f'cancer.stage_{STAGE_SLUG[stage]}_pct.{slug}{sx}{AGE[age][0]}'


def lab(site, sub, sex, age, stage=None):
    nm = (b.SUBTYPE[sub][1] if sub else b.SITE_NAME[site]) + ' cancer'
    sx = '' if sex == 1 or site in b.FEMALE_ONLY | b.MALE_ONLY else f', {b.SEX_LABEL[sex]}'
    ag = '' if age == 23 else f', age {AGE[age][1]}'
    if stage is None:
        return f'{nm}: share of staged cases diagnosed at regional or distant stage{sx}{ag}'
    if stage == 2:
        return f'{nm}: share of all cases with stage unknown{sx}{ag}'
    return f'{nm}: share of staged cases diagnosed at {STAGE_NAME[stage]}{sx}{ag}'


def mk(site, sub, sex, age, stage, geo_race, value, num, den, sup_flag, race_id):
    rg, rl = b.RACE_INC[race_id]
    iid = sid('s', site, sub, sex, age, stage)
    REG[iid] = (site, sub, sex, age, stage)
    row = {'indicator_id': iid, 'indicator': lab(site, sub, sex, age, stage), 'domain': 'health', 'geography_id': '31', 'geography_level': 'state',
           'geography_name': 'Nebraska', 'race_group': rg, 'raceth_label': rl, 'sex': b.SEX_FIELD[sex], 'measure': 'percent', 'unit': 'percent',
           'year': PERIOD, 'year_basis': YEAR_BASIS, 'source': 'CDC-USCS-STAGE'}
    if race_id == 13:
        row['race_note'] = b.RACE_NOTE_API
    if value is None:
        row.update({'value': None, 'suppressed': True, 'suppression_reason': 'low_n', 'suppression_flag': sup_flag})
    else:
        row.update({'value': value, 'suppressed': False, 'suppression_flag': 540, 'numerator': num, 'denominator': den})
    return row


def main():
    sites = [x['val'] for x in h.get('Selectors_CancerSites')['Selectors_CancerSites'] if x['val'] != 1]
    pub, sup, notes = [], [], collections.Counter()
    seen = set()
    for s in sites:
        if s in NO_STAGE:  # live probe 2026-12-23: HTTP 500 (leukemia has no stage) / empty payload (testis); not retried on every run
            notes[f'no_stage_payload_site_{s}_{b.SITE_NAME[s]}: {NO_STAGE[s]}'] += 1
            continue
        try:
            st = h.get(f'Stage_byState_Data_byCancerSiteID_{s}')[f'Stage_byState_Data_byCancerSiteID_{s}']
        except (RuntimeError, KeyError):
            notes[f'no_stage_payload_site_{s}_{b.SITE_NAME[s]}'] += 1
            continue
        ne = [x for x in st if x['GeoLocationID'] == b.NE]
        grp = collections.defaultdict(dict)
        for x in ne:
            if x['RaceID'] not in b.RACE_INC:
                continue
            sx = x['SexID']
            if (s in b.FEMALE_ONLY or s in b.MALE_ONLY) and sx == 1:
                continue
            grp[(x.get('CancerSubTypeID'), sx, x['AgeID'], x['RaceID'], x['RateTypeID'])][x['StageID']] = x
        for (sub, sx, age, race, rt), stages in grp.items():
            if age not in AGE:
                continue
            counts = {k: v['count'] for k, v in stages.items() if v['Suppression'] == 540}
            # stage percent rows: percent of staged (RateTypeID 4) for loc/reg/dist; percent of all incl. unstaged (RateTypeID 5) for unstaged
            for k, v in stages.items():
                if (k == 2 and rt != 5) or (k != 2 and rt != 4):
                    continue
                if sub is not None and age != 23:
                    continue
                if age != 23:
                    continue  # per-stage percentages only for all ages; age bands carry the derived late-stage share
                key = (sid('s', s, sub, sx, age, k), race)
                if key in seen:
                    raise SystemExit(f'dup {key}')
                seen.add(key)
                if v['Suppression'] == 540:
                    # denominator = all cases in the source's percentage base: staged cases incl. in situ where the site has it (RateTypeID 4),
                    # plus unstaged for RateTypeID 5. None when any member count is suppressed (the base is then unknown).
                    base = (1, 2, 3, 4, 5, 6) if k == 2 else (1, 3, 4, 5, 6)
                    members = [kk for kk in stages if kk in base]
                    den = sum(counts[kk] for kk in members) if all(kk in counts for kk in members) else None
                    pub.append(mk(s, sub, sx, age, k, None, v['value'], v['count'], den, 540, race))
                else:
                    sup.append(mk(s, sub, sx, age, k, None, None, None, None, v['Suppression'], race))
            # derived late-stage share from counts (RateTypeID 4 group holds exactly localized/regional/distant counts)
            if rt == 4:
                late_keys = [k for k in stages if k in (3, 5, 6)]
                loc = stages.get(4)
                if not late_keys or loc is None:
                    continue
                comps = [stages[k] for k in late_keys] + [loc]
                key = (sid('s', s, sub, sx, age, None), race)
                if key in seen:
                    raise SystemExit(f'dup {key}')
                seen.add(key)
                if all(c['Suppression'] == 540 for c in comps):
                    num = sum(stages[k]['count'] for k in late_keys)
                    den = num + loc['count']
                    pub.append(mk(s, sub, sx, age, None, None, round(100.0 * num / den, 1), num, den, 540, race))
                else:
                    sup.append(mk(s, sub, sx, age, None, None, None, None, None, max(c['Suppression'] for c in comps), race))
    return pub, sup, notes


def metadata(published_ids=None):
    md = {}
    for iid, (site, sub, sx, age, stage) in REG.items():
        if published_ids is not None and iid not in published_ids:
            continue  # ids whose every cell is source-suppressed carry no published row: no metadata (the suppressed file still lists them)
        nm = (b.SUBTYPE[sub][1] if sub else b.SITE_NAME[site]) + ' cancer'
        late = stage is None
        md[iid] = {'label': lab(site, sub, sx, age, stage), 'domain': 'health', 'subTopic': 'cancer', 'unit': 'percent (0-100)', 'kind': 'share', 'decimals': 1,
                   'direction': 'lower_better' if (late or stage in (5, 3, 6, 2)) else 'higher_better', 'comparableAcrossRaces': True, 'measureType': 'share',
                   'definition': ('Share of staged ' + nm + ' cases diagnosed at regional or distant stage (percent of cases with a known stage: localized + regional + distant). '
                                  if late else
                                  (f'Percent of all {nm} cases whose stage at diagnosis is unknown (unstaged). ' if stage == 2 else
                                   f'Percent of staged {nm} cases diagnosed at {STAGE_NAME[stage]} (SEER summary stage; percent of cases with a known stage). ')) +
                                 'Nebraska residents, all ages' + ('' if age == 23 else f', age {AGE[age][1]}') +
                                 ', diagnosis years 2019-2023 (the period shown in the title of the CDC Stage at Diagnosis chart). '
                                 'Source: CDC U.S. Cancer Statistics (NPCR + SEER). Cells with fewer than 16 cases are suppressed.',
                   'source': 'CDC U.S. Cancer Statistics Data Visualizations, Stage at Diagnosis (gis.cdc.gov/Cancer/USCS); NPCR + SEER cancer registries',
                   'vintage': '2019-2023', 'pooled': True, 'pool_definition': '5-year pool of diagnoses 2019-2023 (period as titled by the source chart)',
                   'precision_basis': 'counts',
                   'precision_note': 'Each published row carries numerator = cases at this stage and denominator = cases in the percentage base (sum of the source counts over the stages in the base); interval = Wilson on numerator / denominator. Where the source withholds a sibling stage count (suppression code above 540) the denominator is not published: the row carries the numerator only and has no interval.',
                   'race_basis': 'nonhispanic_all',
                   'race_basis_note': 'Single-race groups are non-Hispanic; Hispanic is any race. "Asian" is Asian and Pacific Islander combined.'}
    return md


if __name__ == '__main__':
    pub, sup, notes = main()
    out = {}
    for fn, rows in (('geo_indicators_cancer_uscs_stage.json', pub), ('geo_indicators_cancer_uscs_stage_suppressed.json', sup)):
        st = b.write(fn, rows)
        out[fn] = {'rows': len(rows), 'indicator_ids': len({r['indicator_id'] for r in rows}), 'status': st}
        print(fn, out[fn])
    md = metadata({r['indicator_id'] for r in pub})
    json.dump(md, open(os.path.join(b.MAN, 'cancer_stage_indicator_metadata.json'), 'w', encoding='utf-8'), indent=1, ensure_ascii=False)
    json.dump({'domain': 'cancer_stage', 'files': out, 'indicators': len(md), 'notes': dict(notes), 'period': PERIOD + ' (source chart title, see build_stage.py)'},
              open(os.path.join(b.MAN, 'cancer_stage.json'), 'w', encoding='utf-8'), indent=1)
    print('indicators', len(md), dict(notes))
