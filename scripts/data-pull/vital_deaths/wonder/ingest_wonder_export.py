"""Ingest a CDC WONDER mortality export (tab-delimited .txt from the web tool) into staged rows.  See README.md.  No network access.

WONDER export layout (documented format): a header line of column names (optionally preceded by a 'Notes' column), data lines, a blank line, then footnote / query-parameter lines
('---', '"Dataset: ..."', 'Query Parameters:', ...).  Quoted fields; 'Suppressed' replaces counts of 1-9 deaths (and the rates built on them); 'Unreliable' marks rates on < 20 deaths;
'Not Applicable' / 'Missing' for undefined rates.  Column names recognised (case-insensitive): State, State Code, County, County Code, Year / Year Code, Single Race 6 / Race / Single Race 15 /
Single Race 6 Code, Hispanic Origin / Ethnicity, ICD-10 113 Cause List / ICD-10 113 Cause List Code / Cause of death / Drug/Alcohol Induced Causes / Injury Intent / Injury Mechanism,
Sex, Ten-Year Age Groups, Deaths, Population, Crude Rate, Age Adjusted Rate, Age Adjusted Rate Lower 95% Confidence Interval, ... Upper ..., Age Adjusted Rate Standard Error.
"""
import argparse, collections, csv, io, json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import _vd as v

RACE_MAP = [  # (regex on the combined race + Hispanic origin text, race_group)
    (r'hispanic or latino$|^hispanic$', 'hispanic'),
]
SINGLE = {'white': 'white', 'black or african american': 'black', 'american indian or alaska native': 'aian', 'asian': 'asian',
          'native hawaiian or other pacific islander': 'nhpi', 'more than one race': 'multiracial', 'asian or pacific islander': None}


def race_of(race, hisp):
    r = (race or '').strip().lower(); h = (hisp or '').strip().lower()
    if h.startswith('hispanic') and not h.startswith('not hispanic'):
        return 'hispanic'
    if h and not h.startswith('not hispanic') and 'all' not in h:
        return None  # 'Not Stated' etc.
    if not r or r in ('all', 'all races'):
        return 'all' if (not h or 'all' in h) else None
    return SINGLE.get(r, None)


def parse_number(s):
    s = (s or '').strip().strip('"')
    if s in ('', 'Not Applicable', 'Missing', 'N/A'):
        return None, 'api_no_estimate'
    if s.lower().startswith('suppressed'):
        return None, 'low_n'
    m = re.match(r'^(-?[\d,]+(?:\.\d+)?)\s*(\(Unreliable\)|Unreliable)?$', s)
    if not m:
        return None, 'unparsed'
    return float(m.group(1).replace(',', '')), ('unreliable' if m.group(2) else None)


def read_export(path):
    with open(path, encoding='utf-8-sig', errors='replace') as fh:
        text = fh.read()
    lines = text.splitlines()
    rdr = csv.reader(lines, delimiter='\t', quotechar='"')
    rows = list(rdr)
    hdr = rows[0]
    data = []
    for r in rows[1:]:
        if not r or all(not c.strip() for c in r):
            break  # footer starts after the first blank line
        if r[0].strip().strip('"') in ('---', 'Total') or (len(r) < len(hdr) - 3):
            continue
        data.append(dict(zip(hdr, r)))
    return hdr, data


def pick(row, *names):
    for k in row:
        if k.strip().lower() in [n.lower() for n in names]:
            return row[k]
    return None


def slug(s):
    return re.sub(r'[^a-z0-9]+', '_', (s or '').lower()).strip('_')[:60]


