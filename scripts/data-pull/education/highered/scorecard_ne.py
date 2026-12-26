"""College Scorecard (bulk MERGED institution files, Nebraska extract) -> new nea_edu_scorecard_* series.
Input: C:\\Users\\meeha\\gate-scratch\\source-cache\\scorecard\\ne_extract\\MERGED<yyyy>_<yy>_PP_NE.csv (made by scorecard_extract_ne.py from the open bulk zip
https://ed-public-download.scorecard.network/downloads/College_Scorecard_Raw_Data_11022026.zip).
Year convention: START year of the MERGED vintage (MERGED2022_23 -> 2022, period 2022-23), identical to the existing nea_edu_scorecard_* files.
Scope: measures NOT already staged (the existing ids cover completion by race, average net price, median debt of completers, earnings 6 and 10 years):
  earnings 6/8/10 yrs by family income / dependency / gender, debt of all borrowers by student cut, repayment rate by cut, cohort default rate, net price by income band,
  cost of attendance, Pell and federal-loan shares, first-generation share.
Institution level (entity files) for every measure; rates with a published count are ALSO pooled from counts to county / place / ZIP / state.
Medians (earnings, debt, net price, cost) cannot be pooled and stay institution-level.
Suppression: value 'PrivacySuppressed' (source) -> suppressed with the source flag; 'NA' -> no row (not published); rates with denominator under 100 -> low_n.
Completion by race (C150_4_<race>, C150_L4_<race>) is the SAME NCES IPEDS Graduation Rates data already staged (see ipeds_ne.py grad_rate_150_all) and is used only as a cross-check.
Usage: python -I scorecard_ne.py
"""
import sys, os, csv, glob, json, collections
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ipeds_ne as B
from ipeds_ne import MEAS, C, reg, put, Stage
csv.field_size_limit(10**9)
SCDIR = r'C:\Users\meeha\gate-scratch\source-cache\scorecard\ne_extract'
SRC_SC = 'US Dept of Education College Scorecard bulk data (MERGED institution files)'
B.SRC = SRC_SC

INC = [('inc1', 'INC1', 'LO_INC', 'family income $0 to $30,000'), ('inc2', 'INC2', 'MD_INC', 'family income $30,001 to $75,000'), ('inc3', 'INC3', 'HI_INC', 'family income above $75,000')]
CUT_E = [('inc1', 'INC1', 'family income $0 to $30,000'), ('inc2', 'INC2', 'family income $30,001 to $75,000'), ('inc3', 'INC3', 'family income above $75,000'),
         ('dependent', 'INDEP0', 'dependent students'), ('independent', 'INDEP1', 'independent students'), ('female', 'MALE0', 'female students'), ('male', 'MALE1', 'male students')]
CUT_D = [('lo_inc', 'LO_INC', 'family income $0 to $30,000'), ('md_inc', 'MD_INC', 'family income $30,001 to $75,000'), ('hi_inc', 'HI_INC', 'family income above $75,000'),
         ('dependent', 'DEP', 'dependent students'), ('independent', 'IND', 'independent students'), ('pell', 'PELL', 'Pell Grant recipients'), ('nopell', 'NOPELL', 'students without a Pell Grant'),
         ('female', 'FEMALE', 'female students'), ('male', 'MALE', 'male students'), ('firstgen', 'FIRSTGEN', 'first-generation students'), ('notfirstgen', 'NOTFIRSTGEN', 'students who are not first-generation')]
META = dict(source=SRC_SC, race_basis='Not published by race: Scorecard publishes these measures overall and by student cut (income, dependency, gender, Pell, first-generation), not by race. race_group is all.')

