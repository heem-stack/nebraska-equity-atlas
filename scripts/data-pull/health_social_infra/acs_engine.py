"""Spec-driven ACS 5-year pull engine (Census Data API) for one source table (or one race-iterated family).

Usage from a per-table script:   engine.main(SPEC)
  python pull_c27001.py [--years 2023,2024] [--geos state,county]
Output: scripts/data-pull/.cache/health_social_infra/out/<spec name>.json  (rows + provenance + skip log)
Nothing is written to public/data here; assemble.py does that.
"""
import argparse, concurrent.futures as cf, json, os, re, sys
sys.path.insert(0, os.path.dirname(__file__))
import _common as c

OUT_CACHE = os.path.join(c.CACHE, 'out')
DEFAULT_YEARS = list(range(2015, 2025))
DEFAULT_GEOS = ['state', 'county', 'place', 'zcta']
ZCTA_UNIVERSE = {z['zip'] for z in json.load(open(os.path.join(c.OUT, 'geo_zip_crosswalk.json'), encoding='utf-8-sig'))['zips'] if z['status'] == 'zcta_current'}  # 586 current NE ZCTAs
MIN_N = 100  # small-n suppression: universe (persons/households/families) below this -> value withheld


def _var_names(table, items, labels):
    """Resolve num/den spec items -> list of estimate variable names (E)."""
    out = []
    for it in items:
        if isinstance(it, int):
            out.append(f'{table}_{it:03d}E')
        else:  # regex on label
            rx = re.compile(it)
            hits = [k for k, l in labels.items() if k.endswith('E') and k.startswith(table + '_') and rx.search(l)]
            if not hits:
                raise KeyError(f'no variable in {table} matching {it!r}')
            out.extend(sorted(hits))
    return out