def build_rows(data, level, prefix, years_label, measure_label):
    cn = v.counties()
    rows, skipped, ids = [], collections.Counter(), {}
    for r in data:
        if level == 'state':
            st = (pick(r, 'State Code', 'State') or '').strip()
            if st not in ('31', 'Nebraska'):
                skipped['not_nebraska'] += 1; continue
            gid, gname = '31', 'Nebraska'
        else:
            cc = (pick(r, 'County Code') or '').strip()
            gid = cc.zfill(5)
            if gid not in cn:
                skipped['not_ne_county'] += 1; continue
            gname = cn[gid]
        rg = race_of(pick(r, 'Single Race 6', 'Single Race 15', 'Race', 'Single Race 6 Code'), pick(r, 'Hispanic Origin', 'Ethnicity'))
        if rg is None:
            skipped['race_not_canonical:' + str(pick(r, 'Single Race 6', 'Race', 'Single Race 15')) + '|' + str(pick(r, 'Hispanic Origin'))] += 1; continue
        cause = pick(r, 'ICD-10 113 Cause List', 'Cause of death', 'Drug/Alcohol Induced Causes', 'Injury Intent', 'Injury Mechanism', 'ICD-10 Codes') or 'All causes'
        cause = cause.strip()
        year = (pick(r, 'Year Code', 'Year') or years_label).strip()
        year = int(year) if re.fullmatch(r'\d{4}', year) else year
        sex = (pick(r, 'Sex') or '').strip(); age = (pick(r, 'Ten-Year Age Groups', 'Ten-Year Age Groups Code') or '').strip()
        sfx = '' + (('_' + slug(sex)) if sex else '') + (('_age_' + slug(age)) if age else '')
        ccode = (pick(r, 'ICD-10 113 Cause List Code', 'Drug/Alcohol Induced Causes Code', 'Injury Intent Code') or '').strip()
        base = f'{prefix}_{slug(cause)[:40]}_{slug(ccode)}{sfx}' if ccode else f'{prefix}_{slug(cause)}{sfx}'
        deaths, dreason = parse_number(pick(r, 'Deaths'))
        pop, _ = parse_number(pick(r, 'Population'))
        crude, creason = parse_number(pick(r, 'Crude Rate'))
        aa, areason = parse_number(pick(r, 'Age Adjusted Rate', 'Age-adjusted Rate'))
        lo, _ = parse_number(pick(r, 'Age Adjusted Rate Lower 95% Confidence Interval'))
        hi, _ = parse_number(pick(r, 'Age Adjusted Rate Upper 95% Confidence Interval'))
        se, _ = parse_number(pick(r, 'Age Adjusted Rate Standard Error'))
        label = f'{cause}{(", " + sex) if sex else ""}{(", ages " + age) if age else ""}'
        for kind, val, rsn, unit in (('deaths', deaths, dreason, 'count'), ('age_adjusted_rate', aa, areason, 'rate_per_100k'), ('crude_rate', crude, creason, 'rate_per_100k')):
            if kind == 'crude_rate' and (aa is not None or crude is None):
                continue  # one rate per cell: the age-adjusted rate is preferred; crude only when no age-adjusted rate exists (age-stratified exports)
            if kind == 'age_adjusted_rate' and aa is None and crude is not None:
                continue
            iid = f'{base}_{kind}'
            rid_label = f'{label}: ' + {'deaths': 'deaths', 'age_adjusted_rate': 'age-adjusted death rate', 'crude_rate': 'crude death rate'}[kind]
            unrel = rsn == 'unreliable'
            sup = val is None
            row = v.make_row(iid, rid_label, gid, level, gname, rg, year, val, unit, 'CDC-WONDER-UCD', denominator=int(pop) if (pop and kind != 'deaths') else None,
                             numerator=int(deaths) if (deaths is not None and kind != 'deaths') else None, ci_low=lo if kind == 'age_adjusted_rate' else None,
                             ci_high=hi if kind == 'age_adjusted_rate' else None, se=se if kind == 'age_adjusted_rate' else None,
                             suppressed=sup, reason=rsn if sup else None, quality_flag='unreliable' if unrel else None, period=str(year) if isinstance(year, str) else None)
            rows.append(row)
            ids.setdefault(iid, {'label': rid_label, 'domain': 'health', 'unit': unit, 'kind': 'count' if unit == 'count' else 'rate', 'decimals': 0 if unit == 'count' else 1,
                                 'direction': 'neutral' if unit == 'count' else 'lower_better', 'comparableAcrossRaces': unit != 'count',
                                 'definition': f'{measure_label}: {rid_label} for Nebraska residents, CDC WONDER underlying cause of death (NVSS). Age-adjusted to the 2000 U.S. standard population where a rate. Counts of 1-9 are suppressed; rates on fewer than 20 deaths are flagged unreliable. Race single non-Hispanic plus Hispanic (any race).',
                                 'source': 'CDC WONDER Underlying Cause of Death (NCHS NVSS), manual web export', 'vintage': years_label, 'subtopic': 'cause_of_death', 'race_basis': 'nonhispanic_all',
                                 'race_basis_note': 'WONDER single-race groups with Hispanic origin: single race non-Hispanic, Hispanic any race.'})
    return rows, ids, skipped


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--export', required=True); ap.add_argument('--level', choices=['state', 'county'], required=True)
    ap.add_argument('--prefix', required=True); ap.add_argument('--years-label', required=True); ap.add_argument('--measure-label', default='CDC WONDER mortality')
    a = ap.parse_args()
    hdr, data = read_export(a.export)
    rows, ids, skipped = build_rows(data, a.level, a.prefix, a.years_label, a.measure_label)
    fn = f'geo_indicators_health_vital_deaths_wonder_{a.prefix}.json'
    n = v.write_rows(fn, rows)
    v.merge_metadata('health_vital_deaths_wonder', ids)
    v.write_manifest('health_vital_deaths_wonder', {fn: {'rows': n, 'suppressed_rows': sum(1 for r in rows if r['suppressed']), 'ids': sorted(ids)}}, [{'kind': 'wonder_export', 'id': os.path.basename(a.export), 'period': a.years_label}], {fn: dict(skipped)})
    print(fn, n, dict(skipped))


if __name__ == '__main__':
    main()
