"""ACS 5-year disability tables (B18102-B18107, B18135, B18140, C18108, C18120, C18121, C18130, C18131) -> staged rows.

Source: Census Data API  https://api.census.gov/data/<year>/acs/acs5  (key read in-process by health_social_infra/_common.py, never written).
Geography: Nebraska state, 93 counties, places (City:<Name> ids via geo_place_bridge), ZCTAs, tracts.
Vintages: state + county 2015-2024 (every 5-year vintage); place, ZCTA, tract 2019 and 2024 (the two NON-overlapping 5-year windows 2015-2019
and 2020-2024; tract 2019 is on 2010 boundaries and flagged `tract_boundaries`).
Method: every indicator is defined by label regexes (acs_specs.py); value = 100 * sum(numerator cells) / sum(denominator cells); MOE of a share
by the ACS Handbook proportion formula (ratio formula when the radicand is negative); MOE of a sum = root of the sum of squared MOEs.
Suppression: universe < 100 persons -> value null, suppressed, reason low_n; universe 0 -> zero_population; API null/jam code -> api_no_estimate.
Rows keep the sibling field set (indicator_id ... table). Fine geographies publish ESTIMATES in the main files and the suppressed cells in
`..._suppressed_*` files, so stat-datawriter can decide on shard budget without losing the explicit reason rows.
Usage: python acs_pull.py [--years 2024] [--geos state,county,place,zcta,tract] [--dry]
"""
import argparse, collections, json, os, re, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import dd_common as d  # noqa: E402
import acs_specs  # noqa: E402
c = d.c

MIN_N = 100
STATE_COUNTY_YEARS = list(range(2015, 2025))
FINE_YEARS = [2019, 2024]
FINE_GEOS = ['place', 'zcta', 'tract']
MAX_BYTES = 15_000_000


def norm(label):
    """Older vintages (<= 2022) label parent rows 'Total!!Male!!' without the trailing colons newer vintages use: compare without colons."""
    return label.replace(':', '').replace('12-months', '12 months')


def nrx(rx):
    return re.sub(r'(?<!\?):', '', rx).replace('12-months', '12 months')


def label_map(year, table):
    try:
        v = c.variables(year, table)
    except c.CensusError as e:
        if year > 2011:
            raise
        # vintages 2009-2011 have no /groups/<table>.json: take the table from the vintage's variables.json (cached once, 10 MB)
        allv = d.get_json(f'https://api.census.gov/data/{year}/acs/acs5/variables.json')['variables']
        v = {k: x.get('label', '') for k, x in allv.items() if k.startswith(table + '_')}
        if not v:
            raise c.CensusError(404, f'{table} not in {year} variables.json')
    out = {}
    for k, l in v.items():
        if k.startswith(table + '_') and k.endswith('E') and not k.endswith('EA'):
            out[k] = norm(re.sub(r'^Estimate!!', '', l))
    return out


def resolve(spec, lm):
    def pick(rxs):
        vs = []
        for rx in rxs:
            hit = sorted(k for k, l in lm.items() if re.fullmatch(nrx(rx), l))
            if not hit:
                raise KeyError(f'{spec["id"]}: no variable matches {rx!r}')
            vs.extend(hit)
        return sorted(set(vs))
    num = pick(spec['num'])
    den = pick(spec['den']) if spec.get('den') else None
    return num, den


def shape(r, lvl, bridge):
    out = dict(r)
    if lvl == 'place':
        b = bridge.get(r['geography_id'])
        if b is None:
            return None
        out['place_fips'] = r['geography_id']; out['geography_id'] = b['city_id']; out['geography_name'] = b['name']
    if lvl == 'tract':
        out['tract_boundaries'] = '2010' if r['year'] <= 2019 else '2020'
    if lvl == 'zcta':
        out.pop('geography_name', None)
    order = ['indicator_id', 'indicator', 'domain', 'geography_id', 'place_fips', 'geography_level', 'geography_name', 'race_group', 'raceth_label',
             'value', 'unit', 'year', 'moe', 'numerator', 'denominator', 'suppressed', 'suppression_reason', 'low_reliability', 'reliability',
             'tract_boundaries', 'source', 'table']
    out = {k: out[k] for k in order if k in out and out[k] is not None or k == 'value'} | {k: v for k, v in out.items() if k not in order and v is not None}
    return out