def run(spec, years=None, geos=None):
    years = years or spec.get('years', DEFAULT_YEARS)
    geos = geos or spec.get('geos', DEFAULT_GEOS)
    name = spec['name']
    rows, skips, prov = [], [], []
    tasks = []
    for yr in years:
        for ts in spec['tables']:  # [{'table':'C27001','iterated':True} | {'table':'B22003','race':('all','All')}]
            if ts.get('iterated'):
                variants = [(ts['table'] + sfx, (slug, lab), basis) for sfx, slug, lab, basis in c.RACE_ITER]
            elif ts.get('sum_all'):
                # race-iterated table with no all-race counterpart in the same universe (e.g. B28009 = persons in
                # households): the 'All' row is the sum of the seven race-alone tables A..G (a true partition).
                variants = [(tuple(ts['table'] + x for x in 'ABCDEFG'), c.ALL_RACE, 'All = sum of race-alone tables A..G')]
            else:
                variants = [(ts['table'], c.ALL_RACE, 'All persons/households')]
            for tbl, (code, lab), basis in variants:
                tasks.append((yr, tbl, code, lab, basis, ts))

    # --- stage 1: variable metadata per (year, table); skip tables not published that year
    meta = {}
    def getmeta(yr, tbl):
        try:
            return (yr, tbl), c.variables(yr, tbl)
        except c.CensusError as e:
            return (yr, tbl), str(e)
    flat = sorted({(t[0], x) for t in tasks for x in (t[1] if isinstance(t[1], tuple) else (t[1],))})
    with cf.ThreadPoolExecutor(4) as ex:
        for k, v in ex.map(lambda t: getmeta(t[0], t[1]), flat):
            meta[k] = v

    work = []
    for (yr, tbl, code, lab, basis, ts) in tasks:
        tl = tbl if isinstance(tbl, tuple) else (tbl,)
        m = meta[(yr, tl[0])]
        if any(isinstance(meta[(yr, x)], str) for x in tl):
            skips.append({'year': yr, 'table': str(tbl), 'reason': 'table not published in this vintage', 'detail': str(m)[:120]})
            continue
        # resolve every indicator for this table/year; validate numbering with label checks
        resolved = []
        ok = True
        for ind in spec['indicators']:
            if ind.get('only_table') and ind['only_table'] != ts['table']:
                continue
            tb0 = tl[0]
            try:
                num = _var_names(tb0, ind['num'], m)
                den = _var_names(tb0, ind['den'], m)
            except KeyError as e:
                skips.append({'year': yr, 'table': str(tbl), 'indicator': ind['id'], 'reason': 'variable not found', 'detail': str(e)})
                continue
            bad = None
            for n, rx in ind.get('checks', {}).items():
                lbl = m.get(f'{tb0}_{n:03d}E')
                if lbl is None or not re.search(rx.replace(':', ''), lbl.replace(':', ''), re.I):  # trailing colons differ across vintages
                    bad = f'{tb0}_{n:03d} label {lbl!r} !~ {rx!r}'
            if bad:
                skips.append({'year': yr, 'table': str(tbl), 'indicator': ind['id'], 'reason': 'label check failed', 'detail': bad})
                continue
            resolved.append((ind, num, den))
        if resolved:
            work.append((yr, tbl, code, lab, basis, resolved))

    def fetch(w):
        yr, tbl, code, lab, basis, resolved = w
        tl = tbl if isinstance(tbl, tuple) else (tbl,)
        res = {}
        for g in geos:
            per = []
            for t in tl:
                need = set()
                for _, num, den in resolved:
                    need.update(v.replace(tl[0], t, 1) for v in num); need.update(v.replace(tl[0], t, 1) for v in den)
                vs = sorted(need) + sorted(v[:-1] + 'M' for v in need)
                try:
                    per.append(c.acs(yr, vs, g))
                except c.CensusError as e:
                    per = str(e); break
            res[g] = per
        return w, res

    with cf.ThreadPoolExecutor(int(os.environ.get('PULL_THREADS', '4'))) as ex:
        for w, res in ex.map(fetch, work):
            yr, tbl, code, lab, basis, resolved = w
            tl = tbl if isinstance(tbl, tuple) else (tbl,)
            tcode = tbl if isinstance(tbl, str) else tl[0][:-1] + '(A-G)'
            for g, per in res.items():
                if isinstance(per, str):
                    skips.append({'year': yr, 'table': str(tbl), 'geo': g, 'reason': 'api error', 'detail': per[:160]})
                    continue
                zseen = set()
                for gid in per[0]:
                    rec0 = per[0][gid]
                    for ind, num, den in resolved:
                        recs = [(t, p.get(gid)) for t, p in zip(tl, per)]
                        def pick(names, suffix=''):
                            out = []
                            for t, rec in recs:
                                for v in names:
                                    vv = v.replace(tl[0], t, 1)
                                    out.append(c.num(None if rec is None else rec.get(vv[:-1] + suffix if suffix else vv)))
                            return out
                        ne, nm, de, dm = pick(num), pick(num, 'M'), pick(den), pick(den, 'M')
                        rec = rec0
                        if any(x is None for x in ne) or any(x is None for x in de):
                            pct = moe = None; n = None
                        else:
                            n = sum(de)
                            pct, moe = c.prop(sum(ne), c.sum_moe(nm), n, c.sum_moe(dm))
                        small = n is None or n < spec.get('min_n', MIN_N)
                        sup = small or pct is None
                        reason = None
                        if sup:
                            reason = ('api_no_estimate' if n is None else 'zero_population' if n == 0
                                      else 'low_n' if n < spec.get('min_n', MIN_N) else 'api_no_estimate')
                        if sup and g in ('place', 'tract') and not os.environ.get('KEEP_SUPP'):
                            continue  # keep place/tract files lean (ZCTA + state/county carry explicit suppressed rows)
                        if pct is not None and not sup:
                            # a share can never exceed 100: clip float noise, flag anything materially above
                            if pct > 100.0001 or pct < -0.0001:
                                skips.append({'year': yr, 'table': str(tbl), 'geo': g, 'gid': gid, 'indicator': ind['id'], 'reason': 'value out of 0-100', 'detail': round(pct, 3)})
                                continue
                            pct = min(max(pct, 0.0), 100.0)
                        mo = None if (sup or moe is None) else round(moe, 2)
                        row = {
                            'indicator_id': ind['id'], 'indicator': ind['label'], 'domain': ind['domain'],
                            'geography_id': gid, 'geography_level': g,
                            'geography_name': c.geo_name(g, rec['NAME']), 'race_group': code, 'raceth_label': lab,
                            'value': None if sup else round(pct, 2), 'unit': 'percent', 'year': yr, 'moe': mo,
                            'numerator': None if n is None or pct is None else int(round(sum(ne))),
                            'denominator': None if n is None else int(round(n)),
                            'suppressed': bool(sup), 'source': f'ACS5-{yr}', 'table': tcode,
                            'reliability': None if sup else c.reliability(round(pct, 2), mo),
                        }
                        if sup: row['suppression_reason'] = reason
                        rows.append(row)
                        if g == 'zcta': zseen.add((ind['id'], code, gid))
                if g == 'zcta':
                    # explicit rows for every current Nebraska ZCTA the API did not return for this vintage/table:
                    # never silently dropped, never zero-filled (docs/data-standard.md section 1.3)
                    returned = set(per[0])
                    for ind, num, den in resolved:
                        for z in sorted(ZCTA_UNIVERSE | returned):
                            if (ind['id'], code, z) in zseen: continue
                            why = 'zcta_not_defined_for_vintage' if (z not in returned and yr < 2020) else 'api_no_estimate'
                            rows.append({'indicator_id': ind['id'], 'indicator': ind['label'], 'domain': ind['domain'],
                                         'geography_id': z, 'geography_level': 'zcta', 'race_group': code, 'raceth_label': lab,
                                         'value': None, 'unit': 'percent', 'year': yr, 'moe': None, 'numerator': None,
                                         'denominator': None, 'suppressed': True, 'source': f'ACS5-{yr}', 'table': tcode,
                                         'suppression_reason': why})
            prov.append({'year': yr, 'table': str(tbl), 'race': lab, 'race_basis': basis,
                         'endpoint': f"https://api.census.gov/data/{yr}/acs/acs5", 'geos': geos})
    os.makedirs(OUT_CACHE, exist_ok=True)
    out = {'name': name, 'pulled_at': c.pulled_at(), 'dataset': 'ACS 5-Year Detailed Tables (api.census.gov)',
           'min_n': spec.get('min_n', MIN_N), 'years': years, 'geos': geos, 'rows': rows, 'skips': skips, 'provenance': prov}
    fname = name if (geos == DEFAULT_GEOS and years == DEFAULT_YEARS) else f"{name}__{'+'.join(geos)}_{years[0]}-{years[-1]}"
    with open(os.path.join(OUT_CACHE, fname + '.json'), 'w', encoding='utf-8') as f:
        json.dump(out, f)
    print(f'{name}: {len(rows)} rows, {len(skips)} skips, years={years[0]}-{years[-1]}, geos={geos}')
    return out


def main(spec):
    ap = argparse.ArgumentParser()
    ap.add_argument('--years'); ap.add_argument('--geos')
    a = ap.parse_args()
    run(spec, [int(y) for y in a.years.split(',')] if a.years else None, a.geos.split(',') if a.geos else None)
