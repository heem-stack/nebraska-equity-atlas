"""Per-series year coverage (user directive 2026-12-24): first year, last year, years missing and why, for every staged disability series.

One row per indicator_id x geography level x race group over all staged public/data/geo_indicators_disability_*.json files (read one file at a time; peak memory = largest file).
`years_with_value` counts years in which at least one geography has a published (non-suppressed) value; `years_staged_suppressed_only` years that exist only as suppressed rows.
Expected range (for 'missing years') is known for the Census, CDC and PUMS parts from the source's publication calendar (EXPECT below); for the other parts the expected range is the
span first..last, so a gap inside the span is listed and explained by the part's own ledger.
Output: fix-reports/coverage-series-years-disability-dd.csv
"""
import collections, csv, glob, json, os, re, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import dd_common as d  # noqa: E402


NO_API = 'the Census API 5-year vintages 2009-2011 carry no B18 disability tables (variables.json has 0 B18 variables); 2006-2010 and 2007-2011 exist only as Summary File downloads (not pulled)'
NO_PUMS = 'the PUMS API vintages 2010-2011 carry no disability variables (DIS, DEAR, DEYE, DREM, DPHY, DDRS, DOUT)'


def expect(iid, level, src):
    """-> (first, last, reason map year->why) or None"""
    if src.startswith('ACS5-PUMS'):
        return 2012, 2024, {2010: NO_PUMS, 2011: NO_PUMS}
    if src.startswith('ACS5-'):
        first = 2013 if level == 'tract' else 2012
        why = {2010: NO_API, 2011: NO_API}
        if level == 'tract':
            why[2012] = 'tract boundaries of vintage 2012 (2008-2012) are 2000 tracts, not in the atlas crosswalk: not staged'
        if re.match(r'acs5_b18135_', iid):
            first = 2017
            why = {y: 'ACS B18135 age bands differ before 2017 (under 18 / 18-64): not mixed into the series' for y in range(2010, 2017)}
        if re.match(r'acs5_b18101_', iid):
            return first, 2014, why | {y: 'vintages 2015-2024 are in the sibling health_social_infra files (same ids)' for y in range(2015, 2025)}
        return first, 2024, why
    if src.startswith('CDC-DHDS'):
        return 2016, 2022, {y: 'DHDS publishes Nebraska rows for data years 2016-2022 only' for y in range(2010, 2016)} | {y: 'DHDS has no Nebraska rows after 2022' for y in range(2023, 2025)}
    if src.startswith('PLACES'):
        return 2021, 2023, {y: 'PLACES carries no disability measures before the 2023 release (data year 2021)' for y in range(2010, 2021)}
    if src.startswith('CDC-VEHSS'):
        return 2024, 2024, {y: 'VEHSS publishes Nebraska functional vision (visual function) estimates for 2024 only; other years hold eye-disease prevalence, not disability' for y in range(2010, 2024)}
    return None


def no_row_reason(iid, y):
    """Years with no row at all inside a series' published span (verified against the source, 2026-12-24)."""
    if iid.startswith('dd.medicare.'):
        if y == 2012:
            return 'CMS 2012 county PDF counts a different universe (national 54,756,984 vs 52,425,659 annual average for 2013; NE county sum 316,221 vs 298,456): not mixed into the series'
        if y in (2008, 2009, 2011):
            return 'the CMS %d county PDF prints no Nebraska state total; summing counties would drop the cells the source suppresses (<= 10), so no state row is published' % y
    if 'current_e_cigarette_use' in iid and y in (2018, 2019, 2020):
        return 'DHDS has no Nebraska e-cigarette rows for data years 2018-2020 (none of the 11,712 Nebraska rows in dataset k62p-6esq)'
    return None


def main():
    acc = collections.defaultdict(lambda: {'pub': set(), 'sup': set(), 'src': '', 'why': {}})
    for fp in sorted(glob.glob(os.path.join(d.OUT, 'geo_indicators_disability_*.json'))):
        rows = json.load(open(fp, encoding='utf-8'))
        for r in rows:
            try:
                y = int(str(r['year'])[:4])
            except ValueError:
                continue
            k = (r['indicator_id'], r['geography_level'], r['race_group'])
            e = acc[k]
            (e['sup'] if r.get('suppressed') else e['pub']).add(y)
            if r.get('suppressed') and r.get('suppression_reason'):
                e['why'].setdefault(y, str(r['suppression_reason']))
            e['src'] = e['src'] or str(r.get('source', ''))
        del rows
    out = os.path.join(d.LEDGER_DIR, 'coverage-series-years-disability-dd.csv')
    cols = ['indicator_id', 'geography_level', 'race_group', 'first_year', 'last_year', 'n_years_with_value', 'years_suppressed_only', 'missing_years', 'missing_reason', 'source']
    n = 0
    with open(out, 'w', encoding='utf-8', newline='') as f:
        w = csv.DictWriter(f, fieldnames=cols)
        w.writeheader()
        for (iid, lvl, race), e in sorted(acc.items()):
            pub, sup = e['pub'], e['sup']
            allp = pub | sup
            first, last = (min(pub), max(pub)) if pub else (min(allp), max(allp))
            ex = expect(iid, lvl, e['src'])
            if ex:
                lo, hi, why = ex
                miss = [y for y in range(max(2010, lo), hi + 1) if y not in pub]
                missing_reason = '; '.join(sorted({why.get(y, no_row_reason(iid, y) or 'suppressed or not published in the source for this series') if y in why or y not in sup else 'only suppressed cells exist' for y in miss}))
                before = [y for y in range(2010, lo) if y not in pub]
                if before and why:
                    missing_reason = (missing_reason + '; ' if missing_reason else '') + sorted({why.get(y, '') for y in before} - {''})[0]
                    miss = before + miss
            else:
                miss = [y for y in range(first, last + 1) if y not in pub]
                missing_reason = '; '.join(sorted({(('suppressed in the source/pipeline: ' + e['why'][y][:150]) if y in e['why'] and y in sup else None)
                                                   or no_row_reason(iid, y) or 'no row for this year: not published by the source for this series' for y in miss})) if miss else ''
            w.writerow(dict(indicator_id=iid, geography_level=lvl, race_group=race, first_year=first, last_year=last, n_years_with_value=len(pub),
                            years_suppressed_only=' '.join(map(str, sorted(sup - pub))), missing_years=' '.join(map(str, miss)), missing_reason=missing_reason, source=e['src'][:40]))
            n += 1
    print(n, 'series rows ->', out)


if __name__ == '__main__':
    main()