def build_rows(year, geos, specs, notes):
    tables = sorted({s['table'] for s in specs})
    rows = collections.defaultdict(list)
    for tbl in tables:
        if tbl == 'B18135' and year < 2017:
            notes.append({'year': year, 'table': tbl, 'reason': 'not comparable: vintages 2015-2016 publish age bands under 18 / 18-64, 2017+ under 19 / 19-64; the older bands are NOT mixed into the same series'})
            continue
        try:
            lm = label_map(year, tbl)
        except c.CensusError as e:
            notes.append({'year': year, 'table': tbl, 'reason': 'table not published in this vintage', 'detail': str(e)[:120]})
            continue
        todo = []
        for s in specs:
            if s['table'] != tbl:
                continue
            try:
                num, den = resolve(s, lm)
            except KeyError as e:
                notes.append({'year': year, 'table': tbl, 'indicator': s['id'], 'reason': 'variable not found', 'detail': str(e)})
                continue
            todo.append((s, num, den))
        need = sorted({v for _, n, dd in todo for v in n + (dd or [])})
        vars_ = need + [v[:-1] + 'M' for v in need]
        for g in geos:
            try:
                data = c.acs(year, vars_, g)
            except c.CensusError as e:
                notes.append({'year': year, 'table': tbl, 'geo': g, 'reason': 'api error', 'detail': str(e)[:160]})
                continue
            for gid, rec in data.items():
                for s, num, den in todo:
                    gv = lambda vs, suf='': [c.num(rec.get(v[:-1] + suf if suf else v)) for v in vs]
                    ne, nm = gv(num), gv(num, 'M')
                    row = dict(indicator_id=s['id'], indicator=s['label'], domain=s['domain'], geography_id=gid, geography_level=g,
                               geography_name=c.geo_name(g, rec['NAME']), race_group=s.get('race_group', 'all'), raceth_label=s.get('race_label', 'All'), unit=s['unit'], year=year,
                               source=f'ACS5-{year}', table=tbl)
                    if s.get('median'):
                        est, moe = ne[0], nm[0]
                        if est is None:
                            row.update(value=None, suppressed=True, suppression_reason='api_no_estimate')
                        else:
                            row.update(value=round(est, 2), moe=None if moe is None else round(moe, 2), suppressed=False)
                            row['reliability'] = c.reliability(est, moe)
                            if row['reliability'] == 'low': row['low_reliability'] = True
                        rows[g].append(row); continue
                    de, dm = gv(den), gv(den, 'M')
                    if any(x is None for x in ne) or any(x is None for x in de):
                        row.update(value=None, suppressed=True, suppression_reason='api_no_estimate')
                        rows[g].append(row); continue
                    n_est, d_est = sum(ne), sum(de)
                    if d_est < MIN_N:
                        row.update(value=None, denominator=int(round(d_est)), suppressed=True,
                                   suppression_reason='zero_population' if d_est == 0 else 'low_n')
                        rows[g].append(row); continue
                    pct, moe = c.prop(n_est, c.sum_moe(nm), d_est, c.sum_moe(dm))
                    if pct is None or pct > 100.0001 or pct < -0.0001:
                        notes.append({'year': year, 'table': tbl, 'geo': g, 'gid': gid, 'indicator': s['id'], 'reason': 'value out of 0-100', 'detail': pct})
                        continue
                    pct = min(max(pct, 0.0), 100.0)
                    mo = None if moe is None else round(moe, 2)
                    row.update(value=round(pct, 2), moe=mo, numerator=int(round(n_est)), denominator=int(round(d_est)), suppressed=False)
                    rel = c.reliability(round(pct, 2), mo)
                    row['reliability'] = rel
                    if rel == 'low': row['low_reliability'] = True
                    rows[g].append(row)
    return rows


