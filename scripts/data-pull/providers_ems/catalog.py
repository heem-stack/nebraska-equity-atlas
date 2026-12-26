"""Category definitions for the providers/EMS topic: NPPES taxonomy groups (primary taxonomy code prefixes), indicator ids and labels.
Every provider/facility measure is a SUPPLY or ACCESS measure of the place where the provider practices: none is a rate for a race group
(no public source publishes the race of a provider). Race-specific series in this topic are DERIVED combinations of supply with the
site's ACS race populations and are labelled as such."""

# key: (label, entity '1' individual NPI-1 | '2' organisation NPI-2, tuple of NUCC taxonomy-code prefixes of the PRIMARY taxonomy, sub-topic)
NPI_GROUPS = {
    'physicians':      ('Physicians (MD and DO)', '1', ('20',), 'physicians'),
    'primary_care_physicians': ('Primary care physicians (family medicine, general practice, general internal medicine, general pediatrics)', '1',
                                ('207Q00000X', '207QA0000X', '207QA0505X', '207QG0300X', '207R00000X', '207RG0300X', '208D00000X', '208000000X'), 'physicians'),
    'obgyn':           ('Obstetrician-gynecologists', '1', ('207V',), 'physicians'),
    'pediatricians':   ('Pediatricians (general and sub-specialty)', '1', ('2080',), 'physicians'),
    'psychiatrists':   ('Psychiatrists', '1', ('2084P',), 'behavioral_health'),
    'emergency_physicians': ('Emergency medicine physicians', '1', ('207P',), 'physicians'),
    'nurse_practitioners': ('Nurse practitioners', '1', ('363L',), 'nurses_pas'),
    'physician_assistants': ('Physician assistants', '1', ('363A',), 'nurses_pas'),
    'crnas':           ('Certified registered nurse anesthetists', '1', ('367500000X',), 'nurses_pas'),
    'registered_nurses': ('Registered nurses', '1', ('163W',), 'nurses_pas'),
    'practical_nurses': ('Licensed practical and vocational nurses', '1', ('164W', '164X'), 'nurses_pas'),
    'midwives':        ('Certified nurse midwives and midwives', '1', ('367A', '176B', '175M'), 'maternal_health'),
    'doulas':          ('Doulas', '1', ('374J',), 'maternal_health'),
    'dentists':        ('Dentists (general and specialty)', '1', ('1223',), 'dental'),
    'dental_hygienists': ('Dental hygienists', '1', ('124Q',), 'dental'),
    'pharmacists':     ('Pharmacists', '1', ('1835',), 'pharmacy'),
    'psychologists':   ('Psychologists', '1', ('103T',), 'behavioral_health'),
    'social_workers':  ('Clinical and other social workers', '1', ('1041',), 'behavioral_health'),
    'counselors':      ('Counselors (mental health, addiction, professional, school)', '1', ('101Y',), 'behavioral_health'),
    'marriage_family_therapists': ('Marriage and family therapists', '1', ('106H',), 'behavioral_health'),
    'community_health_workers': ('Community health workers', '1', ('172V',), 'community_health'),
    'physical_therapists': ('Physical therapists', '1', ('2251',), 'allied_health'),
    'occupational_therapists': ('Occupational therapists', '1', ('225X',), 'allied_health'),
    'optometrists':    ('Optometrists', '1', ('152W',), 'allied_health'),
    'ems_clinicians':  ('EMS clinicians with an NPI (paramedics, EMTs, emergency responders)', '1', ('146',), 'ems'),
    # organisations (NPI-2)
    'org_hospitals':   ('Hospitals (all types)', '2', ('282', '283'), 'facilities'),
    'org_clinics':     ('Clinics and centers', '2', ('261Q',), 'facilities'),
    'org_fqhc':        ('Federally qualified health center organizations', '2', ('261QF0400X',), 'facilities'),
    'org_rhc':         ('Rural health clinic organizations', '2', ('261QR1300X',), 'facilities'),
    'org_community_mental_health': ('Community mental health centers', '2', ('261QM0801X',), 'behavioral_health'),
    'org_nursing_facilities': ('Nursing and skilled nursing facilities', '2', ('313M', '3140'), 'facilities'),
    'org_home_health': ('Home health agencies', '2', ('251E',), 'facilities'),
    'org_hospice':     ('Hospice agencies', '2', ('251G',), 'facilities'),
    'org_ambulance':   ('Ambulance organizations (ground and air)', '2', ('3416',), 'ems'),
    'org_pharmacies':  ('Pharmacies', '2', ('3336',), 'pharmacy'),
    'org_dialysis':    ('Dialysis (end-stage renal disease) clinics', '2', ('261QE0700X',), 'facilities'),
}
# composite: mental health providers (CHR-style): psychiatrists, psychologists, clinical social workers, counselors, marriage and family therapists
MH_COMPOSITE = ('psychiatrists', 'psychologists', 'social_workers', 'counselors', 'marriage_family_therapists')

def npi_categories(rec):
    """keys of NPI_GROUPS that the record's primary taxonomy belongs to (groups overlap on purpose: physicians contains primary care physicians)."""
    prim = [t[0] for t in rec['tax'] if t[1] == 'Y']
    code = prim[0] if prim else (rec['tax'][0][0] if rec['tax'] else '')
    if not code:
        return []
    return [k for k, (_, ent, prefixes, _s) in NPI_GROUPS.items() if ent == rec['ent'] and any(code.startswith(p) for p in prefixes)]
