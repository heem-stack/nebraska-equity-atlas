import importlib.util, collections, json, sys
spec = importlib.util.spec_from_file_location('edcommon', r'C:\Users\meeha\Desktop\State of Black Nebraska\nebraska-equity-atlas\scripts\data-pull\education\assess\edcommon.py'); E = importlib.util.module_from_spec(spec); spec.loader.exec_module(E)
vals = collections.defaultdict(collections.Counter); fields=set()
for lvl in ['school-districts','schools']:
  for y in [2018, 2013, 2010, 2009, 2020]:
    for d in ['race','sex','special-populations']:
      for g in [99, 8, 9]:
        r = E.urban_json(f'{lvl}/edfacts/assessments/{y}/grade-{g}/{d}/')
        if r is None: print('missing', lvl, y, g, d); continue
        for x in r:
            fields |= set(x)
            for k in ['race','sex','lep','homeless','migrant','disability','foster_care','military_connected','econ_disadvantaged','grade_edfacts']: vals[(lvl,k)][x.get(k)] += 1
            for k in ['read_test_pct_prof_low','math_test_pct_prof_low','read_test_num_valid','read_test_pct_prof_midpt']:
                v = x.get(k)
                if v is None or (isinstance(v,(int,float)) and v < 0): vals[(lvl,k+'_special')][v] += 1
print(sorted(fields))
for k,v in sorted(vals.items()): print(k, dict(v))