def chunk_write(prefix, rows_by_year, written):
    """Write rows to files <= MAX_BYTES, split by year then by size. Returns list of (file, nrows)."""
    for yr in sorted(rows_by_year):
        rows = rows_by_year[yr]
        i, cur, curb = 0, [], 0
        parts = []
        for r in rows:
            b = len(json.dumps(r, separators=(',', ':'), ensure_ascii=False)) + 1
            if cur and curb + b > MAX_BYTES:
                parts.append(cur); cur, curb = [], 0
            cur.append(r); curb += b
        if cur: parts.append(cur)
        for k, part in enumerate(parts):
            name = f'{prefix}_{yr}' + (f'_p{k+1}' if len(parts) > 1 else '') + '.json'
            path, nb = d.write_staged(name, part)
            written[name] = {'rows': len(part), 'bytes': nb, 'year': yr}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--years'); ap.add_argument('--geos'); ap.add_argument('--dry', action='store_true')
    a = ap.parse_args()
    specs = acs_specs.build()
    bridge = d.place_bridge()
    notes, written = [], {}
    sc_years = [int(y) for y in a.years.split(',')] if a.years else STATE_COUNTY_YEARS
    geos_all = a.geos.split(',') if a.geos else ['state', 'county'] + FINE_GEOS
    keep_sex_levels = {'state', 'county'}
    by = collections.defaultdict(lambda: collections.defaultdict(list))  # (level, suppressed) -> year -> rows
    for yr in sc_years:
        geos = [g for g in geos_all if (g in ('state', 'county') or yr in FINE_YEARS)]
        if not geos: continue
        # sex-split ids only at state and county (they would add 14 ids x thousands of fine cells for no race detail)
        rows = build_rows(yr, geos, specs, notes)
        for g, rs in rows.items():
            for r in rs:
                sid = next(s for s in specs if s['id'] == r['indicator_id'])
                if sid.get('sex') in ('Male', 'Female', 'male', 'female') and g not in keep_sex_levels:
                    continue
                r = shape(r, g, bridge)
                if r is None:
                    notes.append({'reason': 'place not in City:<Name> bridge', 'year': yr}); continue
                fine = g not in ('state', 'county')
                by[(g, bool(r.get('suppressed')) and fine)][yr].append(r)
        print(yr, {g: len(rs) for g, rs in rows.items()}, flush=True)
    if a.dry:
        return
    for (g, sup), ry in by.items():
        if g in ('state', 'county'):
            continue
        chunk_write(f'geo_indicators_disability_acs_{"suppressed_" if sup else ""}{g}', ry, written)
    # state + county: one file per 5-year block of vintages
    sc = collections.defaultdict(lambda: collections.defaultdict(list))
    for (g, sup), ry in by.items():
        if g in ('state', 'county'):
            for yr, rs in ry.items():
                sc[(2015, 2019) if yr <= 2019 else (2020, 2024)][yr].extend(rs)
    for (y0, y1), ry in sc.items():
        allrows = [r for yr in sorted(ry) for r in ry[yr]]
        i, cur, curb, parts = 0, [], 0, []
        for r in allrows:
            b = len(json.dumps(r, separators=(',', ':'), ensure_ascii=False)) + 1
            if cur and curb + b > MAX_BYTES:
                parts.append(cur); cur, curb = [], 0
            cur.append(r); curb += b
        if cur: parts.append(cur)
        for k, part in enumerate(parts):
            name = f'geo_indicators_disability_acs_state_county_{y0}_{y1}' + (f'_p{k+1}' if len(parts) > 1 else '') + '.json'
            path, nb = d.write_staged(name, part)
            written[name] = {'rows': len(part), 'bytes': nb, 'years': f'{y0}-{y1}'}
    summary = {'pulled_at': d.pulled_at(), 'files': written, 'notes': notes[:200], 'n_notes': len(notes), 'ids': len(specs)}
    os.makedirs(os.path.join(d.CACHE, 'out'), exist_ok=True)
    with open(os.path.join(d.CACHE, 'out', 'acs_pull_summary.json'), 'w', encoding='utf-8') as f:
        json.dump(summary, f, indent=1)
    print(json.dumps({k: v['rows'] for k, v in written.items()}, indent=1)); print('notes', len(notes))


if __name__ == '__main__':
    main()
