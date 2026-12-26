"""Build the extended CRDC family (nea_edu_crdc_<measure>_<count|pct|usd>) from the Nebraska school intermediates written by extract_ne.py.
Usage: python -I build_crdc.py [--years 2012,2014,...] [--only regex] [--out DIR] [--school-years 2024,2022] [--no-publish]
Streams rows to ndjson (one open file per route/year), then assembles public/data JSON arrays (<= 22 MB each).  Never run while another heavy job holds heavy.lock.
Routes (tier assigned in crdc_catalog.py):
  tier 1  state+county -> geo_indicators_education_crdc_ext_t1_statecounty_<year>; place -> ..._t1_place_<year>; ZIP -> ..._t1_zcta_<year>
  tier 2  county -> ..._t2_county_<year>; place/ZIP -> ..._t2_place_<year>, ..._t2_zcta_<year>; state -> education_entities/crdc_ext_state_<year>
  tier 3  county and state -> education_entities/crdc_ext_county_<year>, crdc_ext_state_<year>; place/ZIP not staged as geography files (volume)
  all     district (LEAID) -> education_entities/crdc_ext_district_<year>; school (NCESSCH) -> education_entities/crdc_ext_school_<year> for --school-years
"""
import sys, os, json, time, argparse, collections, re, shutil
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from crdc_core import *
import crdc_catalog as CAT

ap = argparse.ArgumentParser()
ap.add_argument('--years', default=','.join(str(y) for y in VINT)); ap.add_argument('--only', default=''); ap.add_argument('--out', default='')
ap.add_argument('--school-years', default='2024'); ap.add_argument('--no-publish', action='store_true'); ap.add_argument('--t2-fine', action='store_true', help='also stage tier-2 place and ZIP geography files'); ap.add_argument('--merge-only', action='store_true')
args = ap.parse_args()
YEARS = [int(x) for x in args.years.split(',')]
OUT = Path(args.out) if args.out else DATA
ENT = OUT / 'education_entities' if not args.out else OUT / 'education_entities'
TMP = Path('C:/Users/meeha/gate-scratch/stat-verify/topic-education/crdc/stage'); TMP.mkdir(parents=True, exist_ok=True)
SCHOOL_YEARS = {int(x) for x in args.school_years.split(',') if x}
VINTAGE = {y: f'CRDC {VINT[y][0]} public-use file' for y in VINT}
MAXB = 22 * 1024 * 1024
EXPO_NUM4 = {'teachers_certified_exposure', 'teachers_inexperienced_exposure'}   # student-equivalent numerators keep 4 decimals (the audit fix 5 rows)
YEAR_FLAGS = {('chronic_absent', 2022): 'source_urban_institute_api_republication_single_path'}
TAG = 'y' + '_'.join(str(y) for y in YEARS)
try:
    import psutil; PS = psutil.Process()
except Exception:
    PS = None


class Writer:
    def __init__(self):
        self.fh = {}; self.n = collections.Counter(); self.bytes = collections.Counter()

    def put(self, key, row):
        if key not in self.fh:
            self.fh[key] = open(TMP / ('_'.join(str(k) for k in key) + '.ndjson'), 'w', encoding='utf8', newline='\n')
        line = json.dumps(row, ensure_ascii=False, separators=(',', ':'))
        self.fh[key].write(line + '\n'); self.n[key] += 1; self.bytes[key] += len(line) + 2

    def close(self):
        for f in self.fh.values():
            f.close()


def route(tier, lv):
    """-> ('geo', group) | ('ent', level) | None"""
    if lv == 'state':
        return ('geo', 't1_statecounty') if tier == 1 else ('ent', 'state')
    if lv == 'county':
        return {1: ('geo', 't1_statecounty'), 2: ('geo', 't2_county'), 3: ('ent', 'county')}[tier]
    if lv == 'place':
        return {1: ('geo', 't1_place'), 2: (('geo', 't2_place') if args.t2_fine else None), 3: None}[tier]
    if lv == 'zcta':
        return {1: ('geo', 't1_zcta'), 2: (('geo', 't2_zcta') if args.t2_fine else None), 3: None}[tier]
    return None


