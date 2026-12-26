/**
 * topic-education / census scope B (early childhood): invariants of the staged nea_edu_ec_* files.
 * No network. Known cells below were read independently of the loader (NIEER workbooks parsed from raw sheet XML, the NIEER Nebraska
 * state-profile PDF via pdftotext, and the DHHS licensing roster 'Total Number in Zip Code' control totals via pdftotext -layout).
 */
import fs from 'fs';
import path from 'path';

const DATA = path.resolve(__dirname, '..', 'public', 'data');
type Row = { indicator_id: string; indicator: string; domain: string; geography_id: string; geography_level: string; geography_name?: string; race_group: string;
  year: number; period: string; value: number | null; unit: string; suppressed: boolean; suppression_reason?: string; numerator?: number | null; denominator?: number | null; source: string };
const read = (f: string) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')) as Row[];
const NIEER = 'geo_indicators_education_census_ec_nieer_state_2002_2025.json';
const DH = ['statecounty', 'place', 'zcta'].map((k) => `geo_indicators_education_census_ec_dhhs_licensing_${k}_2026.json`);
const UNITS = new Set(['percent_0_100', 'usd', 'count']);

const find = (rows: Row[], id: string, geo: string, year?: number) => rows.find((r) => r.indicator_id === id && r.geography_id === geo && (year === undefined || r.year === year));

describe('NIEER state series', () => {
  const rows = read(NIEER);
  test('shape: state 31, race all, school-year end year with matching period, no zeros for blanks', () => {
    expect(rows.length).toBeGreaterThan(400);
    for (const r of rows) {
      expect(r.geography_id).toBe('31'); expect(r.geography_level).toBe('state'); expect(r.race_group).toBe('all'); expect(r.domain).toBe('education');
      expect(r.indicator_id.startsWith('nea_edu_ec_nieer_')).toBe(true);
      expect(UNITS.has(r.unit)).toBe(true);
      expect(r.period).toBe(`${r.year - 1}-${String(r.year).slice(2)}`);
      expect(r.suppressed).toBe(false); expect(Number.isFinite(r.value as number)).toBe(true);
      expect(typeof r.source).toBe('string');
    }
  });
  test('no duplicate (indicator, year)', () => {
    const seen = new Set<string>();
    for (const r of rows) { const k = `${r.indicator_id}|${r.year}`; expect(seen.has(k)).toBe(false); seen.add(k); }
  });
  test('percent rows carry numerator and denominator and are consistent', () => {
    for (const r of rows.filter((x) => x.unit === 'percent_0_100')) {
      expect(r.value as number).toBeGreaterThanOrEqual(0); expect(r.value as number).toBeLessThanOrEqual(100);
      expect(r.numerator).not.toBeNull(); expect(r.denominator).not.toBeNull();
      expect(Math.abs((100 * (r.numerator as number)) / (r.denominator as number) - (r.value as number))).toBeLessThan(0.02);
    }
  });
  test('2003 special education is blank in the source: omitted, not zero; Head Start 2003 and 2005 omitted', () => {
    expect(find(rows, 'nea_edu_ec_nieer_specialed_enrolled_3yo', '31', 2003)).toBeUndefined();
    expect(find(rows, 'nea_edu_ec_nieer_headstart_enrolled_4yo', '31', 2005)).toBeUndefined();
    expect(find(rows, 'nea_edu_ec_nieer_specialed_sc_enrolled_3yo', '31', 2022)).toBeUndefined();
  });
  const KNOWN: [string, number, number][] = [
    ['nea_edu_ec_nieer_prek_total_enrolled', 2025, 13212], ['nea_edu_ec_nieer_prek_total_enrolled', 2024, 13232], ['nea_edu_ec_nieer_prek_total_enrolled', 2023, 13197], ['nea_edu_ec_nieer_prek_total_enrolled', 2022, 13360],
    ['nea_edu_ec_nieer_prek_enrolled_4yo', 2025, 8560], ['nea_edu_ec_nieer_prek_enrolled_3yo', 2025, 4034], ['nea_edu_ec_nieer_prek_enrolled_3yo', 2002, 124],
    ['nea_edu_ec_nieer_prek_spend_total', 2025, 26532334], ['nea_edu_ec_nieer_prek_spend_per_child', 2025, 2008], ['nea_edu_ec_nieer_prek_allspend_per_child', 2025, 11926],
    ['nea_edu_ec_nieer_quality_benchmarks_met', 2025, 6], ['nea_edu_ec_nieer_quality_benchmarks_met', 2023, 7], ['nea_edu_ec_nieer_quality_benchmarks_met', 2022, 7],
    ['nea_edu_ec_nieer_specialed_enrolled_3yo', 2025, 1733], ['nea_edu_ec_nieer_specialed_sc_enrolled_3yo', 2025, 1279], ['nea_edu_ec_nieer_specialed_sc_enrolled_4yo', 2025, 2837],
    ['nea_edu_ec_nieer_headstart_enrolled_4yo', 2025, 1647], ['nea_edu_ec_nieer_headstart_enrolled_3yo', 2025, 1330], ['nea_edu_ec_nieer_specialed_enrolled_3yo', 2002, 960],
  ];
  test.each(KNOWN)('%s %i = %i (raw workbook / state profile)', (id, y, v) => { expect(find(rows, id, '31', y)?.value).toBe(v); });
  test('state profile 2025: special education ages 3+4 (schools/centers variant) = 4,116', () => {
    const v = (find(rows, 'nea_edu_ec_nieer_specialed_sc_enrolled_3yo', '31', 2025)?.value as number) + (find(rows, 'nea_edu_ec_nieer_specialed_sc_enrolled_4yo', '31', 2025)?.value as number);
    expect(v).toBe(4116);
  });
  test('state pre-K 4-year-old share 2025 = 33.56 percent of an implied 25,507 children', () => {
    const r = find(rows, 'nea_edu_ec_nieer_prek_share_4yo', '31', 2025) as Row;
    expect(r.value).toBe(33.56); expect(r.numerator).toBe(8560); expect(r.denominator).toBe(25507);
  });
});

