"""HMDA 2010-2017 Nebraska state + county by race, same indicators/definitions as the served 2018-2025 series.
Source: CFPB historic HMDA loan data, files.consumerfinance.gov/hmda-historic-loan-data/hmda_<year>_ne_all-records_labels.zip (open, no key).
Run:  python -I hmda_historic_2010_2017.py   (reads zips from the scratch cache dir, writes the package)."""
import csv, io, json, os, sys, zipfile
from decimal import Decimal, ROUND_HALF_UP
from collections import defaultdict

CACHE = r'C:\Users\meeha\gate-scratch\stat-verify\stat-apidata\hmda_hist'
OUT = r'C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports\stat-apidata-fixdata\hmda_historic_2010_2017'
ROOT = r'C:\Users\meeha\Desktop\State of Black Nebraska\nebraska-equity-atlas'
YEARS = list(range(2017, 2009, -1))
csv.field_size_limit(10**7)

RC = {'1': 'aian', '2': 'asian', '3': 'black', '4': 'nhpi', '5': 'white'}  # applicant_race_<n> codes; 6 not provided, 7 n/a, 8 no co-applicant

def person_cat(codes):
    races = {RC[c] for c in codes if c in RC}
    if not races:
        return None  # not available / not provided / no co-applicant
    minority = races - {'white'}
    if len(minority) >= 2:
        return 'multiracial'
    if len(minority) == 1:
        return next(iter(minority))
    return 'white'

def derived_race(row, variant='joint'):
    a = person_cat([row['applicant_race_%d' % i] for i in range(1, 6)])
    if variant == 'first':  # sensitivity only: first-listed applicant race
        c = RC.get(row['applicant_race_1'])
        return 'multiracial' if (c and sum(1 for i in range(1, 6) if row['applicant_race_%d' % i] in RC and RC[row['applicant_race_%d' % i]] != 'white') >= 2) else c
    co = person_cat([row['co_applicant_race_%d' % i] for i in range(1, 6)])
    if a is None:
        return None
    if co is None or co == a:
        return a
    if (a == 'white') != (co == 'white'):
        return 'joint'
    return 'multiracial'  # two different minority categories

def derived_hispanic(row):
    a, c = row['applicant_ethnicity'], row['co_applicant_ethnicity']
    if a == '1':
        return c not in ('2',)  # Hispanic unless the co-applicant is Not Hispanic (then Joint)
    return False