def idof(spec, kind):
    return CAT.iid_of(spec, kind)


def mkrow(spec, kind, lv, gid, gname, slug, y, num_, den_, flagx='', compact=False):   # the two teacher-exposure ids keep 4-decimal numerators so 100 x numerator / denominator reproduces the value for small denominators
    period = VINT[y][0]
    iid = idof(spec, kind); label = spec['cnt_label'] if kind == 'cnt' else spec['pct_label']
    if compact:   # entity (lookup) rows: labels live in the metadata manifest, not repeated per row
        r = {'indicator_id': iid, 'geography_id': gid, 'geography_level': lv}
    else:
        r = {'indicator_id': iid, 'indicator': label, 'domain': 'education', 'geo_type': lv, 'geography_level': lv, 'geography_id': gid}
    if gname:
        r['geography_name'] = gname
    r.update(race_group=slug, year=y, period=period) if compact else r.update(race_group=slug, raceth_label=RLAB[slug], year=y, period=period)
    q = []
    if y == 2016:
        q.append('crdc_2015_16_values_rounded_and_small_cells_suppressed_by_source')
    if flagx:
        q.append(flagx)
    if kind == 'cnt':
        u = spec['cnt_unit']
        v = int(round(num_)) if u == 'count' else (round(num_, 1) if u == 'index' else round(num_))
        r.update(value=v, unit=u, suppressed=False, denominator=int(round(den_)) if den_ == int(den_) else round(den_, 2))
        if spec['kind'] == 'sch' and spec.get('attr_den') is None:
            q.append('denominator_is_number_of_schools')
    else:
        u = spec['pct_unit']; sc = spec['scale']
        if den_ < 100:
            r.update(value=None, unit=u, suppressed=True, suppression_reason=('low_n' if den_ else 'zero_population'), numerator=round(num_, 4 if spec['mid'] in EXPO_NUM4 else 2), denominator=round(den_, 2))
            if den_:
                r['raw_value_suppressed'] = round(num_ / den_ * sc, 2)
        else:
            v = round(num_ / den_ * sc, 2)
            r.update(value=v, unit=u, suppressed=False, numerator=round(num_, 4 if spec['mid'] in EXPO_NUM4 else 2), denominator=round(den_, 2))
            if u == 'percent_0_100' and v > 100.0001:
                r.update(value=None, suppressed=True, suppression_reason='high_moe', raw_value_suppressed=v)
                q.append('share_gt_100_events_not_students')
    r['source'] = f'CRDC {period}'
    if not compact:
        r['vintage'] = VINTAGE[y]
    if q:
        r['quality_flag'] = ';'.join(q)
    return r


