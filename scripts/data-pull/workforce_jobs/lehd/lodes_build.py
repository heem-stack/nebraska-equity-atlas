"""Build LODES8 rows for Nebraska from the cached public files (stage 2; no network).
Series (domain workforce, unit count, JT00 = all jobs):
  BACKFILL  lodes_jobs_by_residence / lodes_jobs_by_workplace: the two EXISTING ids (same labels), race x level, years 2010-2014 at county, place,
            tract and ZCTA (2015-2024 are already in the site files), and the state total row for every year 2010-2024.
  SEGMENT   <res|wrk> jobs by worker age / earnings band / industry class x race (RAC/WAC segment files SA01-03, SE01-03, SI01-03), state + county.
  COMPOSE   <res|wrk> jobs by industry sector (CNS01-20), education (CD01-04), sex (CS01-02), all races, state + county + place.
LODES8 tabulates ALL years on 2020 census-block geography; tract/ZCTA/place/county ids are therefore the 2020 vintage for every year, and
counts carry synthetic-data noise infusion (a reliability note, not an error; there is no suppression, zero = no jobs).
Usage: python lodes_build.py [--years 2010-2024] [--segment-levels state,county] [--compose-levels state,county,place] [--only backfill|segment|compose]"""
import argparse, gzip, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pandas as pd
import common as C
import geo as G
import meta as M

RACES = {'all': 'C000', 'white': 'CR01', 'black': 'CR02', 'aian': 'CR03', 'asian': 'CR04', 'nhpi': 'CR05', 'multiracial': 'CR07', 'hispanic': 'CT02'}
KIND = {'rac': 'res', 'wac': 'wrk'}
SEG_DEF = {  # segment code -> (dimension, band label)
    'SA01': ('age', 'Age 29 or younger'), 'SA02': ('age', 'Age 30 to 54'), 'SA03': ('age', 'Age 55 or older'),
    'SE01': ('earnings', '$1,250 a month or less'), 'SE02': ('earnings', '$1,251 to $3,333 a month'), 'SE03': ('earnings', 'More than $3,333 a month'),
    'SI01': ('industry_class', 'Goods-producing industries'), 'SI02': ('industry_class', 'Trade, transportation and utilities'),
    'SI03': ('industry_class', 'All other services')}
CNS = {'CNS01': 'Agriculture, forestry, fishing and hunting', 'CNS02': 'Mining, quarrying, and oil and gas extraction', 'CNS03': 'Utilities',
       'CNS04': 'Construction', 'CNS05': 'Manufacturing', 'CNS06': 'Wholesale trade', 'CNS07': 'Retail trade', 'CNS08': 'Transportation and warehousing',
       'CNS09': 'Information', 'CNS10': 'Finance and insurance', 'CNS11': 'Real estate and rental and leasing', 'CNS12': 'Professional, scientific, and technical services',
       'CNS13': 'Management of companies and enterprises', 'CNS14': 'Administrative support and waste management', 'CNS15': 'Educational services',
       'CNS16': 'Health care and social assistance', 'CNS17': 'Arts, entertainment, and recreation', 'CNS18': 'Accommodation and food services',
       'CNS19': 'Other services (except public administration)', 'CNS20': 'Public administration'}
CD = {'CD01': 'Less than high school', 'CD02': 'High school or equivalent, no college', 'CD03': "Some college or associate degree", 'CD04': "Bachelor's degree or advanced degree"}
CS = {'CS01': 'Male', 'CS02': 'Female'}
GEOCOL = {'county': 'cty', 'place': 'stplc', 'tract': 'trct', 'zcta': 'zcta'}


def cache_file(kind, seg, y):
    return C.shared_path('lehd-lodes8-ne', y, f'ne_{kind}_{seg}_JT00_{y}.csv.gz')


