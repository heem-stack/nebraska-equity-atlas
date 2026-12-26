"""Pure functions for the EPA facility/site inventories (no network, no file writes): measure definitions applied to ECHO facility rows,
Cleanups in My Community (CIMC) site rows and ECHO CWA (NPDES) permit rows; aggregation to geographies; per-100k rates. Tests: test_epa_sites.py."""
import re

SNAP_NOTE = 'point-in-time inventory'


def toks(s):
    """'LQG, Operating TSDF' / 'Major Emissions, Minor Emissions' -> {'LQG', 'Operating TSDF'} (ECHO multi-value fields are comma separated)."""
    return {t.strip() for t in re.split(r',', s or '') if t.strip()}


def to_num(v):
    v = (v or '').strip().replace(',', '').replace('$', '')
    if v == '' or v.upper() in ('NA', 'N/A'):
        return None
    try:
        return float(v)
    except ValueError:
        return None


def one(cond):
    return 1 if cond else 0


# ---- ECHO facility rows -> measure values (every value is a number, 0 when the facility does not qualify) -------------------------------------------
def echo_measures(r):
    rcra = toks(r.get('RCRAPermitTypes'))
    caa = toks(r.get('CAAPermitTypes'))
    cwa = toks(r.get('CWAPermitTypes'))
    n = lambda k: to_num(r.get(k)) or 0.0  # noqa: E731
    return {
        'rcra_handlers': one(r.get('RCRAFlag') == 'Y'),
        'rcra_lqg': one('LQG' in rcra),
        'rcra_sqg': one('SQG' in rcra),
        'rcra_vsqg': one('VSQG' in rcra),
        'rcra_tsdf': one(any(t.endswith('TSDF') for t in rcra)),
        'rcra_transporter': one('Transporter' in rcra),
        'rmp': one(bool((r.get('RmpIDs') or '').strip())),
        'npdes_permitted': one(r.get('NPDESFlag') == 'Y'),
        'npdes_major': one('Major' in cwa),
        'caa_permitted': one(r.get('AIRFlag') == 'Y'),
        'caa_major': one('Major Emissions' in caa),
        'sems_records': one(r.get('SemsFlag') == 'Y'),
        'echo_sig_violation': one(r.get('CurrSvFlag') == '1'),
        'echo_current_violation': one(r.get('CurrVioFlag') == '1'),
        'echo_violation_3yr': one(r.get('ViolFlag') == '1'),
        'echo_inspected_5yr': one(r.get('Insp5yrFlag') == '1'),
        'echo_formal_5yr': one(r.get('Ea5yrFlag') == '1'),
        'echo_informal_5yr': one(r.get('Infea5yrFlag') == '1'),
        'echo_inspections_5yr': n('FacInspectionCount'),
        'echo_formal_actions_5yr': n('FacFormalActionCount'),
        'echo_informal_actions_5yr': n('FacInformalCount'),
        'echo_penalties_5yr': n('FacTotalPenalties'),
        'fec_cases_5yr': n('FecNumberOfCases'),
    }


# ---- CIMC site rows ---------------------------------------------------------------------------------------------------------------------------
def cimc_measures(a):
    yes = lambda k: str(a.get(k) or '').strip().upper() == 'Y'  # noqa: E731
    npl = str(a.get('SF_NPL_CODE_ALL') or '').strip().upper()
    sf = bool(a.get('SF_SITE_ID'))
    bf = bool(a.get('BF_PROPERTY_ID'))
    return {
        'sf_npl_final': one(sf and npl == 'F'),
        'sf_npl_proposed': one(sf and npl == 'P'),
        'sf_npl_deleted': one(sf and npl == 'D'),
        'sf_non_npl': one(sf and npl not in ('F', 'P', 'D')),
        'sf_all': one(sf),
        'bf_properties': one(bf),
        'bf_assessment_grants': one(bf and yes('BF_ASSESS_IND')),
        'bf_cleanup_grants': one(bf and yes('BF_CLEANUP_IND')),
        'bf_ready_for_reuse': one(bf and yes('BF_READY_FOR_REUSE_IND')),
        'bf_state_tribal_128a': one(bf and yes('BF_128A_IND')),
        'rcra_corrective_action': one(yes('RCRA_GPRA_CA')),
    }


ACTIVE_PERMIT = {'Effective', 'Admin Continued'}


def cafo_facilities(cwa_rows):
    """ECHO CWA permit records -> {registry_or_source_id: {'active': bool, 'row': first row}}. A facility is a CAFO when any of its NPDES permit
    records carries the CAFO permit component; it is 'active' when any such record is Effective or Administratively Continued. One facility
    (FRS registry id) with several permit records counts once."""
    out = {}
    for r in cwa_rows:
        if 'CAFO' not in toks(r.get('PermitComponents')):
            continue
        k = (r.get('RegistryID') or '').strip() or 'SRC:' + r.get('SourceID', '')
        d = out.setdefault(k, {'active': False, 'row': r})
        if (r.get('CWPPermitStatusDesc') or '').strip() in ACTIVE_PERMIT:
            d['active'] = True
            d['row'] = r
    return out


def aggregate(recs, keyfn, measures):
    """recs: [{'meas': {...}, ...}]; keyfn(rec) -> geography id or None. -> {geo_id: {measure: sum}} for the given measure keys."""
    out = {}
    for r in recs:
        g = keyfn(r)
        if g is None:
            continue
        d = out.setdefault(g, {})
        for m in measures:
            v = r['meas'].get(m)
            if v:
                d[m] = d.get(m, 0) + v
    return out


def per_100k(n, pop, min_den=100):
    if n is None or pop is None or pop < min_den:
        return None
    return n / pop * 100000.0