def run():
    geo = Geo(); W = Writer(); stats = {}; timing = {}; nsupp_omitted = collections.Counter(); ledger = collections.defaultdict(lambda: [0, 0])   # (iid, level, race, year) -> [rows, suppressed]
    specs = [s for s in CAT.SPECS if re.search(args.only, s['mid'])] if args.only else CAT.SPECS
    for y in YEARS:
        t0 = time.time(); c0 = time.process_time()
        recs, cols = load_year(y); period, ccdy = VINT[y]; drows = ccd_dir(ccdy); lea_names = {d['ncessch'][:7]: d.get('lea_name') for d in drows.values()}
        timing[y] = {'load_wall_s': round(time.time() - t0, 1), 'schools': len(recs)}
        for spec in specs:
            fn = CAT.make_fn(spec, y, cols); st = stats.setdefault(spec['mid'], {})
            if fn is None:
                st[y] = {'status': 'columns_not_in_collection'}; continue
            codes = collections.Counter()
            agg, sch, names = aggregate(lambda rec: fn(rec, codes), recs, drows, geo, ccdy)
            if not sch:
                st[y] = {'status': 'no_valid_school', 'reserve_codes': dict(codes)}; continue
            kinds = (['cnt'] if spec['has_cnt'] else []) + (['pct'] if spec['has_pct'] else [])
            ent_kind = 'cnt' if spec['has_cnt'] else 'pct'
            nrow = collections.Counter()
            for (lv, gid, slug), (n_, d_, ns) in agg.items():
                if lv == 'district':
                    kk = [ent_kind]
                    rr = ('ent', 'district') if (spec['tier'] <= 2 or spec['kind'] == 'sch') else None
                else:
                    kk = kinds if lv != 'state' or True else kinds
                    rr = route(spec['tier'], lv)
                if rr is None:
                    continue
                if d_ == 0 and n_ == 0:
                    continue   # race group has no enrolled students (and no events) in the unit's schools: no row (absence is not a zero); a positive count over a zero enrollment is kept (state = sum of districts)
                gname = ('Nebraska' if lv == 'state' else (geo.county_names.get(gid) if lv == 'county' else (names.get((lv, gid)) if lv == 'place' else None)))
                if lv == 'district':
                    gname = lea_names.get(gid)
                for kind in kk:
                    row = mkrow(spec, kind, lv, gid, gname, slug, y, n_, d_, flagx=YEAR_FLAGS.get((spec['mid'], y), ''), compact=(rr[0] == 'ent'))
                    if row['suppressed'] and lv in ('place', 'zcta', 'district'):
                        nsupp_omitted[(idof(spec, kind), lv)] += 1; continue
                    key = (rr[0], rr[1], y) if rr[0] == 'geo' else ('ent', rr[1], y)
                    W.put(key, row); nrow[(lv, kind)] += 1
                    L = ledger[(idof(spec, kind), lv, slug, y)]; L[0] += 1; L[1] += 1 if row['suppressed'] else 0
            if y in SCHOOL_YEARS:
                for k, out in sch.items():
                    d = drows.get(k) or {}
                    tg = geo.targets(d)
                    loc = (geo.locale.get(k) or {}).get(str(ccdy))
                    for slug, v in out.items():
                        if v is None or spec['kind'] == 'expo' or spec['tier'] > 2:
                            continue
                        if spec['kind'] == 'sch' and not spec['has_cnt']:
                            continue   # share-of-FTE ids have no count twin; a school's FTE (< 100) is below the percent floor, so a school row would always be suppressed (the FTE counts are published as their own ids)
                        if v[1] == 0 and v[0] == 0:
                            continue
                        kind = 'cnt' if spec['has_cnt'] else 'pct'
                        row = mkrow(spec, kind, 'school', k, d.get('school_name'), slug, y, v[0], v[1], compact=True)
                        row.update(county_fips=(tg.get('county') or (None,))[0], city=d.get('city_location'), zip=str(d.get('zip_location') or '')[:5], locale=loc, leaid=k[:7])
                        if kind == 'pct' and row['suppressed']:
                            row['suppression_reason'] = 'school_race_cell_below_100'
                        W.put(('ent', 'school', y), row)
                        L = ledger[(row['indicator_id'], 'school', slug, y)]; L[0] += 1; L[1] += 1 if row['suppressed'] else 0
            sw = {slug: [round(v[0], 2), round(v[1], 2), v[2]] for (lv, gid, slug), v in agg.items() if lv == 'state'}
            st[y] = {'status': 'loaded', 'schools_in_collection': len(recs), 'schools_valid': len(sch), 'reserve_codes_in_excluded_cells': dict(codes), 'state': sw,
                     'rows': {f'{a}:{b}': n for (a, b), n in nrow.items()}}
        timing[y].update(total_wall_s=round(time.time() - t0, 1), cpu_s=round(time.process_time() - c0, 1), rss_mb=(round(PS.memory_info().rss / 1048576) if PS else None))
        print(y, timing[y], flush=True)
    W.close()
    (TMP / f'build_stats_{TAG}.json').write_text(json.dumps({'timing': timing, 'stats': stats}, indent=1), encoding='utf8')
    (TMP / f'suppressed_pct_rows_omitted_{TAG}.json').write_text(json.dumps({f'{a}|{b}': n for (a, b), n in nsupp_omitted.items()}), encoding='utf8')
    (TMP / f'ledger_cells_{TAG}.json').write_text(json.dumps([[*k, *v] for k, v in ledger.items()]), encoding='utf8')
    (TMP / f'route_counts_{TAG}.json').write_text(json.dumps({'|'.join(str(x) for x in k): [W.n[k], W.bytes[k]] for k in W.n}, indent=1), encoding='utf8')
    return W


