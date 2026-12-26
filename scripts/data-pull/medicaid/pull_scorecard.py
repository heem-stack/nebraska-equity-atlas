"""Medicaid and CHIP Scorecard (CMS) and Child/Adult Core Set quality measures for Nebraska (state level), from data.medicaid.gov.

Datasets: Scorecard measure_value / measure (production release v3.9.169: ce69c011 / fb0920cb), Core Set measure_value / measure (production release v3.9.97: f3e3687a / d62f5f31).
Scorecard measures staged (annual periods only; monthly measures EE.4, EE.7, EE.8, FS.8 are covered by the CMS monthly files): CD.1, CD.4, CD.6, CD.7, EE.2, EE.6, EE.9,
EX.2, EX.4, EX.5 and the race/ethnicity data-quality assessment DS.3. Every Core Set measure with a Nebraska value is staged (HC.*). Neither product publishes race-stratified
values at state level (the 2025 Core Set stratification is a national, separate data set); the Scorecard publishes demographic splits by age, sex and eligibility group only.
Percent-type values are stored as fractions at the source (0.42) and converted to 0-100; counts and dollars as published; rows with measure_value null are not staged.
Output: public/data/geo_indicators_health_insurance_cms_scorecard_state_2016_2025.json and ..._cms_coreset_state_2021_2025.json (written only here).
"""
import collections
import hashlib
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402
import pull_cms as pc  # noqa: E402

SC_MEASURES = {'CD.1', 'CD.4', 'CD.6', 'CD.7', 'EE.2', 'EE.6', 'EE.9', 'EX.2', 'EX.4', 'EX.5'}
UNIT = {'percent': 'percent', 'countInteger': 'count', 'countFloat': 'count', 'currency': 'usd', 'count': 'count'}


def parts_of(x):
    out = []
    for k in ('strat_tier1_value', 'strat_tier2_value', 'strat_tier3_value', 'group_tier1_value', 'group_tier2_value', 'cat_value'):
        v = (x.get(k) or '').strip()
        if v and v.lower() != 'null':
            out.append(v)
    return out


def build(kind):
    ds_val = {'sc': 'ce69c011', 'cs': 'f3e3687a'}[kind]
    ds_meas = {'sc': 'fb0920cb', 'cs': 'd62f5f31'}[kind]
    prod = {'sc': 'Medicaid and CHIP Scorecard (production release v3.9.169)', 'cs': 'Medicaid and CHIP Child and Adult Core Set (production release v3.9.97)'}[kind]
    src = f'Centers for Medicare & Medicaid Services, data.medicaid.gov, {prod} ({ds_val})'
    rows_in = pc.ne_rows(ds_val, 'state_abbreviation', 'NE')
    meas = {m['id']: m for m in c.mcd_all(pc.dsid(ds_meas))}
    out = []
    seen_ids = {}
    used_lbl = {}
    # pass 1: one series per measure x breakdown x value indicator (the free-text value_type wording changes between releases and must not split a series);
    # only when two different value types share a key and a year is the value type added to the key
    clash = set()
    seen_ky = {}
    for x in rows_in:
        if x['measure_value'] in (None, '', 'null'):
            continue
        k0 = (x['measure_id'], tuple(parts_of(x)), x['value_indicator'])
        ky = (k0, x['data_period'].strip())
        vt0 = (x.get('value_type') or x.get('rate_type_description') or '').strip()
        if ky in seen_ky and seen_ky[ky] != vt0:
            clash.add(k0)
        seen_ky[ky] = vt0
    latest_vt = {}
    for x in sorted(rows_in, key=lambda r: r['data_period']):
        latest_vt[(x['measure_id'], tuple(parts_of(x)), x['value_indicator'])] = (x.get('value_type') or x.get('rate_type_description') or '').strip()
    for x in rows_in:
        mid = x['measure_id']
        if kind == 'sc' and mid not in SC_MEASURES and mid != 'DS.3':
            continue
        v = x['measure_value']
        if v in (None, '', 'null'):
            continue
        per = x['data_period'].strip()
        m = re.match(r'^(?:July )?(\d{4})$', per)
        if not m:
            continue
        yr = int(m.group(1))
        mm = meas.get(mid, {})
        name = (mm.get('display_name') or mid).strip()
        parts = parts_of(x)
        ind = x['value_indicator']
        k0 = (mid, tuple(parts), ind)
        vt = (x.get('value_type') or x.get('rate_type_description') or '').strip() if k0 in clash else latest_vt.get(k0, '')
        if mid == 'DS.3':
            continue
        unit = UNIT.get(ind)
        per_txt = None
        ind_key = ind
        if ind in ('count', 'countFloat') and unit == 'count':
            txt = (x.get('rate_type_description') or '') + ' ' + vt
            m2 = re.search(r'per ([\d,]+)', txt)
            if m2:
                unit, per_txt, ind_key = 'rate', f'per {m2.group(1)} beneficiary months', 'rate'
            elif re.search(r'ratio', txt, re.I):
                unit, ind_key = 'ratio', 'ratio'
        if unit is None:
            continue  # categorical (e.g. 'Low concern', 'Meets Target'): handled as flags, not series
        num, mk = c.parse_num(v)
        if num is None:
            continue
        val = num * 100.0 if ind == 'percent' else num
        if unit == 'percent' and not (-100 <= val <= 100):
            continue  # a share beyond +-100 cannot be a share; negative shares (EX.2: credits and rebates exceed spending) are source values and are kept, the series is flagged signed below
        direction = {'higher': 'higher_better', 'lower': 'lower_better'}.get((x.get('values_direction') or '').strip().lower(), 'neutral')
        if unit != 'percent':
            direction = 'neutral' if unit in ('usd',) or mid in ('EE.6', 'CD.4', 'CD.6', 'CD.7') else direction
        vt_slug = pc.slug(vt)[:40] if vt else ind
        full_key = pc.slug('_'.join([mid] + parts + [vt_slug, ind_key]))
        key = pc.slug(mid + '_' + '_'.join(parts))[:58].strip('_') + '_' + ind_key + '_' + hashlib.md5(full_key.encode()).hexdigest()[:5]
        sid = f'nea_mcd_{kind}_{key}'
        label = f'{name}' + (': ' + ', '.join(parts) if parts else '') + (f' ({vt})' if vt and vt.lower() not in name.lower() and len(vt) < 90 else '')
        full_label = label
        label = c.compact_label(label)  # never clipped: a mid-word cut breaks the picker's parenthesis test
        if sid not in c.META:
            if label.lower() in used_lbl and used_lbl[label.lower()] != sid:
                label = full_label  # the compact form would collide with another series: keep the full wording
            used_lbl[label.lower()] = sid
        if sid not in c.META:
            defn = (f'{name}. ' + (f'Breakdown: {", ".join(parts)}. ' if parts else '') + (f'Value type: {vt}. ' if vt else '')
                    + f'State-reported or CMS-calculated measure published in the {prod}; Nebraska value for {mm.get("data_period_type", "the reporting period")}. '
                    + ('Percentages converted from the source fraction. ' if ind == 'percent' else '') + 'The measure is not stratified by race at the state level.')
            c.reg(sid, label, unit, direction, defn, src, '2016-2025', ('scorecard' if kind == 'sc' else 'quality_core_set'),
                  per=(per_txt or ('percent' if unit == 'percent' else ('dollars' if unit == 'usd' else 'people or events'))),
                  kind=({'percent': 'share', 'count': 'count', 'usd': 'amount', 'rate': 'rate', 'ratio': 'value'}[unit]), decimals=(3 if unit == 'ratio' else (1 if unit == 'rate' else None)))
            seen_ids[sid] = label
        flag = None
        notes = (x.get('notes') or '').strip()
        mq = re.search(r'Overall Data Quality Assessment:\s*([A-Za-z ]+?)(?:;|$)', notes)
        if mq:
            flag = 'taf_dq_' + pc.slug(mq.group(1))
        out.append(c.mkrow(sid, val, yr, source=src, flag=flag, extra={'period': per}))
    # series that carry a negative source value are signed: CMS nets rebates, credits and prior-period adjustments against the year's expenditures
    neg = {r['indicator_id'] for r in out if isinstance(r['value'], (int, float)) and r['value'] < 0}
    for sid in neg:
        c.META[sid]['signed'] = True
        c.META[sid]['definition'] += ' Negative values occur where credits, rebates or prior-period adjustments reported in the year exceed that year\'s expenditures; they are source values, not errors.'
    return out


