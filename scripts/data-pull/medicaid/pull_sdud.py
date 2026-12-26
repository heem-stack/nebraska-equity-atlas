"""Medicaid State Drug Utilization Data (SDUD) for Nebraska: annual totals by year, 1991-2025 (data.medicaid.gov datastore, grouped server-side).

Source: data.medicaid.gov 'State Drug Utilization Data <year>' (one dataset per year; fee-for-service and managed-care outpatient drug claims reported by states for the
Medicaid Drug Rebate Program). The datastore POST query API sums number_of_prescriptions, total_amount_reimbursed and medicaid_amount_reimbursed over all NDC records of
state NE. CMS suppresses records with fewer than 11 prescriptions (suppression_used = true): their amounts are blank, so every total is a LOWER BOUND; the number of suppressed
records and the share of records suppressed are carried in the row. A year is staged only when all four quarters are present.
Output: public/data/geo_indicators_health_insurance_cms_sdud_state_1991_2025.json (written only here).
"""
import hashlib
import json
import os
import re
import sys
import urllib.request

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402

SRC = 'Centers for Medicare & Medicaid Services, data.medicaid.gov, State Drug Utilization Data (Medicaid Drug Rebate Program)'


def post(did, body):
    ident = did + json.dumps(body, sort_keys=True)
    cp = os.path.join(c.CACHE, hashlib.sha1(ident.encode()).hexdigest() + '.json')
    if os.path.exists(cp):
        return json.load(open(cp, encoding='utf-8'))
    import time
    for attempt in range(5):
        try:
            with c._lock:
                w = c.MIN_INTERVAL - (time.time() - c._last[0])
                if w > 0:
                    time.sleep(w)
                c._last[0] = time.time()
            req = urllib.request.Request(f'{c.MCD}/api/1/datastore/query/{did}/0', data=json.dumps(body).encode(), headers={'Content-Type': 'application/json', 'User-Agent': c.UA})
            r = json.load(urllib.request.urlopen(req, timeout=300))
            os.makedirs(c.CACHE, exist_ok=True)
            json.dump(r, open(cp, 'w', encoding='utf-8'))
            return r
        except Exception as e:
            last = type(e).__name__
            time.sleep(2 ** attempt)
    raise c.SourceError(0, f'giving up: {last}')


def main():
    items = c.http_json(f'{c.MCD}/api/1/metastore/schemas/dataset/items?show-reference-ids=false')
    sdud = {int(re.search(r'(\d{4})$', x['title']).group(1)): x['identifier'] for x in items if re.match(r'State Drug Utilization Data \d{4}$', x['title'])}
    sid_rx = c.reg('nea_mcd_sdud_prescriptions_count', 'Medicaid outpatient drug prescriptions reimbursed (State Drug Utilization Data)', 'count', 'neutral',
                   'Number of outpatient prescriptions reimbursed by Medicaid (fee-for-service and managed care) for Nebraska in the year, summed over all drug records in the CMS State Drug Utilization Data. Records with fewer than 11 prescriptions are suppressed by CMS, so the total is a lower bound.',
                   SRC, '1991-2025', 'drug_utilization', per='prescriptions', kind='count')
    sid_tot = c.reg('nea_mcd_sdud_total_reimbursed_usd', 'Total amount reimbursed for Medicaid outpatient drugs, before rebates (dollars)', 'usd', 'neutral',
                    'Total amount reimbursed (Medicaid plus non-Medicaid) for outpatient drugs in Nebraska\'s Medicaid program in the year, before manufacturer rebates, summed over all drug records in the SDUD. Suppressed records are excluded, so the total is a lower bound.',
                    SRC, '1991-2025', 'drug_utilization', per='dollars', kind='amount')
    sid_mc = c.reg('nea_mcd_sdud_medicaid_reimbursed_usd', 'Medicaid amount reimbursed for outpatient drugs, before rebates (dollars)', 'usd', 'neutral',
                   'Medicaid portion of the amount reimbursed for outpatient drugs in Nebraska\'s Medicaid program in the year, before manufacturer rebates (SDUD; lower bound, suppressed records excluded).',
                   SRC, '1991-2025', 'drug_utilization', per='dollars', kind='amount')
    rows, audit = [], []
    for yr in sorted(sdud):
        if yr > 2025:
            continue
        did = sdud[yr]
        body = {'conditions': [{'property': 'state', 'value': 'NE'}], 'groupings': [{'property': 'quarter'}],
                'properties': ['quarter', {'expression': {'operator': 'sum', 'operands': ['number_of_prescriptions']}, 'alias': 'rx'},
                               {'expression': {'operator': 'sum', 'operands': ['total_amount_reimbursed']}, 'alias': 'tot'},
                               {'expression': {'operator': 'sum', 'operands': ['medicaid_amount_reimbursed']}, 'alias': 'mcd'},
                               {'expression': {'operator': 'count', 'operands': ['ndc']}, 'alias': 'n'}],
                'limit': 10, 'results': True}
        r = post(did, body)['results']
        q = {x['quarter']: x for x in r}
        audit.append({'year': yr, 'quarters': sorted(q)})
        if len(q) < 4:
            continue
        rx = sum(float(x['rx'] or 0) for x in q.values())
        tot = sum(float(x['tot'] or 0) for x in q.values())
        mcd = sum(float(x['mcd'] or 0) for x in q.values())
        n = sum(int(x['n'] or 0) for x in q.values())
        sb = {'conditions': [{'property': 'state', 'value': 'NE'}, {'property': 'suppression_used', 'value': 'true'}], 'properties': [{'expression': {'operator': 'count', 'operands': ['ndc']}, 'alias': 'n'}], 'limit': 1, 'results': True}
        sr = post(did, sb)['results']
        ns = int(sr[0]['n']) if sr else 0
        ex = {'records': n, 'suppressed_records': ns, 'suppressed_record_share_pct': round(ns / n * 100, 1) if n else None, 'lower_bound': True}
        for sid, v in ((sid_rx, rx), (sid_tot, tot), (sid_mc, mcd)):
            rows.append(c.mkrow(sid, v, yr, source=SRC, flag='lower_bound_suppressed_records_excluded', extra=ex))
    out = os.path.join(c.OUT, 'geo_indicators_health_insurance_cms_sdud_state_1991_2025.json')
    c.atomic_write_text(out, json.dumps(rows, separators=(',', ':'), ensure_ascii=False))
    c.dump_json(os.path.join(c.STAGE, 'sdud_audit.json'), audit)
    c.dump_json(os.path.join(c.STAGE, 'sdud_meta.json'), c.META, indent=1)
    print('rows', len(rows), 'years', len(rows) // 3, 'incomplete years', [a['year'] for a in audit if len(a['quarters']) < 4])


if __name__ == '__main__':
    main()
