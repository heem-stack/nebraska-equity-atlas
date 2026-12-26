"""Medicaid and CHIP Child and Adult Core Set state performance, federal fiscal years 2014-2020 (data.medicaid.gov yearly datasets '<year> Child and Adult Health Care Quality Measures').

These yearly files are the older release of the Core Set data (state_rate per measure, with the number of states reporting); 2021-2025 come from the Core Set production release (pull_scorecard.py).
Value = state_rate as published (percent, rate per 1,000 beneficiary months, or ratio, decided from the rate definition text). One series = measure abbreviation x population x rate definition;
methodology (administrative / hybrid / survey) goes to quality_flag. Rows where Nebraska did not report are absent (the source has no Nebraska row), never zero.
Output: public/data/geo_indicators_health_insurance_cms_quality_history_state_2014_2020.json (written only here).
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

LONG_LABEL = 200  # a whole label longer than this gets the curated short form (below); the full wording is always in the definition


def _ages(rd):
    m = re.search(r'(Ages? [\w\- ]+?)$', rd.strip())
    return m.group(1) if m else None


def short_form(abbr, mn, rd):
    """Short whole-word reader label for the longest Core Set measures, built from the measure's own wording. None when no rule applies."""
    a = _ages(rd)
    d = re.search(r'Within (\d+) Days', rd, re.I)
    d = d.group(1) if d else None
    selfharm = ' or intentional self-harm' if 'self-harm' in rd.lower() else ''
    if abbr == 'MMA-CH' and a:
        return f'Asthma medication management ({abbr}): dispensed and stayed on medication 75% or more of the treatment period, {a}'
    if abbr == 'WCC-CH' and a and 'Body Mass Index Percentile' in rd:
        return f'Weight assessment and counseling for children and adolescents ({abbr}): BMI percentile documented, {a}'
    if abbr in ('FUH-AD', 'FUH-CH') and d and a:
        return f'Follow-up after hospitalization for mental illness{selfharm} ({abbr}): visit within {d} days of discharge, {a}'
    if abbr in ('FUA/FUM-AD', 'FUA-AD', 'FUM-AD') and d and a:
        subj = ('mental illness' if 'Visits for Mental Illness' in rd else 'alcohol and other drug use') + selfharm
        return f'Follow-up after emergency department visit for {subj} ({abbr}): visit within {d} days, {a}'
    if abbr == 'SAA-AD' and a:
        return f'Adherence to antipsychotic medication for schizophrenia{" or schizoaffective disorder" if "Schizoaffective" in rd else ""} ({abbr}): 80% or more of the treatment period, {a}'
    if abbr == 'SEAL-CH' and a:
        return f'Dental sealants for children at elevated caries risk ({abbr}): sealant on a permanent first molar, {a}'
    if abbr == 'PDENT-CH' and a and '90 Continuous Days' in rd:
        return f'Preventive dental services, enrolled 90 or more continuous days ({abbr}): {a}'
    if abbr == 'OHD-AD' and a:
        return f'High-dosage opioid use in adults without cancer ({abbr}): 90 or more morphine milligram equivalents over 90 or more days, {"two or more prescription claims" if "Claims" in rd else "prescriptions received"}, {a}'
    if abbr == 'NCIDDS-AD':
        return f'National Core Indicators survey ({abbr}): people who make choices about their {"life decisions" if "life decisions" in rd else "everyday lives"}'
    return None


SRC = 'Centers for Medicare & Medicaid Services, data.medicaid.gov, Child and Adult Health Care Quality Measures (state_rate)'


