"""Writes the manifest, the indicator metadata and the coverage ledger from the STAGED files (public/data/geo_indicators_workforce_lehd_*.json).
Streams one file at a time. Outputs: scripts/data-pull/manifests/workforce_jobs_lehd.json, workforce_jobs_lehd_indicator_metadata.json and
fix-reports\\coverage-ledger-workforce-jobs-lehd.csv. Usage: python build_meta_ledger.py"""
import collections, csv, glob, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C
import meta as M

FIX = r'C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports'
SCRIPT = {'qwi': 'scripts/data-pull/workforce_jobs/lehd/qwi_pull.py + qwi_build.py', 'lodes': 'scripts/data-pull/workforce_jobs/lehd/lodes_download.py + lodes_build.py',
          'j2j': 'scripts/data-pull/workforce_jobs/lehd/j2j_build.py'}
SRC = {'qwi': 'Census LEHD QWI, api.census.gov/data/timeseries/qwi/{rh,sa} (release R2026Q4)', 'lodes': 'LEHD LODES8 Nebraska files, lehd.ces.census.gov/data/lodes/LODES8/ne',
       'j2j': 'LEHD J2J, lehd.ces.census.gov/data/j2j/latest_release/ne (R2026Q4)'}


def main():
    files = sorted(glob.glob(os.path.join(C.OUT, 'geo_indicators_workforce_lehd_*.json')))
    man, cov = {}, {}
    cell = collections.defaultdict(lambda: {'years': set(), 'valued': 0, 'supp': 0, 'races': set(), 'files': set(), 'measures': set(), 'reasons': collections.Counter()})
    for f in files:
        fn = os.path.basename(f)
        rows = json.load(open(f, encoding='utf-8'))
        fam = 'qwi' if '_qwi_' in fn else ('lodes' if '_lodes_' in fn else 'j2j')
        man[fn] = {'rows': len(rows), 'valued_rows': sum(1 for r in rows if r['value'] is not None), 'bytes': os.path.getsize(f), 'gz_kb': C.gz_kb(rows),
                   'source': SRC[fam], 'script': SCRIPT[fam], 'indicators': sorted({r['indicator_id'] for r in rows}), 'geo_levels': sorted({r['geo_type'] for r in rows}),
                   'years': sorted({r['year'] for r in rows}), 'pulled_at': C.now()}
        for r in rows:
            c = cell[(r['indicator_id'], r['geo_type'])]
            c['years'].add(r['year']); c['files'].add(fn); c['races'].add(r['race_group'])
            if r.get('measure'): c['measures'].add(r['measure'])
            if r['value'] is None:
                c['supp'] += 1; c['reasons'][r.get('suppression_reason', 'n/a')] += 1
            else:
                c['valued'] += 1
        print('read', fn, len(rows), file=sys.stderr, flush=True)
    manifest = {'domain': 'workforce_jobs_lehd', 'topic': 'Workforce and jobs: LEHD (QWI, LODES, J2J)', 'pulled_at': C.now(), 'files': man, 'entries': [
        {'output_file': k, 'source': v['source'], 'vintages': v['years'], 'geo_levels': v['geo_levels'], 'indicators': v['indicators'], 'script': v['script'], 'row_count': v['rows'],
         'pulled_at': v['pulled_at']} for k, v in man.items()]}
    C.write_json(os.path.join(C.MANIFEST_DIR, 'workforce_jobs_lehd.json'), manifest)
    md = M.dump()
    byid = collections.defaultdict(lambda: {'rows': 0, 'valued_rows': 0, 'years': set(), 'levels': set(), 'races': set(), 'files': set()})
    for (i, lv), c in cell.items():
        b = byid[i]; b['rows'] += c['valued'] + c['supp']; b['valued_rows'] += c['valued']; b['years'] |= c['years']; b['levels'].add(lv); b['races'] |= c['races']; b['files'] |= c['files']
    for i, e in md.items():
        b = byid.get(i)
        e['files'] = sorted(b['files']) if b else []
        e['coverage'] = {'rows': b['rows'], 'valued_rows': b['valued_rows'], 'years': [min(b['years']), max(b['years'])], 'geography_levels': sorted(b['levels']), 'race_groups': sorted(b['races'])} if b else {}
        e['vintage'] = 'QWI/J2J release R2026Q4' if i.startswith(('qwi', 'j2j')) else 'LODES8 vintage 2026-10-14'
        e['estimate_type'] = 'administrative (UI wage records) with confidentiality protection' if i.startswith(('qwi', 'j2j')) else 'administrative with synthetic-data noise infusion'
        e['precision_basis'] = 'source_publishes_none'   # noise-infused / synthetic counts: the source publishes no standard error or margin
    C.write_json(os.path.join(C.MANIFEST_DIR, 'workforce_jobs_lehd_indicator_metadata.json'), md)
    # ledger
    path = os.path.join(FIX, 'coverage-ledger-workforce-jobs-lehd.csv')
    with open(path + '.tmp', 'w', newline='', encoding='utf-8') as fh:
        w = csv.writer(fh)
        w.writerow(['measure_id', 'measure_label', 'geography_level', 'race_groups', 'first_year', 'last_year', 'years_missing_in_range', 'status', 'n_cells_valued', 'n_cells_suppressed',
                    'suppression_reasons', 'source', 'note'])
        for (i, lv), c in sorted(cell.items()):
            ys = sorted(c['years']); full = set(range(ys[0], ys[-1] + 1)); miss = sorted(full - set(ys))
            st = 'loaded' if c['supp'] == 0 else 'partially loaded (some cells suppressed by the source)'
            note = ''
            if i in ('qwi_avg_employment', 'qwi_avg_monthly_earnings', 'qwi_hires', 'qwi_separations', 'qwi_turnover_rate', 'qwi_avg_employment_by_industry', 'qwi_avg_monthly_earnings_by_industry'):
                note = 'EXISTING id: this file set adds 2010-2014 only; 2015-2025 are in the existing site files. Private-sector ownership (A05).'
            if i in ('lodes_jobs_by_residence', 'lodes_jobs_by_workplace'):
                note = 'EXISTING id: this file set adds 2010-2014 (county, place, tract, ZCTA) and the state total 2010-2024.'
            w.writerow([i, M.label(i), lv, ';'.join(sorted(c['races'])), ys[0], ys[-1], ';'.join(map(str, miss)), st, c['valued'], c['supp'],
                        ';'.join(f'{k}:{v}' for k, v in c['reasons'].items()), SRC['qwi' if i.startswith('qwi') else 'lodes' if i.startswith('lodes') else 'j2j'], note])
        extra = [
            ('qwi_msa_wia', 'QWI by metro/micropolitan area and workforce investment area', 'cbsa/wia', 'all;race x ethnicity', '', '', '', 'not staged: site has no CBSA/WIA level', 0, 0, '', SRC['qwi'], 'API publishes 13 Nebraska MSA/micro areas (geography 13100, 18100, ...) and WIA (3 areas return no data via the API for WIA); the lint/registry has no cbsa level. County rows cover the same workers.'),
            ('qwi_industry_3_4_digit', 'QWI employment and earnings by 3-, 4-, 5-, 6-digit NAICS', 'state;county', 'all;race x ethnicity', 2010, 2026, '', 'available, not staged (shard budget)', 0, 0, '', SRC['qwi'], 'CSV/API publish NAICS subsector and detailed industry; about 95 subsectors x 16 years x 8 race groups would add >10,000 state rows against 71 KB headroom. Re-run qwi_pull with the industry list to stage after the state-shard split.'),
            ('qwi_firm_size_age', 'QWI by firm size and firm age', 'state;county', 'all', 1999, 2026, '', 'available, not staged (shard budget)', 0, 0, '', SRC['qwi'], 'dataset sa/rh with firmsize (F1-F5) and firmage (F0-F5) at state level; not crossed with race; deferred.'),
            ('qwi_race_x_sex_age_edu', 'QWI race crossed with sex, age or education', 'any', '', '', '', '', 'not publicly published', 0, 0, '', SRC['qwi'], 'The rh dataset has no sex/age/education cross; sa has no race. Only race (rh) or sex/age/education (sa) is published, never both.'),
            ('lodes_od_commute_flows', 'LODES origin-destination (home-work) job flows', 'block->tract/county', 'age/earnings/industry class (no race)', 2010, 2024, '', 'available, not staged', 0, 0, '', SRC['lodes'], 'OD main/aux files exist for NE every year 2002-2024 (~4 MB each) but publish no race cross-tab; flows are county-to-county pairs, not a shard-able geography row.'),
            ('lodes_segments_tract_zcta_place', 'LODES age/earnings/industry-class x race at tract, ZCTA and place', 'tract;zcta;place', 'all races', 2010, 2024, '', 'available, not staged (thin and noisy)', 0, 0, '', SRC['lodes'], 'Built only for state and county: most place/tract cells hold fewer than 5 jobs per race and band (noise-infused). The builder takes --segment-levels to stage them.'),
            ('lodes_composition_tract_zcta', 'LODES industry/education/sex at tract and ZCTA', 'tract;zcta', 'all', 2010, 2024, '', 'available, not staged', 0, 0, '', SRC['lodes'], 'Built for state, county, place; --compose-levels adds tract and zcta.'),
            ('lodes_jobtypes_JT01_05', 'LODES job types (primary, federal, private, etc.)', 'any', 'all races', 2010, 2024, '', 'available, not staged', 0, 0, '', SRC['lodes'], 'JT00 (all jobs) only; other job types are separate files.'),
            ('pseo', 'Post-Secondary Employment Outcomes', 'institution', 'all;race', '', '', '', 'not publicly published for Nebraska', 0, 0, '', 'lehd.ces.census.gov/data/pseo/latest_release', 'Nebraska is not a PSEO partner state: no ne/ folder; pseo_all_partners.txt and pseo_all_institutions.csv list no Nebraska institution (checked R2026Q2).'),
            ('veo', 'Veteran Employment Outcomes', 'state of employment', 'all veterans (race only nationally)', '', '', '', 'available, not staged', 0, 0, '', 'lehd.ces.census.gov/data/veo/latest_release', 'Experimental; veogs.csv has a row for state 31 by service branch and cohort, race detail (veorh) is national only; deferred as out of the race-specific scope.'),
            ('j2j_sex_age_edu_firm', 'J2J by sex, age, education, firm age and size', 'state', 'all', 2000, 2025, '', 'available, not staged', 0, 0, '', SRC['j2j'], 'Files j2j_ne_sa/se/d_*: state level, not crossed with race.'),
            ('j2j_metro_od', 'J2J metro-area and origin-destination flows', 'cbsa', 'all', 2000, 2025, '', 'available, not staged', 0, 0, '', SRC['j2j'], 'metro/ and j2jod/ folders; no CBSA level on the site.'),
        ]
        extra += [
            ('qwi_total_payroll', 'QWI total quarterly payroll', 'state;county', 'all;race x ethnicity', 1999, 2026, '', 'not publicly published', 0, 0, '', SRC['qwi'], 'The Payroll variable carries status flag 5 (suppressed) in every quarter and cell of the rh/sa releases (checked in the CSV: all rows empty): the Census does not publish payroll in these tables.'),
            ('qwi_latest_quarter_earnings', 'QWI average monthly earnings, newest quarter (2026 Q1)', 'state;county', 'all;race x ethnicity', 2026, 2026, '', 'not yet available', 0, 0, '', SRC['qwi'], 'EarnS is flag -1 for 2026 Q1 (stable-job earnings need the following quarter); the annual earnings series runs to 2025.'),
        ]
        for e in extra:
            w.writerow(e)
    os.replace(path + '.tmp', path)
    print('manifest files', len(man), 'metadata ids', len(md), 'ledger rows', len(cell) + len(extra))


if __name__ == '__main__':
    main()
