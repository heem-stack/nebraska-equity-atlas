"""SAMHSA Behavioral Health Treatment Services Locator (findtreatment.gov export API, open, robots.txt: Allow all).
The service holds a national directory (recordCount 28,460) sorted by distance from sAddr but serves at most 36 pages of 500 (18,000 records)
per query. With the origin at the centre of Nebraska (41.5,-99.8; the script asserts that the nearest records are in Nebraska) the 18,000 nearest records
contain every Nebraska facility (asserted: the farthest NE record is closer than the last record served). Nebraska rows are kept. Writes SCRATCH/stage/samhsa_ne.json."""
import json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import common as c

URL = 'https://findtreatment.gov/locator/exportsAsJson/v2?sAddr=41.5,-99.8&limitType=3&limitValue=NE&pageSize=500&page={p}&sort={s}'


def page(url, tries=6):
    import hashlib, time
    for i in range(tries):
        b = c.http_bytes(url)
        try:
            return json.loads(b)
        except ValueError:  # service sometimes answers 'Invalid request' transiently; drop the cached body and retry
            cp = os.path.join(c.CACHE, hashlib.sha1(c._ident(url).encode()).hexdigest() + '.bin')
            if os.path.exists(cp):
                os.remove(cp)
            time.sleep(2 * (i + 1))
    raise c.SourceError(0, 'SAMHSA locator kept returning a non-JSON body for ' + url)


def main():
    allrows, reported = {}, None
    for s in (0,):
        for p in range(1, 37):
            d = page(URL.format(p=p, s=s))
            reported = d['recordCount']
            if p == 1:
                first_state = d['rows'][0]['state']
            last_miles = d['rows'][-1]['miles']
            for r in d['rows']:
                rr = {k: v for k, v in r.items() if k != '_irow'}
                allrows[json.dumps(rr, sort_keys=True)] = rr
            if p >= d['totalPages']:
                break
        print('sort', s, 'distinct so far', len(allrows), flush=True)
    ne = [r for r in allrows.values() if r.get('state') == 'NE']
    assert first_state == 'NE', 'origin not in Nebraska: ' + str(first_state)
    far_ne, last = max(r['miles'] for r in ne), last_miles
    assert far_ne < last, f'farthest NE record {far_ne} not closer than last served {last}'
    c.dump_json(os.path.join(c.STAGE, 'samhsa_ne.json'), {'pulled_at': c.pulled_at(), 'national_distinct_records': len(allrows), 'national_record_count_reported': reported, 'farthest_ne_miles': far_ne, 'last_served_miles': last, 'rows_ne': ne})
    print('national distinct', len(allrows), 'reported', reported, 'NE', len(ne))


if __name__ == '__main__':
    main()
