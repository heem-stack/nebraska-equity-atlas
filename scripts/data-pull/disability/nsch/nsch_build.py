"""Build the staged NSCH Nebraska rows, metadata, manifest, ledger and test fixture from the downloaded topical files.

Run nsch_download.py first. Usage: python nsch_build.py [--refresh]   (--refresh re-reads the .dta files instead of the Nebraska extracts in scratch)
Outputs (all regenerated, nothing else is touched):
  public/data/geo_indicators_disability_nsch_state_single_year_2016_2025.json   single survey years
  public/data/geo_indicators_disability_nsch_state_pooled_2016_2025.json         pooled periods (separate ids, Rule 8b)
  scripts/data-pull/manifests/disability_nsch.json, disability_nsch_indicator_metadata.json
  __tests__/fixtures/disability-nsch-sample.json (<= 40 rows)
  scripts/data-pull/.cache/disability/ledger/nsch.csv (dd_common.append_ledger)
"""
import collections, glob, json, os, sys
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import nsch_lib as L  # noqa: E402
d = L.d
c = d.c

SRC = 'U.S. Census Bureau, National Survey of Children\'s Health (NSCH), public-use topical files; sponsor HRSA Maternal and Child Health Bureau'
TERMS = ('NSCH public-use data files are released by the U.S. Census Bureau for the sponsor, HRSA MCHB, with no data-use agreement or registration; census.gov states the '
         'files are open public-use data. Users must not attempt to identify respondents. Cite: U.S. Census Bureau and HRSA MCHB, National Survey of Children\'s Health, years 2016-2025.')
BASIS_NOTE = ('NSCH constructed race and Hispanic origin (SC_RACE_R + SC_HISPANIC_R, parent-reported, partly imputed by the Census Bureau: see SC_RACE_R_IF / SC_HISPANIC_R_IF). '
              'Hispanic = SC_HISPANIC_R 1 (any race). The other groups are race ALONE among children who are NOT Hispanic: White alone, Black or African American alone, '
              'American Indian or Alaska Native alone, Asian alone, Native Hawaiian and Other Pacific Islander alone, Two or More Races. Groups are mutually exclusive and sum to all children. '
              'SC_RACE_R has no separate Some Other Race category, so no "other" rows exist.')
FIX = os.path.join(d.ROOT, '__tests__', 'fixtures', 'disability-nsch-sample.json')


def existing_labels():
    labs = {}
    reg = json.load(open(os.path.join(d.OUT, 'indicator_registry.json'), encoding='utf-8-sig'))['indicators']
    for k, v in reg.items():
        if k.startswith('dd.nsch.'):
            continue   # our own earlier integration (stat-datawriter merged the first batch): a label may repeat itself
        if v.get('label'):
            labs.setdefault(v['label'].strip().lower(), []).append(k)
    for f in glob.glob(os.path.join(d.MANIFEST_DIR, '*indicator_metadata.json')):
        if f.endswith('disability_nsch_indicator_metadata.json'):
            continue
        for k, v in json.load(open(f, encoding='utf-8-sig')).items():
            lab = (v.get('label') or v.get('indicator') or '').strip().lower()
            if lab:
                labs.setdefault(lab, []).append(os.path.basename(f) + ':' + k)
    return labs


def make_row(m, race, y0, y1, est, pooled):
    iid = f'dd.nsch.{m["key"]}' + (f'.pooled_{y0}_{y1}' if pooled else '')
    label = f'{m["stem"]} (NSCH' + (f', pooled {y0}-{y1})' if pooled else ')')
    row = dict(indicator_id=iid, indicator=label, domain='health', geography_id='31', geography_level='state', geography_name='Nebraska',
               race_group=race, raceth_label=d.RACE_LABEL[race], year=y1, unit='percent', source=f'NSCH-{y0}-{y1}' if pooled else f'NSCH-{y1}')
    if pooled:
        row.update(period=f'{y0}-{y1}', pooled=True)
    st = est['status']
    if st == 'low_n':
        row.update(value=None, suppressed=True, suppression_reason='low_n', sample_n=est['n'], sample_num=est['k'])
    elif st == 'zero_cases':
        row.update(value=None, suppressed=True, suppression_reason='zero_cases_in_sample', sample_n=est['n'], sample_num=0, denominator=int(round(est['wden'])))
    else:
        v = round(100 * est['p'], 2)
        se = 100 * est['se']
        row.update(value=v, se=round(se, 3), moe=round(L.Z90 * se, 2), moe_level=0.9, ci_low=round(100 * est['lo'], 2), ci_high=round(100 * est['hi'], 2),
                   numerator=int(round(est['wnum'])), denominator=int(round(est['wden'])), sample_n=est['n'], sample_num=est['k'], effective_n=round(est['neff'], 1), suppressed=False)
        row['reliability'] = c.reliability(v, row['moe'])
        if est['flags']:
            row['low_reliability'] = True
            row['reliability_reason'] = ';'.join(est['flags'])
    return row


