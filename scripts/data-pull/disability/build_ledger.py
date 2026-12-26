"""Coverage ledger + shard-cost report for topic-disability-dd.

Inputs: every staged public/data/geo_indicators_disability_*.json (all parts: acs, pums, dhds, places, vehss, idea, benefits, hcbs_dd, nsch) and the partial ledgers written by
the part scripts via dd_common.append_ledger (scripts/data-pull/.cache/disability/ledger/*.csv), plus the curated gap rows in GAPS below.
Outputs: fix-reports/coverage-ledger-disability-dd.csv (one row per measure family x geography level x race group x year range: status loaded | partially loaded | suppressed |
not publicly published | restricted | not yet pulled), fix-reports/disability-dd-shard-cost.json (rows and estimated gzip KB per level if integrated).
Usage: python build_ledger.py
"""
import collections, csv, glob, json, os, re, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import dd_common as d  # noqa: E402

GZ = {'state': 7.1, 'county': 7.5, 'place': 8.4, 'zcta': 9.0, 'tract': 9.0}   # gz bytes per row, integration-runbook section 5


def family(iid):
    m = re.match(r'^acs5_([bc]\d{5})_(.+?)(_(?:under18|under19|18_64|19_64|65plus|male|female))?(_pct)?$', iid)
    if m:
        return f'ACS {m.group(1).upper()} {m.group(2).replace("_", " ")}'
    if iid.startswith('dd.dhds.prev.'):
        p = iid.split('.')
        return f'DHDS prevalence {p[3]}' + (f' ({p[4].replace("_", " ")})' if len(p) > 4 else '')
    if iid.startswith('dd.dhds.health.'):
        p = iid.split('.')
        return 'DHDS health: ' + p[3].replace('_', ' ')
    if iid.startswith('places_'):
        return 'PLACES ' + iid.replace('places_', '').replace('_pct', '').replace('_', ' ')
    if iid.startswith('dd.vehss.'):
        return 'VEHSS ' + iid.replace('dd.vehss.', '').replace('.', ' ')
    p = iid.split('.')
    return ' '.join(p[:3]) if iid.startswith('dd.') else iid


def main():
    rows_by = collections.defaultdict(lambda: [0, 0, set(), ''])   # (family, level, race) -> published, suppressed, years, source
    shard = collections.defaultdict(lambda: collections.Counter())  # level -> geo id -> rows
    shard_pub = collections.defaultdict(lambda: collections.Counter())
    files = {}
    for fp in sorted(glob.glob(os.path.join(d.OUT, 'geo_indicators_disability_*.json'))):
        rs = json.load(open(fp, encoding='utf-8'))
        files[os.path.basename(fp)] = len(rs)
        for r in rs:
            k = (family(r['indicator_id']), r['geography_level'], r['race_group'])
            e = rows_by[k]
            if r.get('suppressed'): e[1] += 1
            else: e[0] += 1
            e[2].add(int(str(r['year'])[:4])); e[3] = e[3] or str(r.get('source', ''))
            shard[r['geography_level']][r['geography_id']] += 1
            if not r.get('suppressed'): shard_pub[r['geography_level']][r['geography_id']] += 1
    led = []
    for (fam, lvl, race), (pub, sup, yrs, src) in sorted(rows_by.items()):
        status = 'loaded' if pub and not sup else 'partially loaded' if pub else 'suppressed'
        led.append(dict(topic='disability_dd', measure=fam, geography_level=lvl, race_group=race, year_range=f'{min(yrs)}-{max(yrs)}' if len(yrs) > 1 else str(min(yrs)), status=status,
                        n_cells=pub, source=src, note=f'{sup} source-suppressed or low-n cells staged with reasons' if sup else ''))
    # partial ledgers of the other parts
    for fp in sorted(glob.glob(os.path.join(d.CACHE, 'ledger', '*.csv'))):
        for r in csv.DictReader(open(fp, encoding='utf-8')):
            r['topic'] = r.get('topic') or 'disability_dd'
            r['note'] = (r.get('note') or '') + f' [part {os.path.basename(fp)[:-4]}]'
            led.append(r)
    # curated gap rows (what the sources do not publish)
    for g in GAPS:
        led.append(dict(topic='disability_dd', **g))
    cols = ['topic', 'measure', 'geography_level', 'race_group', 'year_range', 'status', 'n_cells', 'source', 'note']
    out = os.path.join(d.LEDGER_DIR, 'coverage-ledger-disability-dd.csv')
    with open(out, 'w', encoding='utf-8', newline='') as f:
        w = csv.DictWriter(f, fieldnames=cols)
        w.writeheader()
        for r in led: w.writerow({k: r.get(k, '') for k in cols})
    cost = {'estimated_gz_bytes_per_row': GZ, 'files': files, 'levels': {}}
    for lvl, ctr in shard.items():
        mx = ctr.most_common(1)[0]
        mxp = shard_pub[lvl].most_common(1)[0] if shard_pub[lvl] else (None, 0)
        cost['levels'][lvl] = dict(geographies=len(ctr), total_rows_incl_suppressed=sum(ctr.values()), total_rows_published=sum(shard_pub[lvl].values()),
                                   max_rows_in_one_shard=dict(geography_id=mx[0], rows=mx[1], est_gz_kb=round(mx[1] * GZ[lvl] / 1024, 1)),
                                   max_published_rows_in_one_shard=dict(geography_id=mxp[0], rows=mxp[1], est_gz_kb=round(mxp[1] * GZ[lvl] / 1024, 1)))
    with open(os.path.join(d.LEDGER_DIR, 'disability-dd-shard-cost.json'), 'w', encoding='utf-8') as f:
        json.dump(cost, f, indent=1)
    print(len(led), 'ledger rows ->', out); print(json.dumps(cost['levels'], indent=1))


