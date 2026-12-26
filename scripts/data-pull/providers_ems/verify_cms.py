"""Cross-source consistency of facility counts (independent files): POS active hospitals vs CMS Hospital Enrollments (unique CCN); POS critical access vs Medicare
enrollment type CAH; RHC enrollments vs PPEF 'RURAL HEALTH CLINIC'; SNF enrollments vs LTC characteristics vs PPEF; FQHC organisations; SAMHSA OTP flag vs CMS OTP list."""
import json, os, sys, collections
sys.path.insert(0, os.path.dirname(__file__))
import common as c
d = json.load(open(os.path.join(c.STAGE, 'cms_ne.json'), encoding='utf-8'))['datasets']
pos = {r['PRVDR_NUM'] for r in d['pos_hospital']['rows'] if r['PGM_TRMNTN_CD'] == '00'}
pos_cah = {r['PRVDR_NUM'] for r in d['pos_hospital']['rows'] if r['PGM_TRMNTN_CD'] == '00' and r['PRVDR_CTGRY_SBTYP_CD'] == '11'}
enr = collections.defaultdict(set)
for r in d['enr_hospital']['rows']:
    if r['ENROLLMENT STATE'] == 'NE' or r['STATE'] == 'NE':
        enr[r['PROVIDER TYPE TEXT']].add(r['CCN'])
ppef = collections.Counter(); seen = collections.defaultdict(set)
for r in d['ppef']['rows']:
    seen[r['PROVIDER_TYPE_DESC']].add(r['NPI'])
res = {
 'pos_active_hospitals': len(pos), 'enrollment_unique_CCN_by_type': {k: len(v) for k, v in enr.items()},
 'pos_cah_vs_enrollment_cah_overlap': len(pos_cah & enr.get('PART A PROVIDER - CRITICAL ACCESS HOSPITAL', set())), 'pos_cah': len(pos_cah),
 'pos_hospitals_in_any_enrollment': len(pos & set().union(*enr.values())),
 'rhc_enrollment_npi': len({r['NPI'] for r in d['enr_rhc']['rows']}), 'ppef_rhc_npi': len(seen['PART A PROVIDER - RURAL HEALTH CLINIC']),
 'snf_enrollment_ccn': len({r['CCN'] for r in d['enr_snf']['rows']}), 'ltc_facilities': len({r['Provider Number'] for r in d['ltc']['rows']}), 'ppef_snf_npi': len(seen['PART A PROVIDER - SKILLED NURSING FACILITY']),
 'ltc_ccn_in_snf_enrollment': len({r['Provider Number'] for r in d['ltc']['rows']} & {r['CCN'] for r in d['enr_snf']['rows']}),
 'hha_enrollment_npi': len({r['NPI'] for r in d['enr_hha']['rows']}), 'ppef_hha_npi': len(seen['PART A PROVIDER - HOME HEALTH AGENCY']),
 'fqhc_enrollment_npi': len({r['NPI'] for r in d['enr_fqhc']['rows']}), 'ppef_fqhc_npi': len(seen['PART A PROVIDER - FEDERALLY QUALIFIED HEALTH CENTER (FQHC)']),
 'dialysis_ccn': len({r['CCN'] for r in d['dialysis']['rows']}),
}
sam = json.load(open(os.path.join(c.STAGE, 'samhsa_ne.json'), encoding='utf-8'))['rows_ne']
res['samhsa_otp_certified'] = sum(1 for r in sam if any('Federally-certified Opioid Treatment Program' in (s.get('f3') or '') for s in (r.get('services') or [])))
res['cms_otp'] = len(d['otp']['rows'])
print(json.dumps(res, indent=1)); c.dump_json(os.path.join(c.STAGE, 'verify_cms.json'), res, indent=1)