class Ctx:
    def __init__(self):
        self.xw = pd.read_csv(C.shared_path('lehd-lodes8-ne', 'all', 'ne_xwalk.csv.gz'), dtype=str)[['tabblk2020', 'cty', 'trct', 'zcta', 'stplc']].rename(columns={'tabblk2020': 'blk'})
        self.xw['stplc'] = self.xw['stplc'].where(self.xw['stplc'] != '9999999')
        self.bridge = C.place_bridge()
        self.cn = C.county_names()
        self.zc = G.zcta_list()
        self.version = open(C.shared_path('lehd-lodes8-ne', 'all', 'ne_version.txt')).read().replace('\n', ' ').strip()
        self.vintage = 'LODES8 ' + (self.version.split('Data Vintage:')[1].split('Release')[0].strip() if 'Data Vintage' in self.version else 'unknown')

    def load(self, kind, seg, y, cols):
        p = cache_file(kind, seg, y)
        if not os.path.exists(p):
            return None
        key = 'h_geocode' if kind == 'rac' else 'w_geocode'
        df = pd.read_csv(p, dtype={key: str}, usecols=[key] + cols, compression='gzip').rename(columns={key: 'blk'})
        return df.merge(self.xw, on='blk', how='left')

    def universe(self, level):
        if level == 'state':
            return ['31']
        col = GEOCOL[level]
        u = self.xw[col].dropna().unique().tolist()
        if level == 'zcta':
            u = [z for z in u if z in self.zc]
        return u

    def agg(self, df, level, cols):
        if level == 'state':
            s = df[cols].sum()
            return pd.DataFrame([s.values], index=['31'], columns=cols)
        col = GEOCOL[level]
        sub = df.dropna(subset=[col]).groupby(col)[cols].sum()
        if level == 'zcta':
            sub = sub[sub.index.isin(self.zc)]
        return sub


def base_row(ctx, ind, level, raw, race, y, value, kind_tag, table, extra=None):
    idn = G.ident(level, raw, ctx.bridge, ctx.cn)
    if idn is None:
        return None
    gid, nm, ex = idn
    r = {'indicator_id': ind, 'domain': 'workforce', 'geography_id': gid, 'geography_name': nm, 'geo_type': level, 'geography_level': level,
         'race_group': race, 'raceth_label': C.LABEL[race], 'value': float(int(value)), 'year': y, 'period': str(y), 'unit': 'count',
         'source': f'LODES8-{y}', 'vintage': ctx.vintage, 'suppressed': False, 'quality_flag': 'noise_infused', 'table': table,
         'indicator': M.label(ind)}
    r.update(ex)
    if extra:
        r.update(extra)
    return r


def build_backfill(ctx, years, state_years, levels):
    out = {}   # (level, year) -> rows
    for y in sorted(set(years) | set(state_years)):
        for kind, ind in (('rac', 'lodes_jobs_by_residence'), ('wac', 'lodes_jobs_by_workplace')):
            df = ctx.load(kind, 'S000', y, list(RACES.values()))
            if df is None:
                print('missing', kind, y, file=sys.stderr); continue
            for level in levels:
                if level != 'state' and y not in years:
                    continue
                if level == 'state' and y not in state_years:
                    continue
                ag = ctx.agg(df, level, list(RACES.values()))
                ag = ag.reindex(ctx.universe(level), fill_value=0)
                rows = out.setdefault((level, y), [])
                for raw, rv in ag.iterrows():
                    for race, c in RACES.items():
                        r = base_row(ctx, ind, level, str(raw), race, y, rv[c], kind, f'LODES8-{kind.upper()}-S000-JT00')
                        if r:
                            rows.append(r)
        print('backfill', y, file=sys.stderr, flush=True)
    return out


def build_segment(ctx, years, levels):
    out = {}
    for y in years:
        for kind in ('rac', 'wac'):
            for seg, (dim, band) in SEG_DEF.items():
                df = ctx.load(kind, seg, y, list(RACES.values()))
                if df is None:
                    continue
                ind = M.seg_id(KIND[kind], dim)
                for level in levels:
                    ag = ctx.agg(df, level, list(RACES.values()))
                    rows = out.setdefault((level, y, dim), [])
                    for raw, rv in ag.iterrows():
                        tot = int(rv['C000'])
                        if tot <= 0:
                            continue    # no jobs of this segment in the area: nothing to report (not enumerated)
                        for race, c in RACES.items():
                            r = base_row(ctx, ind, level, str(raw), race, y, rv[c], kind, f'LODES8-{kind.upper()}-{seg}-JT00', {'measure': band})
                            if r:
                                if race != 'all':
                                    r['numerator'] = r['value']; r['denominator'] = float(tot)
                                rows.append(r)
        print('segment', y, file=sys.stderr, flush=True)
    return out