def assemble(W):
    """ndjson -> JSON arrays <= 22 MB (split at row boundaries, _pN suffix when needed), written atomically."""
    OUT.mkdir(parents=True, exist_ok=True); ENT.mkdir(parents=True, exist_ok=True); written = []
    for key in sorted(W.n, key=str):
        kind, grp, y = key
        base = (f'geo_indicators_education_crdc_ext_{grp}_{y}' if kind == 'geo' else f'crdc_ext_{grp}_{y}')
        folder = OUT if kind == 'geo' else ENT
        parts = []; cur = []; size = 4
        with open(TMP / ('_'.join(str(k) for k in key) + '.ndjson'), encoding='utf8') as f:
            for line in f:
                line = line.rstrip('\n')
                if size + len(line) + 2 > MAXB and cur:
                    parts.append(cur); cur = []; size = 4
                cur.append(line); size += len(line) + 2
        if cur:
            parts.append(cur)
        for i, ls in enumerate(parts, 1):
            name = base + (f'_p{i}' if len(parts) > 1 else '') + '.json'
            tmp = folder / (name + '.tmp')
            tmp.write_text('[\n' + ',\n'.join(ls) + '\n]\n', encoding='utf8'); tmp.replace(folder / name)
            written.append({'file': ('public/data/' if kind == 'geo' else 'public/data/education_entities/') + name, 'rows': len(ls), 'bytes': (folder / name).stat().st_size})
    (TMP / f'files_written_{TAG}.json').write_text(json.dumps(written, indent=1), encoding='utf8')
    return written


def merge():
    """merge the per-run (per-year) stat files into build_stats.json, ledger_cells.json, suppressed_pct_rows_omitted.json, route_counts.json, files_written.json"""
    st = {}; tm = {}; lc = []; om = collections.Counter(); rcn = {}; fw = {}
    for f in sorted(TMP.glob('build_stats_y[0-9][0-9][0-9][0-9].json')):
        d = json.loads(f.read_text(encoding='utf8')); tm.update(d['timing'])
        for mid, v in d['stats'].items():
            st.setdefault(mid, {}).update(v)
    for f in sorted(TMP.glob('ledger_cells_y[0-9][0-9][0-9][0-9].json')):
        lc += json.loads(f.read_text(encoding='utf8'))
    for f in sorted(TMP.glob('suppressed_pct_rows_omitted_y[0-9][0-9][0-9][0-9].json')):
        for k, n in json.loads(f.read_text(encoding='utf8')).items():
            om[k] += n
    for f in sorted(TMP.glob('route_counts_y[0-9][0-9][0-9][0-9].json')):
        rcn.update(json.loads(f.read_text(encoding='utf8')))
    for f in sorted(TMP.glob('files_written_y[0-9][0-9][0-9][0-9].json')):
        for x in json.loads(f.read_text(encoding='utf8')):
            fw[x['file']] = x
    (TMP / 'build_stats.json').write_text(json.dumps({'timing': tm, 'stats': st}, indent=1), encoding='utf8')
    (TMP / 'ledger_cells.json').write_text(json.dumps(lc), encoding='utf8')
    (TMP / 'suppressed_pct_rows_omitted.json').write_text(json.dumps(om), encoding='utf8')
    (TMP / 'route_counts.json').write_text(json.dumps(rcn, indent=1), encoding='utf8')
    (TMP / 'files_written.json').write_text(json.dumps(sorted(fw.values(), key=lambda x: x['file']), indent=1), encoding='utf8')
    print('merged', len(tm), 'years', len(st), 'measures', len(lc), 'ledger cells', len(fw), 'files')


if __name__ == '__main__':
    if args.merge_only:
        merge(); sys.exit(0)
    W = run()
    if not args.no_publish:
        fw = assemble(W)
        print(len(fw), 'files', sum(f['bytes'] for f in fw) // 1048576, 'MB', sum(f['rows'] for f in fw), 'rows')