def specs():
    """list of dicts: id, col, ncol, kind(median|rate), label, definition, unit, cut"""
    out = []
    for h, hz in ((6, 'P6'), (8, 'P8'), (10, 'P10')):
        if h == 8:
            out.append(dict(id='nea_edu_scorecard_median_earnings_8yr_usd', col='MD_EARN_WNE_P8', ncol='COUNT_WNE_P8', kind='median', unit='usd', label='Median earnings 8 years after entry, working students not enrolled (institution level, College Scorecard)',
                            definition='Median annual earnings (2023 dollars as published in each vintage) of former students who were working and not enrolled 8 years after entry (Scorecard MD_EARN_WNE_P8); the count of students in the earnings cohort is carried as denominator. Institution level only: medians cannot be pooled.'))
        for k, code, lbl in CUT_E:
            out.append(dict(id=f'nea_edu_scorecard_median_earnings_{h}yr_{k}_usd', col=f'MD_EARN_WNE_{code}_{hz}', ncol=f'COUNT_WNE_{code}_{hz}', kind='median', unit='usd',
                            label=f'Median earnings {h} years after entry, {lbl} (institution level, College Scorecard)',
                            definition=f'Median annual earnings of former students ({lbl}) who were working and not enrolled {h} years after entry (Scorecard MD_EARN_WNE_{code}_{hz}); cohort count carried as denominator. Institution level only.'))
    out.append(dict(id='nea_edu_scorecard_median_debt_all_borrowers_usd', col='DEBT_MDN', ncol='DEBT_N', kind='median', unit='usd', label='Median federal student loan debt at exit, all borrowers (institution level, College Scorecard)',
                    definition='Median cumulative federal loan debt of students who borrowed, at the time they left the institution (Scorecard DEBT_MDN), completers and non-completers together; count of borrowers carried as denominator. Institution level only. The completers-only median is the existing id nea_edu_scorecard_median_debt_completers_usd.'))
    out.append(dict(id='nea_edu_scorecard_median_debt_withdrawn_usd', col='WDRAW_DEBT_MDN', ncol='WDRAW_DEBT_N', kind='median', unit='usd', label='Median federal student loan debt at exit, borrowers who withdrew (institution level, College Scorecard)',
                    definition='Median cumulative federal loan debt of borrowers who withdrew without completing (Scorecard WDRAW_DEBT_MDN); count carried as denominator. Institution level only.'))
    for k, code, lbl in CUT_D:
        out.append(dict(id=f'nea_edu_scorecard_median_debt_{k}_usd', col=f'{code}_DEBT_MDN', ncol=f'{code}_DEBT_N', kind='median', unit='usd', label=f'Median federal student loan debt at exit, {lbl} (institution level, College Scorecard)',
                        definition=f'Median cumulative federal loan debt at exit of borrowers who are {lbl} (Scorecard {code}_DEBT_MDN); count carried as denominator. Institution level only.'))
    out.append(dict(id='nea_edu_scorecard_repayment_rate_3yr_pct', col='RPY_3YR_RT', ncol='RPY_3YR_N', kind='rate', unit='percent_0_100', label='Share of borrowers not in default and paying down principal 3 years after entry to repayment (College Scorecard)',
                    definition='Share of federal student loan borrowers in the repayment cohort who were making progress paying down loan principal (balance below the original) 3 years after entering repayment (Scorecard RPY_3YR_RT; numerator derived as round(rate x RPY_3YR_N)). Published only in vintages 2009_10 to 2016_17. Pooled from counts across institutions located in the unit.'))
    for k, code, lbl in CUT_D:
        out.append(dict(id=f'nea_edu_scorecard_repayment_rate_3yr_{k}_pct', col=f'{code}_RPY_3YR_RT', ncol=f'{code}_RPY_3YR_N', kind='rate', unit='percent_0_100',
                        label=f'Share of borrowers paying down principal 3 years after entry to repayment, {lbl} (College Scorecard)',
                        definition=f'Share of federal loan borrowers who are {lbl} and were paying down loan principal 3 years after entering repayment (Scorecard {code}_RPY_3YR_RT; numerator derived as round(rate x count)). Vintages 2009_10 to 2016_17 only. Pooled from counts.'))
    out.append(dict(id='nea_edu_scorecard_cohort_default_rate_3yr_pct', col='CDR3', ncol='CDR3_DENOM', kind='rate', unit='percent_0_100', direction='lower_better',
                    label='Three-year cohort default rate on federal student loans (College Scorecard)',
                    definition='Share of borrowers whose federal loans entered repayment in a fiscal year and who defaulted within three years (Scorecard CDR3 over CDR3_DENOM; numerator derived as round(rate x denominator)). Pooled from counts across institutions located in the unit. From vintage 2022_23 every Nebraska institution publishes exactly 0.0 (no defaults were recorded during the federal student loan payment pause); those rows are staged as suppressed with reason federal_payment_pause_zero_rate.'))
    for i, nm in enumerate(['$0 to $30,000', '$30,001 to $48,000', '$48,001 to $75,000', '$75,001 to $110,000', 'above $110,000'], start=1):
        out.append(dict(id=f'nea_edu_scorecard_net_price_income_band{i}_usd', col=f'NPT4{i}', kind='median', unit='usd', own=True, label=f'Average net price for students with family income {nm} (institution level, College Scorecard)',
                        definition=f'Average annual net price (cost of attendance minus grant and scholarship aid) for Title IV aided, degree-seeking undergraduates with family income {nm} (Scorecard NPT4{i}_PUB / _PRIV / _PROG / _OTHER by institution ownership). Institution level only.'))
    out.append(dict(id='nea_edu_scorecard_cost_of_attendance_usd', col='COSTT4_A', kind='median', unit='usd', label='Average annual cost of attendance, academic-year institutions (institution level, College Scorecard)',
                    definition='Average annual total cost of attendance (tuition, fees, books, room and board, other expenses) for academic-year institutions (Scorecard COSTT4_A). Institution level only.'))
    out.append(dict(id='nea_edu_scorecard_pell_share_undergrads_pct', col='PCTPELL', kind='share', unit='percent_0_100', label='Share of undergraduates receiving a Pell Grant (institution level, College Scorecard)',
                    definition='Share of undergraduate students receiving a federal Pell Grant (Scorecard PCTPELL). Institution level only (no published count).'))
    out.append(dict(id='nea_edu_scorecard_federal_loan_share_undergrads_pct', col='PCTFLOAN', kind='share', unit='percent_0_100', label='Share of undergraduates receiving a federal student loan (institution level, College Scorecard)',
                    definition='Share of undergraduate students receiving a federal student loan (Scorecard PCTFLOAN). Institution level only.'))
    out.append(dict(id='nea_edu_scorecard_first_generation_share_pct', col='FIRST_GEN', kind='share', unit='percent_0_100', label='Share of students who are first-generation college students (institution level, College Scorecard)',
                    definition='Share of students whose parents did not attend college (Scorecard FIRST_GEN). Published only in vintages 2009_10 to 2016_17. Institution level only.'))
    return out

