"""Record whether SSA publishes any race / ethnicity breakdown of SSI or SSDI (DI) recipients, and at which geography.
Scans table titles of the Annual Statistical Report workbooks (ssi_asr25.xlsx, di_asr25.xlsx) and the Annual Statistical Supplement.
Writes ssa_race_probe.json (titles that mention race/ethnicity and whether the title also mentions state/county)."""
import json, os, re, sys, zipfile, io
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE); sys.path.insert(0, os.path.join(HERE, '..'))
import dd_common as d  # noqa: E402
import openpyxl  # noqa: E402

FILES = {'ssi_asr_2025': 'https://www.ssa.gov/policy/docs/statcomps/ssi_asr/2025/ssi_asr25.xlsx',
         'di_asr_2025': 'https://www.ssa.gov/policy/docs/statcomps/di_asr/2025/di_asr25.xlsx'}


def main():
    out = {}
    for k, u in FILES.items():
        b = d.get_bytes(u, cache_name=f'ssa/{k}.xlsx')
        wb = openpyxl.load_workbook(io.BytesIO(b), read_only=True, data_only=True)
        titles = []
        for ws in wb.worksheets:
            for row in ws.iter_rows(min_row=1, max_row=4, values_only=True):
                t = ' '.join(str(x) for x in row if isinstance(x, str))[:300]
                if re.match(r'\s*Table', t):
                    titles.append((ws.title, re.sub(r'\s+', ' ', t)))
                    break
        race = [(s, t) for s, t in titles if re.search(r'\brace\b|racial|ethnic|Hispanic', t, re.I)]
        out[k] = {'n_tables': len(titles), 'race_tables': race,
                  'race_tables_with_state_or_county': [(s, t) for s, t in race if re.search(r'state|county|geograph', t, re.I)]}
        print(k, len(titles), len(race), len(out[k]['race_tables_with_state_or_county']))
    json.dump(out, open(os.path.join(HERE, 'ssa_race_probe.json'), 'w'), indent=1)


if __name__ == '__main__':
    main()