def main():
    items = c.http_json(f'{c.MCD}/api/1/metastore/schemas/dataset/items?show-reference-ids=false')
    ds = {}
    for x in items:
        m = re.match(r'^(\d{4}) Child and Adult Health Care Quality Measures', x['title'])
        if m and 2014 <= int(m.group(1)) <= 2020:
            ds[int(m.group(1))] = x['identifier']
    rows, audit, pending = [], {}, collections.OrderedDict()
    for yr in sorted(ds):
        data = [x for x in c.mcd_all(ds[yr]) if x['state'].strip() == 'Nebraska']
        audit[yr] = len(data)
        for x in data:
            abbr = x['measure_abbreviation'].strip()
            rd = re.sub(r'\s+', ' ', (x.get('rate_definition') or x.get('measure_description') or x['measure_name'])).strip()
            pop = x['population'].strip()
            v, mk = c.parse_num(x['state_rate'])
            if v is None:
                continue
            low = rd.lower()
            if low.startswith('percentage') or low.startswith('percent '):
                unit, per, kind = 'percent', 'percent', 'share'
            elif re.search(r'per ([\d,]+)', low):
                unit, per, kind = 'rate', 'per ' + re.search(r'per ([\d,]+)', low).group(1) + ' beneficiary months or events', 'rate'
            elif 'ratio' in low:
                unit, per, kind = 'ratio', 'ratio', 'value'
            elif low.startswith('number'):
                unit, per, kind = 'count', 'people or events', 'count'
            else:
                unit, per, kind = 'percent', 'percent', 'share'  # e.g. documentation rates whose definition omits the word percentage
            if unit == 'percent' and not (0 <= v <= 100):
                continue
            direction = 'higher_better' if 'higher rates are better' in (x.get('measure_type') or '').lower() else ('lower_better' if 'lower rates are better' in (x.get('measure_type') or '').lower() else 'neutral')
            h = hashlib.md5((abbr + '|' + pop + '|' + low).encode()).hexdigest()[:6]
            sid = f'nea_mcd_cqh_{pc.slug(abbr)}_{h}'
            if sid not in pending:
                pending[sid] = dict(mn=re.sub(r'\s+', ' ', x['measure_name']).strip(), abbr=abbr, rd=rd, pop=pop, unit=unit, per=per, kind=kind, direction=direction,
                                    defn=f'{rd}. Population: {pop}. State-reported Core Set measure (federal fiscal years 2014-2020 release); the state chooses administrative, hybrid or survey methodology (carried in quality_flag), so rates are comparable across years only for the same methodology and population. Not stratified by race.')
            rows.append(lambda sid=sid, v=v, x=x, yr=yr: c.mkrow(sid, v, int(x['ffy']), source=SRC + f' ({yr} file)', flag='methodology_' + pc.slug(x.get('methodology') or 'unspecified'),
                                extra={'number_of_states_reporting': c.parse_num(x.get('number_of_states_reporting'))[0], 'source_notes': (x.get('notes') or '').strip()[:200] or None}))
    # labels: the whole measure wording, never clipped (a mid-text cut broke the picker's parenthesis test); the longest ones get a curated short form below
    # (LONG_SHORT); the full rate definition is always in the definition text. Repeats get a "(variant n)" suffix as before.
    labels, seen_lbl = {}, collections.Counter()
    for sid, d in pending.items():
        lab = f"{d['mn']} ({d['abbr']}): {d['rd']}" + ('' if d['pop'] == 'Medicaid & CHIP' else f" [{d['pop']}]")
        lab = c.compact_label(lab)
        if len(lab) > LONG_LABEL:
            sf = short_form(d['abbr'], d['mn'], d['rd'])
            if sf:
                lab = sf + ('' if d['pop'] == 'Medicaid & CHIP' else f" [{d['pop']}]")
        seen_lbl[lab.lower()] += 1
        labels[sid] = lab if seen_lbl[lab.lower()] == 1 else f'{lab} (variant {seen_lbl[lab.lower()]})'
    for sid, d in pending.items():
        c.reg(sid, labels[sid], d['unit'], d['direction'], d['defn'], SRC, '2014-2020', 'quality_core_set', per=d['per'], kind=d['kind'], decimals=(3 if d['unit'] == 'ratio' else 1), geo_note=None)
    rows = [f() for f in rows]  # rows are built after registration (mkrow reads the registered label)
    seen, keep = set(), []
    for r in rows:
        k = (r['indicator_id'], r['year'])
        if k in seen:
            continue
        seen.add(k)
        keep.append(r)
    c.atomic_write_text(os.path.join(c.OUT, 'geo_indicators_health_insurance_cms_quality_history_state_2014_2020.json'), json.dumps(keep, separators=(',', ':'), ensure_ascii=False))
    c.dump_json(os.path.join(c.STAGE, 'cqh_meta.json'), c.META, indent=1)
    c.dump_json(os.path.join(c.STAGE, 'cqh_audit.json'), audit)
    print('rows', len(keep), 'ids', len({r['indicator_id'] for r in keep}), 'dropped dup', len(rows) - len(keep), 'NE rows per year', audit)


if __name__ == '__main__':
    main()