def val(d, col):
    v = d.get(col)
    if v is None:
        return None, None
    v = v.strip()
    if v in ('', 'NA', 'NULL'):
        return None, None
    if v.lower().startswith('privacy'):
        return None, 'PrivacySuppressed'
    try:
        return float(v), None
    except ValueError:
        return None, None

SUPPRESSED_ENTITY = []
PSEUDO = set()   # Scorecard institutions without an IPEDS unitid
PUBRATE = {}   # (mid, year, unitid) -> published rate x 100 (entity rows keep the value exactly as published; the numerator is derived)   # (mid, year, unit, flag)

def main():
    sp = specs()
    for s in sp:
        rate = s['kind'] in ('rate', 'share')
        reg(s['id'], label=s['label'], unit=s['unit'], kind='percent' if rate else 'currency', decimals=1 if rate else 0, direction=s.get('direction', 'higher_better' if 'earnings' in s['id'] or 'repayment' in s['id'] else 'lower_better' if any(t in s['id'] for t in ('debt', 'net_price', 'cost_of', 'default')) else 'neutral'),
            cmp=True, definition=s['definition'], vintage='College Scorecard institution-level data MERGED<year>_<yy>_PP (' + s['col'] + ')', period_kind='fall', **{'sc_kind': s['kind']})
    with Stage('read scorecard NE vintages'):
        for fn in sorted(glob.glob(os.path.join(SCDIR, 'MERGED*_NE.csv'))):
            y = int(os.path.basename(fn)[6:10])
            if y < 2010:
                continue
            for d in csv.DictReader(open(fn, encoding='utf-8', newline='')):
                u = d['UNITID']
                if not B.attrs(u, y):    # Scorecard pseudo-ids (8 digits, no IPEDS HD row): take name/city/ZIP from the Scorecard row, county inferred from IPEDS institutions in the same ZIP, else the same city
                    z = (d.get('ZIP') or '')[:5]; cty = (d.get('CITY') or '').strip()
                    cands = [a['county'] for a in B.HD.get(y, {}).values() if a['zip'] == z] or [a['county'] for a in B.HD.get(y, {}).values() if (a['city'] or '').strip().lower() == cty.lower()]
                    cnty = collections.Counter(cands).most_common(1)[0][0] if cands else None
                    B.HD.setdefault(y, {})[u] = dict(name=d.get('INSTNM'), city=cty, zip=z, county=cnty, countynm=None, control=d.get('CONTROL'), iclevel=None, sector=None, locale=None, hbcu=None, tribal=None, c21=None, opeid=d.get('OPEID'), cyactive=None, deathyr=None, county_inferred=True)
                    PSEUDO.add((u, d.get('INSTNM'), cty, z, cnty))
                for s in sp:
                    mid = s['id']
                    if s.get('own'):
                        v, fl = None, None
                        for suf in ('PUB', 'PRIV', 'PROG', 'OTHER'):
                            v, fl = val(d, f"{s['col']}_{suf}")
                            if v is not None or fl:
                                break
                    else:
                        v, fl = val(d, s['col'])
                    if v is None and not fl:
                        continue
                    if mid == 'nea_edu_scorecard_cohort_default_rate_3yr_pct' and y >= 2022 and v is not None:
                        fl = 'FederalPaymentPauseZero'   # every NE institution publishes exactly 0.0 from vintage 2022_23: no defaults were recorded during the federal payment pause
                    if fl:
                        SUPPRESSED_ENTITY.append((mid, y, u, fl))
                        continue
                    if s['kind'] in ('median',):
                        n, _ = val(d, s['ncol']) if s.get('ncol') else (None, None)
                        put(mid, y, 'all', u, int(round(v)), int(n) if n is not None else None, None)
                    elif s['kind'] == 'share':
                        put(mid, y, 'all', u, v * 100.0, 100.0 if False else None, None)
                    else:
                        n, _ = val(d, s['ncol'])
                        if n is None or n <= 0:
                            continue
                        put(mid, y, 'all', u, int(round(v * n)), int(n), None)
                        PUBRATE[(mid, y, u)] = v * 100.0