def dq_race():
    rows_in = pc.ne_rows('ce69c011', 'state_abbreviation', 'NE')
    src = 'Centers for Medicare & Medicaid Services, data.medicaid.gov, Medicaid and CHIP Scorecard measure DS.3 Race and Ethnicity Data Quality in the T-MSIS Analytic Files (ce69c011)'
    sid = c.reg('nea_mcd_dq_race_missing_pct', 'Medicaid and CHIP beneficiaries with missing race and ethnicity (T-MSIS Analytic Files, %)', 'percent', 'lower_better',
                'Percent of Medicaid and CHIP beneficiaries whose race and ethnicity is missing in the CMS T-MSIS Analytic Files (TAF), from the Scorecard data-quality assessment of race and ethnicity. Race-specific Medicaid statistics for the state are only as complete as this field; the concern level (low, medium, high) is carried in quality_flag.',
                src, '2024', 'dq_race_ethnicity', per='percent of beneficiaries', kind='share')
    out = []
    for x in rows_in:
        if x['measure_id'] == 'DS.3' and x['measure_value'] not in ('null', ''):
            notes = x.get('notes', '')
            mm = re.search(r'Missing Race/Ethnicity Values in TAF:\s*([\d.]+)%', notes)
            cat = re.search(r'Number of Categories with Difference Between TAF and ACS > 10%:\s*(\d+)', notes)
            if mm:
                out.append(c.mkrow(sid, float(mm.group(1)), x['data_period'], source=src, flag='dq_race_' + pc.slug(x['measure_value']),
                                   extra={'categories_differing_from_acs_over_10pct': int(cat.group(1)) if cat else None, 'dq_assessment': x['measure_value']}))
    return out


def write(name, rows):
    seen, keep = set(), []
    for r in rows:
        k = (r['indicator_id'], r['geography_id'], r['year'], r['race_group'])
        if k in seen:
            continue
        seen.add(k)
        keep.append(r)
    c.atomic_write_text(os.path.join(c.OUT, name), json.dumps(keep, separators=(',', ':'), ensure_ascii=False))
    print('wrote', name, len(keep), 'ids', len({r['indicator_id'] for r in keep}))
    return keep


def main():
    sc = build('sc') + dq_race()
    write('geo_indicators_health_insurance_cms_scorecard_state_2016_2025.json', sc)
    cs = build('cs')
    write('geo_indicators_health_insurance_cms_coreset_state_2021_2025.json', cs)
    c.dump_json(os.path.join(c.STAGE, 'cms_scorecard_meta.json'), c.META, indent=1)


if __name__ == '__main__':
    main()