def main():
    agg = defaultdict(lambda: [0, 0, 0, 0])  # (year, geo, race) -> n1,n2,n3,sum_amt000_originated
    sens = defaultdict(lambda: [0, 0])       # (year,'first',race) -> denied, decided   (state only, sensitivity)
    raw = {}
    for y in YEARS:
        zp = os.path.join(CACHE, 'hmda_%d_ne_all-records_labels.zip' % y)
        z = zipfile.ZipFile(zp)
        name = z.namelist()[0]
        tot = 0; kept = 0
        with z.open(name) as fh:
            rd = csv.DictReader(io.TextIOWrapper(fh, encoding='utf-8', errors='replace'))
            for r in rd:
                tot += 1
                act = r['action_taken']
                if act not in ('1', '2', '3'):
                    continue
                if r['state_code'] != '31':
                    continue
                kept += 1
                county = ('31' + r['county_code'].zfill(3)) if r['county_code'].strip() else None
                groups = ['all']
                dr = derived_race(r)
                if dr and dr != 'joint':
                    groups.append(dr)
                if derived_hispanic(r):
                    groups.append('hispanic')
                dfirst = derived_race(r, 'first')
                try: amt = int(r['loan_amount_000s'])
                except Exception: amt = 0
                for g in groups:
                    for geo in ('31',) + ((county,) if county else ()):
                        a = agg[(y, geo, g)]
                        if act == '1': a[0] += 1; a[3] += amt
                        elif act == '2': a[1] += 1
                        else: a[2] += 1
                s = sens[(y, 'first', dfirst or 'na')]; s[1] += 1; s[0] += (act == '3')
        raw[y] = {'records_in_file': tot, 'decided_1_2_3': kept}
        print(y, raw[y], file=sys.stderr)
    # served-schema rows
    xw = json.load(open(os.path.join(ROOT, 'public', 'data', 'geo_crosswalk.json'), encoding='utf-8-sig'))
    names = {r['geography_id']: r['name'].replace(', NE', ', Nebraska') for r in xw if r['geography_type'] == 'county'}
    LAB = {'all': 'All', 'white': 'White', 'black': 'Black', 'hispanic': 'Latino', 'asian': 'Asian American', 'aian': 'Native American', 'nhpi': 'Pacific Islander', 'multiracial': 'Mixed/other'}
    SRC = 'Consumer Financial Protection Bureau / FFIEC, Home Mortgage Disclosure Act (HMDA) historic loan application register (files.consumerfinance.gov/hmda-historic-loan-data), Nebraska, action taken 1,2,3'
    IND = {
        'hmda_loan_decisions': 'Mortgage loan decisions (originated, approved not accepted, denied), HMDA',
        'hmda_originations': 'Mortgage loans originated, HMDA',
        'hmda_denial_rate': 'Mortgage denial rate, HMDA (% of decided applications)',
        'hmda_avg_loan_amount': 'Average originated mortgage amount, HMDA ($)',
    }
    UNIT = {'hmda_loan_decisions': 'count', 'hmda_originations': 'count', 'hmda_denial_rate': 'percent', 'hmda_avg_loan_amount': 'dollars'}
    FLAG = 'hmda_pre2018_filing_rules_race_derived_by_fixdata_not_cfpb_derived_race'
    rows = []
    for (y, geo, g), (n1, n2, n3, amt) in sorted(agg.items(), key=lambda kv: (-kv[0][0], kv[0][1], kv[0][2])):
        dec = n1 + n2 + n3
        if dec <= 0: continue
        lvl = 'state' if geo == '31' else 'county'
        gname = 'Nebraska' if lvl == 'state' else names.get(geo, geo)
        base = dict(domain='housing', geography_level=lvl, geography_id=geo, geography_name=gname, race_group=g, raceth_label=LAB[g], year=y, period=str(y), moe=None, source=SRC, vintage=str(y), pulled_by='stat-apidata-fixdata')
        def mk(iid, value=None, num=None, den=None, sup=False, why=None, flag=FLAG):
            d = dict(indicator_id=iid, indicator=IND[iid], **base)
            d.update(value=None if sup else value, unit=UNIT[iid], numerator=num, denominator=den, suppressed=sup, suppression_reason=why if sup else None, quality_flag=flag)
            return d
        rows.append(mk('hmda_loan_decisions', dec))
        rows.append(mk('hmda_originations', n1))
        rows.append(mk('hmda_denial_rate', float((Decimal(100 * n3) / Decimal(dec)).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)), n3, dec, sup=dec < 100, why='low_n'))
        rows.append(mk('hmda_avg_loan_amount', round(amt * 1000.0 / n1) if n1 else None, None, n1, sup=(n1 < 25), why='low_n', flag=FLAG + ';loan_amount_reported_in_thousands_pre2018'))
    os.makedirs(OUT, exist_ok=True)
    json.dump(rows, open(os.path.join(OUT, 'rows.json'), 'w'), indent=1)
    # sensitivity (state, first-listed applicant race only)
    sens_out = {}
    for (y, _, g), (den, dec) in sorted(sens.items()):
        if g in ('black', 'white', 'asian', 'aian', 'nhpi', 'multiracial', 'na') and dec >= 100:
            sens_out.setdefault(str(y), {})[g] = round(100.0 * den / dec, 2)
    json.dump({'file_counts': raw, 'sensitivity_state_denial_rate_first_listed_race': sens_out}, open(os.path.join(OUT, 'build_notes.json'), 'w'), indent=1)
    by = defaultdict(int)
    for r in rows: by[(r['year'], r['geography_level'])] += 1
    print(len(rows), dict(by), file=sys.stderr)

if __name__ == '__main__':
    main()