def agg():
    # geography aggregation only for pooled-count rates; medians/shares stay institution-level
    keep = [m for m in MEAS if MEAS[m].get('sc_kind') == 'rate']
    geo, ent = B.aggregate([m for m in MEAS if m in C])
    geo = {lv: [r for r in rows if r['indicator_id'] in keep] for lv, rows in geo.items()}
    return geo, ent

if __name__ == '__main__':
    main()
    # share rows: aggregate() treats num as count; for shares/medians value must not be computed from den -> emit entity rows through a custom path
    with Stage('aggregate'):
        geo, ent = agg()
    # entity rows for medians/shares: value = num (already the value) -> mkrow handles kind 'currency' (value=num); shares are 'percent' kind with den None -> skipped by mkrow, so rebuild
    ent_rows = []
    for mid, rows in ent.items():
        for r in rows:
            if (mid, r['year'], r['geography_id']) in PUBRATE and r['value'] is not None:
                r['value'] = round(PUBRATE[(mid, r['year'], r['geography_id'])], 2)
        m = MEAS[mid]
        if m.get('sc_kind') == 'share':
            continue
        ent_rows.extend(rows)
    for mid in [m for m in MEAS if MEAS[m].get('sc_kind') == 'share']:
        for (year, race), byu in sorted(C[mid].items()):
            for u, (num, den, flag, cohort) in byu.items():
                a = B.attrs(u, year) or {}
                ea = dict(county_fips=a.get('county'), city=a.get('city'), zip=a.get('zip'), locale=a.get('locale'), control=a.get('control'), iclevel=a.get('iclevel'), sector=a.get('sector'))
                ent_rows.append(dict(indicator_id=mid, geography_id=u, geography_level='institution', geography_name=a.get('name'), **ea, race_group='all', year=year, period=B.per(year),
                                     value=round(num, 2), unit='percent_0_100', suppressed=False, source=MEAS[mid]['vintage'].replace('<year>', str(year)).replace('<yy>', str(year + 1)[2:]), quality_flag=None))
    for mid, yr, u, fl in SUPPRESSED_ENTITY:
        a = B.attrs(u, yr) or {}
        ent_rows.append(dict(indicator_id=mid, geography_id=u, geography_level='institution', geography_name=a.get('name'), county_fips=a.get('county'), city=a.get('city'), zip=a.get('zip'), locale=a.get('locale'),
                             control=a.get('control'), iclevel=a.get('iclevel'), sector=a.get('sector'), race_group='all', year=yr, period=B.per(yr), value=None, unit=MEAS[mid]['unit'], suppressed=True,
                             suppression_reason=('federal_payment_pause_zero_rate' if fl == 'FederalPaymentPauseZero' else 'source_privacy_suppressed'), source=MEAS[mid]['vintage'].replace('<year>', str(yr)).replace('<yy>', str(yr + 1)[2:]), quality_flag=fl))
    ent_rows.sort(key=lambda r: (r['indicator_id'], r['year'], r['geography_id']))
    manifest = {}
    with Stage('write'):
        for lv, rows in geo.items():
            if not rows:
                continue
            yrs = sorted({r['year'] for r in rows})
            manifest[lv] = B.write_chunks(rows, f'geo_indicators_education_highered_scorecard_{lv}', f'{yrs[0]}_{yrs[-1]}', B.OUT_PUB)
        yrs = sorted({r['year'] for r in ent_rows})
        manifest['institution'] = B.write_chunks(ent_rows, 'highered_scorecard_institution', f'{yrs[0]}_{yrs[-1]}', B.ENT_DIR)
    cov = collections.defaultdict(lambda: dict(years=set(), n=0, nsup=0))
    for lv, rows in list(geo.items()) + [('institution', ent_rows)]:
        for r in rows:
            c = cov[(r['indicator_id'], lv)]; c['years'].add(r['year']); c['n'] += 1; c['nsup'] += 1 if r.get('suppressed') else 0
    summary = {f'{k[0]}|{k[1]}': dict(first=min(v['years']), last=max(v['years']), years=sorted(v['years']), races=['all'], n=v['n'], nsup=v['nsup']) for k, v in cov.items()}
    json.dump(dict(files=manifest, coverage=summary, timings=B.timings, pseudo_ids=sorted(PSEUDO), meas={k: v for k, v in MEAS.items()}), open(os.path.join(B.STAGE, 'scorecard_run.json'), 'w'), indent=1, default=list)
    print(json.dumps(manifest, indent=1)); print('geo rows', {lv: len(r) for lv, r in geo.items()}, 'entity', len(ent_rows))
