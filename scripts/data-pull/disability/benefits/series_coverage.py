"""Per-series first year, last year, missing years and the reason (user directive 2026-12-24). Years are the YEARS STAGED in at least one geography of the series."""
import csv, json, os

ACS_FIRST, ACS_LAST = 2009, 2024


def window(mid, level):
    """(expected first, expected last) = the years the source publishes at this level (verified 2026-12-24)."""
    if mid.startswith('dd.ssa.oasdi_zip'):
        return 2003, 2024
    if mid.endswith('per_1000') or mid.endswith('_per_1000') or 'per_1000' in mid:
        return (2009, 2024)
    if mid.startswith('dd.ssa.ssi_'):
        return 1998, 2025
    if mid.startswith('dd.ssa.'):
        return 1999, 2025
    if mid in ('dd.medicare.disabled_beneficiaries', 'dd.medicare.disabled_beneficiary_share'):
        return 2008, 2025
    if mid.startswith('dd.medicare.under65'):
        return 2014, 2024
    if mid in ('dd.hud.disabled_head_pct', 'dd.hud.disabled_member_pct'):
        return 2025, 2025
    if mid.startswith('dd.hud.'):
        return (2014, 2025) if level == 'tract' else (2009, 2025)
    return None


def reason(mid, level, year):
    if 'per_1000' in mid:
        if year > ACS_LAST:
            return 'ACS 5-year population for that year is not released (api.census.gov HTTP 404)'
        if year < ACS_FIRST:
            return 'ACS 5-year county estimates start with 2009 (no matching denominator)'
    if mid.startswith('dd.medicare.disabled_beneficiar') and year == 2012:
        return 'the 2012 CMS PDF counts a different universe (national total 54.76M vs 52.43M in the 2013 annual average; Nebraska county sum 316,221 vs 298,456 state in 2013): not comparable, not staged'
    if mid.startswith('dd.medicare.disabled_beneficiar') and level == 'state' and year in (2008, 2009, 2011):
        return 'the CMS PDF for that year prints no Nebraska state total line (only county rows); a sum of counties would not be the state total'
    if mid.startswith('dd.medicare.disabled_beneficiar') and year == 2026:
        return 'partial year (Jan-Aug 2026 monthly rows only); no annual row yet'
    if mid.startswith('dd.hud.') and level == 'tract' and year < 2014:
        return 'HUD tract files 2009-2013 contain programs 2-7 only (no all-HUD-programs summary rows) and mostly missing codes'
    if mid.startswith('dd.ssa.oasdi_zip'):
        return 'SSA ZIP Code product starts 2003; 2025 edition not yet published (HTTP 404)'
    return 'not staged (see ledger)'


def build(stats, outdir):
    out = []
    for (mid, level, race), st in sorted(stats.items()):
        w = window(mid, level)
        ys = sorted(st['years'])
        exp = set(range(w[0], w[1] + 1)) if w else set(range(ys[0], ys[-1] + 1))
        missing = sorted(exp - set(ys))
        extra_outside = []
        if w and 'per_1000' not in mid and not mid.startswith('dd.hud.') and level != 'zcta':
            pass
        rec = {'indicator_id': mid, 'level': level, 'race': race, 'first_year': ys[0], 'last_year': ys[-1], 'n_years': len(ys),
               'missing_years_in_published_window': ' '.join(map(str, missing)), 'window': f'{w[0]}-{w[1]}' if w else '',
               'missing_reason': '; '.join(sorted({reason(mid, level, y) for y in missing})) if missing else ''}
        out.append(rec)
    os.makedirs(outdir, exist_ok=True)
    with open(os.path.join(outdir, 'series_coverage.csv'), 'w', newline='', encoding='utf-8') as f:
        w_ = csv.DictWriter(f, fieldnames=list(out[0].keys()))
        w_.writeheader()
        w_.writerows(out)
    json.dump(out, open(os.path.join(outdir, 'series_coverage.json'), 'w'), indent=1)
    return {(r['indicator_id'], r['level'], r['race']): r for r in out}