describe('DHHS licensing roster (snapshot 2026-12-18)', () => {
  const [sc, pl, zc] = DH.map(read);
  const all = [...sc, ...pl, ...zc];
  test('shape and suppression rules', () => {
    for (const r of all) {
      expect(r.year).toBe(2026); expect(r.period).toBe('roster 2026-12-18'); expect(r.race_group).toBe('all');
      if (r.indicator_id === 'nea_edu_ec_dhhs_licensed_rated_share') {
        expect(r.unit).toBe('percent_0_100'); expect(typeof r.numerator).toBe('number'); expect(typeof r.denominator).toBe('number');
        if ((r.denominator as number) < 100) { expect(r.suppressed).toBe(true); expect(r.value).toBeNull(); expect(r.suppression_reason).toBe('low_n'); }
        else { expect(r.suppressed).toBe(false); expect(Math.abs((100 * (r.numerator as number)) / (r.denominator as number) - (r.value as number))).toBeLessThan(0.01); }
      } else { expect(r.unit).toBe('count'); expect(Number.isInteger(r.value)).toBe(true); expect(r.suppressed).toBe(false); }
    }
  });
  test('place ids look like City:<Name> and exist in the place bridge; zcta ids exist in the ZIP crosswalk', () => {
    const bridge = new Set((JSON.parse(fs.readFileSync(path.join(DATA, 'geo_place_bridge.json'), 'utf8')) as { city_id: string }[]).map((b) => b.city_id));
    for (const r of pl) expect(bridge.has(r.geography_id)).toBe(true);
    const zips = new Set((JSON.parse(fs.readFileSync(path.join(DATA, 'geo_zip_crosswalk.json'), 'utf8')).zips as { zip: string; status: string }[]).filter((z) => z.status === 'zcta_current').map((z) => z.zip));
    for (const r of zc) expect(zips.has(r.geography_id)).toBe(true);
  });
  test('all 93 counties enumerated; zero counties are explicit zeros', () => {
    const c = sc.filter((r) => r.geography_level === 'county' && r.indicator_id === 'nea_edu_ec_dhhs_licensed_programs');
    expect(c.length).toBe(93);
    expect(find(sc, 'nea_edu_ec_dhhs_licensed_programs', '31117')?.value).toBe(0); // McPherson
  });
  test('state totals equal the control totals printed in the roster (2,590 programs; capacity 126,876 from the layout text)', () => {
    expect(find(sc, 'nea_edu_ec_dhhs_licensed_programs', '31')?.value).toBe(2590);
    expect(find(sc, 'nea_edu_ec_dhhs_licensed_capacity', '31')?.value).toBe(126876);
  });
  test('county sums equal the state total', () => {
    const s = sc.filter((r) => r.geography_level === 'county' && r.indicator_id === 'nea_edu_ec_dhhs_licensed_programs').reduce((a, r) => a + (r.value as number), 0);
    expect(s).toBe(2590);
  });
  test('known ZIP control total: 68002 has 5 licensed programs', () => { expect(find(zc, 'nea_edu_ec_dhhs_licensed_programs', '68002')?.value).toBe(5); });
});

describe('manifests', () => {
  const MAN = path.resolve(__dirname, '..', 'scripts', 'data-pull', 'manifests');
  const meta = JSON.parse(fs.readFileSync(path.join(MAN, 'education_census_ec_indicator_metadata.json'), 'utf8')) as Record<string, { label: string; unit: string; domain: string; sub_topic: string; race_basis: string; reliability_note: string }>;
  test('every staged indicator id has metadata with a unique label and sub_topic education_census_ec', () => {
    const ids = new Set([NIEER, ...DH].flatMap((f) => read(f).map((r) => r.indicator_id)));
    const labels = new Set<string>();
    for (const id of ids) {
      expect(meta[id]).toBeDefined(); expect(meta[id].domain).toBe('education'); expect(meta[id].sub_topic).toBe('education_census_ec');
      expect(meta[id].reliability_note.length).toBeGreaterThan(10); expect(meta[id].race_basis.length).toBeGreaterThan(5);
      expect(labels.has(meta[id].label)).toBe(false); labels.add(meta[id].label);
    }
    expect(ids.size).toBe(26);
  });
});