def build_compose(ctx, years, levels):
    out = {}
    groups = (('industry', CNS), ('education', CD), ('sex', CS))
    for y in years:
        for kind in ('rac', 'wac'):
            allc = ['C000'] + list(CNS) + list(CD) + list(CS)
            df = ctx.load(kind, 'S000', y, allc)
            if df is None:
                continue
            for level in levels:
                ag = ctx.agg(df, level, allc)
                for dim, mp in groups:
                    ind = M.comp_id(KIND[kind], dim)
                    rows = out.setdefault((level, y, dim), [])
                    for raw, rv in ag.iterrows():
                        tot = int(rv['C000'])
                        if tot <= 0:
                            continue
                        for code, band in mp.items():
                            r = base_row(ctx, ind, level, str(raw), 'all', y, rv[code], kind, f'LODES8-{kind.upper()}-S000-JT00', {'measure': band})
                            if r:
                                r['numerator'] = r['value']; r['denominator'] = float(tot)
                                rows.append(r)
        print('compose', y, file=sys.stderr, flush=True)
    return out


def year_chunks(rows, max_mb=18):
    """Split rows into year ranges so every file stays under max_mb (the runbook limit is 25 MB per file)."""
    ys = sorted({r['year'] for r in rows})
    est = len(json.dumps(rows[:200], separators=(',', ':'))) / min(200, len(rows)) * len(rows) / 1e6
    n = max(1, -(-int(est * 10) // (max_mb * 10)))
    per = -(-len(ys) // n)
    return [ys[i:i + per] for i in range(0, len(ys), per)]


def write_group(name_fn, out, sub, manifest_files):
    for key, allrows in sorted(out.items()):
        if not allrows:
            continue
        allrows.sort(key=lambda r: (r['year'], r['indicator_id'], r['geography_id'], r.get('measure', ''), r['race_group']))
        for yy in year_chunks(allrows):
            rows = [r for r in allrows if r['year'] in yy]
            fn = name_fn(key, yy)
            C.write_json(os.path.join(C.OUT, fn), rows)
            manifest_files[fn] = {'rows': len(rows), 'gz_kb': C.gz_kb(rows), 'bytes': os.path.getsize(os.path.join(C.OUT, fn)), 'subset': sub,
                                  'indicators': sorted({r['indicator_id'] for r in rows}), 'years': sorted({r['year'] for r in rows}),
                                  'levels': sorted({r['geo_type'] for r in rows})}
            print('wrote', fn, len(rows), manifest_files[fn]['gz_kb'], 'KB gz', flush=True)


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--years', default='2010-2024'); ap.add_argument('--only', default='backfill,segment,compose')
    ap.add_argument('--segment-levels', default='state,county'); ap.add_argument('--compose-levels', default='state,county,place')
    ap.add_argument('--backfill-levels', default='state,county,place,tract,zcta')
    a = ap.parse_args()
    y0, _, y1 = a.years.partition('-'); years = list(range(int(y0), int(y1) + 1))
    ctx = Ctx(); files = {}
    only = a.only.split(',')
    if 'backfill' in only:
        bl = a.backfill_levels.split(',')
        out = build_backfill(ctx, [y for y in years if y < 2015], years, bl)
        write_group(lambda k, yy: f'geo_indicators_workforce_lehd_lodes_{k[0]}_{k[1]}.json',
                    {(k): v for k, v in out.items() if k[0] != 'state'}, 'backfill_2010_2014', files)
        st = [r for (lv, y), rows in out.items() if lv == 'state' for r in rows]
        if st:
            write_group(lambda k, yy: 'geo_indicators_workforce_lehd_lodes_state_2010_2024.json', {('state', 0): st}, 'state_all_years', files)
    if 'segment' in only:
        out = build_segment(ctx, years, a.segment_levels.split(','))
        # one file per (level, dimension) with all years (state+county volume is small); split by year if >20 MB
        merged = {}
        for (lv, y, dim), rows in out.items():
            merged.setdefault((lv, dim), []).extend(rows)
        write_group(lambda k, yy: f'geo_indicators_workforce_lehd_lodes_seg_{k[1]}_{k[0]}_{yy[0]}_{yy[-1]}.json', merged, 'segment_by_race', files)
    if 'compose' in only:
        out = build_compose(ctx, years, a.compose_levels.split(','))
        write_group(lambda k, yy: f'geo_indicators_workforce_lehd_lodes_comp_{k[2]}_{k[0]}_{k[1]}.json', out, 'composition_all_race', files)
    json.dump(files, open(os.path.join(C.SCRATCH, f'lodes_build_files_{"_".join(only)}.json'), 'w'), indent=1)