def main():
    refresh = '--refresh' in sys.argv
    if refresh:
        for y in L.YEARS:
            L.load_year(y, refresh=True)
    single, pooled = [], []
    design_log = {}
    lonely_total = 0
    for pooled_flag, spans in ((False, [(y, y) for y in L.YEARS]), (True, L.POOLS)):
        for (y0, y1) in spans:
            df = L.pool_frame(y0, y1) if pooled_flag else L.load_year(y1)
            if not pooled_flag and not (df['FWC'] > 0).all():
                raise SystemExit('non-positive weight')
            des = L.design(df)
            gm = L.groups(df)
            design_log[f'{y0}-{y1}'] = dict(n_children=len(df), n_psu=des[3], n_strata=des[4], weight_sum=round(float(des[0].sum())),
                                           strata={k: int(v) for k, v in df['STRATUM'].value_counts().items()},
                                           race_n={g: int(m.sum()) for g, m in gm.items()})
            for m in L.MEASURES:
                u, yv = m['fn'](df)
                agem = (df['SC_AGE_YEARS'] >= m.get('age_min', 0)).to_numpy()      # 3-17 variants restrict the domain; the design stays the full Nebraska sample
                for race in L.RACE_ORDER:
                    est = L.estimate_cell(des, u, yv, gm[race] & agem)
                    lonely_total += est.get('lonely', 0) if est['status'] == 'ok' else 0
                    (pooled if pooled_flag else single).append(make_row(m, race, y0, y1, est, pooled_flag))
            print('built', y0, y1, flush=True)
    # ---- unique labels
    labs = existing_labels()
    mine = {r['indicator_id']: r['indicator'] for r in single + pooled}
    coll = {i: labs[l.strip().lower()] for i, l in mine.items() if l.strip().lower() in labs}
    if coll:
        print('LABEL COLLISIONS', json.dumps(coll, indent=1)[:2000])
        raise SystemExit(1)
    assert len({l.lower() for l in mine.values()}) == len(mine), 'duplicate labels inside this batch'
    # ---- write
    f1 = 'geo_indicators_disability_nsch_state_single_year_2016_2025.json'
    f2 = 'geo_indicators_disability_nsch_state_pooled_2016_2025.json'
    out = {}
    for name, rows in ((f1, single), (f2, pooled)):
        keys = [(r['indicator_id'], r['race_group'], r['year']) for r in rows]
        assert len(keys) == len(set(keys)), 'duplicate keys'
        out[name] = d.write_staged(name, [d.clean_row(r) for r in rows])
        print(name, len(rows), out[name][1], 'suppressed', sum(1 for r in rows if r.get('suppressed')))
    # ---- metadata
    meta = {}
    for m in L.MEASURES:
        uni = m.get('uni', 'all children')
        for pooled_flag, span in [(False, None)] + [(True, p) for p in L.POOLS]:
            iid = f'dd.nsch.{m["key"]}' + (f'.pooled_{span[0]}_{span[1]}' if pooled_flag else '')
            label = mine[iid]
            years = f'{span[0]}-{span[1]}' if pooled_flag else '2016-2025 (single survey years)'
            defn = (f'{m["stem"]}: percent of Nebraska {uni} aged {m.get("ages", "0 to 17")} with a valid answer. NSCH variable(s): {m["vars"]}. Question: {m["q"]}. ')
            defn += ('Definition: "currently has" = ever told (A) = yes AND currently has (B) = yes; children told no, or told yes but not currently, are in the denominator as no. ' if m['kind'] == 'current' and not m['key'].startswith('cshcn') else '')
            defn += ('Ever-told measure (it counts children who have had the diagnosis, not only those who currently have it). ' if m['kind'] == 'ever' else '')
            defn += ('Item asked of children of every age 0-17 in the public-use file (valid responses above 98 percent at every age); children with a missing answer are excluded from the denominator. ' if not m.get('age_min') else
                     'Restricted to ages 3 to 17 so the value is comparable with HRSA, CDC and KFF headline figures (the file also asks the item for ages 0-2; the all-ages id is the matching dd.nsch id without the _3_17 suffix); children with a missing answer are excluded from the denominator. ')
            defn += ('Expanded definition: screener OR (one or more functional difficulties AND one or more conditions), coded exactly as HRSA Title V Stata code 2016-2025; about 4 points higher than the screener-only id. ' if m['key'] == 'cshcn_expanded' else '')
            defn += (f'Weighted with FWC{" divided by the number of pooled years" if pooled_flag else ""}; variance by Taylor-series linearization (strata = STRATUM, PSU = HHID, single-PSU strata contribute zero). '
                     f'95% interval: Korn-Graubard (Clopper-Pearson with effective sample size); moe is the 90% margin (1.645 x standard error). Suppressed when fewer than 30 sampled children in the group (low_n) or when no sampled child has the attribute (zero_cases_in_sample); '
                     f'flagged low_reliability under NCHS Series 2 No. 175 (effective n below 30, CI width of 30 points or more, or relative CI width above 130 percent when the width is 5 points or more) or fewer than 10 sampled cases. '
                     f'Years: {years}.' + (' Pooled periods are separate series: pooled estimates are not an average of the single-year percentages and the pools do not overlap each other, except the full 2016-2025 pool.' if pooled_flag else ''))
            meta[iid] = dict(label=label, domain='health', subTopic='child_developmental_disability', unit='percent_0_100', kind='share', decimals=1, direction=m['direction'],
                             comparableAcrossRaces=True, measureType='share', definition=defn, source=SRC, vintage=(f'{span[0]}-{span[1]}' if pooled_flag else '2016-2025'),
                             pooled=pooled_flag, race_basis='nonhispanic_all', race_basis_note=BASIS_NOTE)
            if pooled_flag:
                meta[iid]['pool_definition'] = (f'Survey years {span[0]} to {span[1]} stacked; each weight divided by the number of years ({span[1] - span[0] + 1}); strata STRATUM (2A recoded to 2), PSU HHID. '
                                                 f'Prevalence for the period, not the mean of annual prevalences.')
    d.c.dump_json(os.path.join(d.MANIFEST_DIR, 'disability_nsch_indicator_metadata.json'), meta, indent=1)
    allrows = single + pooled
    dl = json.load(open(os.path.join(d.CACHE, 'out', 'nsch_download_log.json')))
    man = {'domain': 'disability_nsch', 'pulled_at': d.pulled_at(), 'source': SRC, 'terms': TERMS,
           'endpoint': 'https://www2.census.gov/programs-surveys/nsch/datasets/<year>/nsch_<year>[e]_topical_Stata.zip (2016-2025; 2023 file is nsch_2023e)',
           'page': 'https://www.census.gov/programs-surveys/nsch/data/datasets.html', 'script': 'scripts/data-pull/disability/nsch/nsch_build.py',
           'years': L.YEARS, 'pools': [f'{a}-{b}' for a, b in L.POOLS], 'ids': len(meta), 'single_year_ids': sum(1 for v in meta.values() if not v['pooled']),
           'design': design_log, 'lonely_psu_strata_in_published_cells': lonely_total,
           'downloads': {y: {k: {kk: vv for kk, vv in v.items() if kk in ('url', 'bytes', 'sha1')} for k, v in e.items() if isinstance(v, dict)} for y, e in dl.items()},
           'pre_2016': 'NSCH 2011/12 and 2007 public-use files not acquired: only on ftp.cdc.gov (robots.txt Disallow: /) and childhealthdata.org (403 / AI-crawler disallow); manual download only, see README',
           'files': {}, 'note': 'State level only: the public-use files carry FIPSST and no county, ZIP or place. Race detail from SC_RACE_R x SC_HISPANIC_R.'}
    for name, rows in ((f1, single), (f2, pooled)):
        man['files'][name] = {'rows': len(rows), 'indicator_ids': len({r['indicator_id'] for r in rows}), 'levels': ['state'], 'races': sorted({r['race_group'] for r in rows}),
                              'years': sorted({str(r['year']) for r in rows}), 'suppressed_rows': sum(1 for r in rows if r.get('suppressed')),
                              'low_reliability_rows': sum(1 for r in rows if r.get('low_reliability')), 'bytes': out[name][1]}
    d.c.dump_json(os.path.join(d.MANIFEST_DIR, 'disability_nsch.json'), man, indent=1)
    # ---- ledger
    led = []
    series_cov = collections.defaultdict(dict)
    for m in L.MEASURES:
        for race in L.RACE_ORDER:
            for tag, rows in (('2016-2025 single years', [r for r in single if r['indicator_id'] == f'dd.nsch.{m["key"]}' and r['race_group'] == race]),
                              *[(f'pooled {a}-{b}', [r for r in pooled if r['indicator_id'] == f'dd.nsch.{m["key"]}.pooled_{a}_{b}' and r['race_group'] == race]) for a, b in L.POOLS]):
                pub = [r for r in rows if not r.get('suppressed')]
                lowrel = sum(1 for r in pub if r.get('low_reliability'))
                status = 'suppressed' if not pub else ('loaded' if len(pub) == len(rows) else 'partially loaded')
                reasons = collections.Counter(r.get('suppression_reason') for r in rows if r.get('suppressed'))
                note = f'{len(pub)} of {len(rows)} cells published' + (f'; {lowrel} flagged low_reliability' if lowrel else '') + ('; suppressed: ' + ', '.join(f'{k} x{v}' for k, v in reasons.items()) if reasons else '')
                if tag.startswith('2016-2025 single'):
                    pys = sorted(r['year'] for r in pub)
                    miss = sorted((r['year'], r['suppression_reason']) for r in rows if r.get('suppressed'))
                    note += (f'; first year {pys[0]}, last year {pys[-1]}' if pys else '; no published year')
                    note += ('; missing years: ' + ', '.join(f'{y} ({why})' for y, why in miss) if miss else '; no missing years 2016-2025')
                    series_cov[f'dd.nsch.{m["key"]}'][race] = dict(first_year=pys[0] if pys else None, last_year=pys[-1] if pys else None, published_years=pys,
                                                                    missing_years={str(y): why for y, why in miss})
                led.append(dict(topic='disability-dd', measure=f'dd.nsch.{m["key"]} ({m["stem"]})', geography_level='state', race_group=race, year_range=tag, status=status,
                                n_cells=len(pub), source='NSCH ' + tag, note=note))
        led.append(dict(topic='disability-dd', measure=f'dd.nsch.{m["key"]} ({m["stem"]})', geography_level='state', race_group='other', year_range='2016-2025', status='not publicly published', n_cells=0,
                        source='NSCH', note='SC_RACE_R has no Some Other Race category (race alone: White, Black, AIAN, Asian, NHPI; plus Two or More Races)'))
        for lv in ('county', 'place', 'zcta', 'tract'):
            led.append(dict(topic='disability-dd', measure=f'dd.nsch.{m["key"]}', geography_level=lv, race_group='all', year_range='2016-2025', status='not publicly published', n_cells=0, source='NSCH',
                            note='Public-use topical files carry FIPSST only (no county, place, ZIP or tract); a metropolitan indicator exists but is not a geography'))
    for m in L.MEASURES:
        for vint, why in (('2011-2012 NSCH', 'nsch_2011_2012_puf.zip is published only on ftp.cdc.gov (robots.txt Disallow: / for every agent) and childhealthdata.org/dataset/download (HTTP 403; robots.txt disallows AI crawlers); needs a manual download by the user. Items exist (CSHCN screener, ASD, ADHD, developmental delay...) but the definitions differ from 2016+ (redesigned survey): must be staged as separate ids, never mixed'),
                          ('2007 NSCH', 'nsch07 files are published only on ftp.cdc.gov (robots.txt Disallow: /) and childhealthdata.org (403); manual download only; 2007 screener and items differ from 2016+, separate ids if ever staged')):
            led.append(dict(topic='disability-dd', measure=f'dd.nsch.{m["key"]} ({m["stem"]})', geography_level='state', race_group='all', year_range=vint, status='restricted', n_cells=0, source=vint, note=why))
    man['series_coverage'] = {k: v for k, v in series_cov.items()}
    d.c.dump_json(os.path.join(d.MANIFEST_DIR, 'disability_nsch.json'), man, indent=1)
    lp = d.append_ledger('nsch', led)
    print('ledger', lp, len(led))
    # ---- fixture (<= 40 rows)
    def pick(pred, n=1):
        return [r for r in allrows if pred(r)][:n]
    fx = []
    fx += pick(lambda r: r['indicator_id'] == 'dd.nsch.cshcn' and r['race_group'] == 'all' and r['year'] in (2016, 2021, 2025), 3)
    fx += pick(lambda r: r['indicator_id'] == 'dd.nsch.asd_current' and r['race_group'] == 'all' and not r.get('pooled'), 10)[:0]
    for iid in ('dd.nsch.asd_current', 'dd.nsch.adhd_current', 'dd.nsch.anxiety_current'):
        fx += pick(lambda r, iid=iid: r['indicator_id'] == iid and r['race_group'] == 'all' and r['year'] in (2022, 2025), 2)
    fx += pick(lambda r: r['indicator_id'] == 'dd.nsch.adhd_current.pooled_2016_2025' and r['race_group'] in ('all', 'white', 'black', 'hispanic', 'asian', 'multiracial'), 6)
    fx += pick(lambda r: r['indicator_id'] == 'dd.nsch.asd_current' and r['race_group'] == 'black' and r.get('suppression_reason') == 'low_n', 2)
    fx += pick(lambda r: r.get('suppression_reason') == 'zero_cases_in_sample' and not r.get('pooled'), 2)
    fx += pick(lambda r: r.get('low_reliability') and not r.get('suppressed') and not r.get('pooled'), 3)
    fx += pick(lambda r: r['indicator_id'] == 'dd.nsch.cshcn_insured.pooled_2023_2025' and r['race_group'] in ('all', 'black'), 2)
    fx += pick(lambda r: r['indicator_id'] == 'dd.nsch.down_syndrome_ever' and r['race_group'] == 'all' and r['year'] in (2017, 2025), 2)
    fx += pick(lambda r: r['indicator_id'] == 'dd.nsch.cshcn.pooled_2016_2019' and r['race_group'] == 'hispanic', 1)
    fx += pick(lambda r: r['indicator_id'] == 'dd.nsch.cshcn_expanded' and r['race_group'] == 'all' and r['year'] in (2022, 2024), 2)
    fx += pick(lambda r: r['indicator_id'] == 'dd.nsch.adhd_current_3_17' and r['race_group'] == 'all' and r['year'] in (2024,), 1)
    fx += pick(lambda r: r['indicator_id'] == 'dd.nsch.adhd_current_3_17.pooled_2023_2025' and r['race_group'] in ('all', 'black'), 2)
    fx += pick(lambda r: r['indicator_id'] == 'dd.nsch.cshcn_expanded.pooled_2016_2025' and r['race_group'] in ('all', 'black'), 2)
    seen, fx2 = set(), []
    for r in fx:
        k = (r['indicator_id'], r['race_group'], r['year'])
        if k not in seen:
            seen.add(k); fx2.append(r)
    os.makedirs(os.path.dirname(FIX), exist_ok=True)
    c.atomic_write_text(FIX, json.dumps(fx2[:40], indent=1))
    print('fixture rows', len(fx2[:40]))
    print('lonely psu strata in published cells:', lonely_total)


if __name__ == '__main__':
    main()