GAPS = [
    dict(measure='ACS 5-year vintages 2006-2010 and 2007-2011 (all disability tables and B18101 by race)', geography_level='all', race_group='all', year_range='2010-2011', status='not yet pulled', n_cells=0,
         source='Census API /data/2010 and /2011/acs/acs5 variables.json: 0 B18 variables', note='The API serves no disability tables for the 2009-2011 vintages; the data exist only as Summary File downloads (sequence files with 2000 tract boundaries). First API vintage is 2012 (2008-2012). Decision needed whether to parse the 2006-2010 and 2007-2011 Summary Files'),
    dict(measure='ACS PUMS vintages 2010-2011 (disability by race)', geography_level='state', race_group='all but all', year_range='2010-2011', status='not publicly published', n_cells=0,
         source='Census API /data/<yr>/acs/acs5/pums/variables.json', note='No DIS, DEAR, DEYE, DREM, DPHY, DDRS or DOUT variables in the 2010 and 2011 PUMS on the API'),
    dict(measure='ACS tract vintages 2010-2012 (2000 tract boundaries)', geography_level='tract', race_group='all', year_range='2010-2012', status='not yet pulled', n_cells=0,
         source='Census API acs5 2012 vintage', note='Tract ids of vintage 2012 and earlier are 2000 tracts: not in public/data/geo_crosswalk.json; staged from vintage 2013 (2010 boundaries)'),
    dict(measure='ACS fine-geography suppressed cells for back-filled vintages (2012-2018, 2020-2023)', geography_level='place/zcta/tract', race_group='all', year_range='2012-2023', status='suppressed', n_cells=0,
         source='scripts/data-pull/.cache/disability/out/acs_backfill_summary.json', note='Counts per reason are in the summary; explicit suppressed rows exist only for the 2019 and 2024 vintages to protect file volume'),
    dict(measure='CDC VEHSS Nebraska years other than 2024', geography_level='state', race_group='all', year_range='2019-2022', status='not publicly published', n_cells=0,
         source='data.cdc.gov qeru-k2y2 (state NE rows)', note='2019, 2021 and 2022 Nebraska rows hold eye-disease prevalence (macular degeneration, diabetic eye disease, glaucoma), not visual function; visual function exists for 2024 only'),
    dict(measure='CDC DHDS before 2016', geography_level='state', race_group='all', year_range='2010-2015', status='not publicly published', n_cells=0,
         source='data.cdc.gov k62p-6esq (Nebraska rows 2016-2022)', note='The open DHDS table starts at data year 2016; BRFSS disability items for 2011-2015 are in the already-loaded brfss_q.* series'),
    dict(measure='ACS tables B18108-B18119, B18122-B18129, B18132-B18134', geography_level='all', race_group='all', year_range='2012-2024', status='not publicly published', n_cells=0,
         source='Census API /acs/acs5/groups.json (vintages 2012, 2015, 2018 and 2024 listed)', note='These table numbers do not exist in the ACS: the disability family is B18101-B18107, B18135, B18140, C18108, C18120, C18121, C18130, C18131'),
    dict(measure='ACS B18102-B18107, B18135, B18140, C18108, C18120, C18121, C18130, C18131 by race', geography_level='county/place/zcta/tract', race_group='all but all', year_range='2015-2024', status='not publicly published', n_cells=0,
         source='Census API /groups/<table><A-I> returns 404 for every table except B18101', note='No race iteration exists: race detail for disability type is available only from PUMS microdata (state and the Douglas, Lancaster, Sarpy PUMA areas staged; other counties share multi-county PUMAs)'),
    dict(measure='Disability type / employment / poverty / insurance by race for the other 90 counties, places, ZIPs, tracts', geography_level='county/place/zcta/tract', race_group='black,white,hispanic,asian,aian,nhpi,multiracial,other', year_range='2019-2024', status='not publicly published', n_cells=0,
         source='ACS PUMS: smallest geography is the PUMA (14 in Nebraska)', note='Rural race-specific disability type is not published at any county; the all-race table values are staged for every county'),
    dict(measure='ACS B18135 age bands under 18 / 18-64 (vintages 2015-2016)', geography_level='all', race_group='all', year_range='2015-2016', status='not yet pulled', n_cells=0,
         source='Census API B18135 labels', note='Vintages 2015-2016 use different age bands (under 18, 18-64) than 2017+ (under 19, 19-64): not mixed into one series'),
    dict(measure='ACS 1-year disability (B18101, B18101A-I) for Douglas, Lancaster, Sarpy and the state', geography_level='state/county', race_group='all,black,white,hispanic,asian', year_range='2015-2024', status='not yet pulled', n_cells=0,
         source='Census API /acs/acs1', note='1-year files cover only counties of 65,000+ residents and have no 2020 vintage; 5-year is staged for all geographies; 1-year state/large-county trend not staged in this pass'),
    dict(measure='ACS PUMS: independent living (age 15-17), detailed race (RAC2P), ancestry (ANC1P), black alone-or-in-combination', geography_level='state', race_group='black detail', year_range='2019-2024', status='not yet pulled', n_cells=0,
         source='Census API /acs/acs5/pums', note='Available in the microdata; not staged: no canonical race slug for alone-or-in-combination or for detailed groups, and Nebraska samples under 100 persons per cell'),
    dict(measure='PLACES age-adjusted prevalence', geography_level='tract/zcta', race_group='all', year_range='2021-2023', status='not publicly published', n_cells=0,
         source='CDC PLACES tract and ZCTA datasets (2023-2025 releases)', note='PLACES publishes age-adjusted prevalence only for county and place; tract and ZCTA have crude prevalence only'),
    dict(measure='PLACES disability measures other data years (2019, 2020)', geography_level='all', race_group='all', year_range='2019-2020', status='not publicly published', n_cells=0,
         source='CDC PLACES 2020-2022 releases (dv4u-3x3q, pqpp-u99h, duw2-7jbt and place/tract/zcta twins)', note='The 2020, 2021 and 2022 releases contain no disability measures for Nebraska; each of the 2023, 2024 and 2025 releases holds one data year (2021, 2022, 2023)'),
    dict(measure='PLACES / VEHSS by race', geography_level='county/place/tract/zcta', race_group='all but all', year_range='2021-2024', status='not publicly published', n_cells=0,
         source='CDC PLACES; CDC VEHSS qeru-k2y2', note='PLACES has no race detail. VEHSS models race for Black, Hispanic, White and Other only (no Asian, AIAN or NHPI strata)'),
    dict(measure='DHDS county, place and ZIP detail', geography_level='county/place/zcta/tract', race_group='all', year_range='2016-2022', status='not publicly published', n_cells=0,
         source='CDC DHDS (data.cdc.gov k62p-6esq): state and HHS-region rows only', note='No sub-state geography'),
    dict(measure='DHDS health indicators by age group, sex and veteran status (adults with disability)', geography_level='state', race_group='all', year_range='2016-2022', status='partially loaded', n_cells=0,
         source='CDC DHDS', note='About 4,000 age/sex/veteran strata of the health indicators are in the cached raw file but not staged (no age/sex dimension on the site); race and overall strata are staged'),
    dict(measure='DHDS 2023 and later', geography_level='state', race_group='all', year_range='2023-2025', status='not publicly published', n_cells=0,
         source='CDC DHDS dataset last data year 2022 for Nebraska', note='BRFSS 2023-2025 disability items are in the already-loaded BRFSS prevalence series (brfss_q.*), not in DHDS'),
    dict(measure='CDC autism prevalence by county (ASD, 7 states)', geography_level='county', race_group='all', year_range='2018', status='not publicly published', n_cells=0,
         source='data.cdc.gov 7vg3-e5u2', note='Nebraska is not one of the seven states (0 Nebraska rows)'),
    dict(measure='CDC ADDM autism prevalence (8-year-olds)', geography_level='state', race_group='all', year_range='2000-2022', status='not publicly published', n_cells=0,
         source='CDC ADDM network', note='No Nebraska row in any open data.cdc.gov autism table (7vg3-e5u2 has 0 Nebraska rows; 9mw4-6adp is a literature table). The ADDM site list on cdc.gov could not be fetched (HTTP 403 to automated clients), so site status is unverified'),
    dict(measure='KIDS COUNT disability and special-needs indicators', geography_level='state/county', race_group='all', year_range='-', status='restricted', n_cells=0,
         source='datacenter.aecf.org', note='robots.txt disallows /rawdata and /index for automated clients: not fetched; the project holds no licensed export'),
    dict(measure='CDC WONDER disability-related causes', geography_level='all', race_group='all', year_range='-', status='restricted', n_cells=0,
         source='wonder.cdc.gov API', note='Automated access blocked/terms not confirmable (see topic-cancer); disability is not a cause-of-death category'),
    dict(measure='CDC EHDI newborn hearing screening and early intervention', geography_level='state', race_group='all', year_range='-', status='restricted', n_cells=0,
         source='cdc.gov/ehdi', note='cdc.gov pages answer 403 to automated clients; data are Excel downloads: manual export needed'),
    dict(measure='BRFSS pooled multi-year microdata disability by race (rural pools)', geography_level='state', race_group='all', year_range='2013-2025', status='restricted', n_cells=0,
         source='cdc.gov BRFSS XPT files', note='XPT downloads return HTTP 403 to automated clients (topic-cancer finding); DHDS holds the published race strata'),
]

if __name__ == '__main__':
    main()
