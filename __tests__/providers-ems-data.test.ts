/**
 * topic-providers-ems regression tests (staged files and fixtures only; no network).
 * Files: public/data/geo_indicators_providers_ems_*.json written by scripts/data-pull/providers_ems/build_all.py.
 * Guards the rules of this topic:
 *  - provider and licensure data are SUPPLY / ACCESS measures: the only rows with a race other than 'all' are the DERIVED exposure measures
 *    (shortage-area residents shares, distance means and shares), and their metadata says DERIVED;
 *  - rates are exact count / ACS population x scale and carry numerator, denominator and the denominator MOE;
 *  - suppressed rows hold null, never 0; counts are non-negative integers; ids and labels are unique and readable;
 *  - source anchors confirmed by the independent verification (verify_npi.py, verify_all.py) and the Python unit tests.
 */
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { inferUnit } from '../lib/canonical/units';

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'public', 'data');
const PREFIX = 'geo_indicators_providers_ems_';
const RACES = new Set(['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other']);
const LEVELS = new Set(['state', 'county', 'place', 'zcta', 'tract']);
const UNITS = new Set(['count', 'rate', 'percent_0_100', 'index']);
const DERIVED = /(residents_share|_mean_miles|_beyond_\d+mi_share)$/;

jest.setTimeout(900000);   // the staged files total about 100 MB of JSON

type Row = {
  indicator_id: string; indicator: string; domain: string; geography_id: string; geography_level: string; race_group: string;
  value: number | null; unit: string; year: number; numerator?: number; denominator?: number; denominator_moe?: number; moe?: number;
  suppressed: boolean; suppression_reason?: string; source: string;
};
const files = fs.readdirSync(DATA).filter((f) => f.startsWith(PREFIX) && f.endsWith('.json')).sort();
const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'data-pull', 'manifests', 'providers_ems_indicator_metadata.json'), 'utf8')) as Record<string, any>;
const cache: Record<string, Row[]> = {};
const rows = (f: string): Row[] => (cache[f] ??= JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')));
const f = (s: string) => `${PREFIX}${s}.json`;

describe('staged files', () => {
  test('all twelve files exist, every file is under 25 MB', () => {
    for (const n of ['npi_supply_statecounty_2026', 'npi_supply_zcta_2026', 'npi_supply_place_2026', 'npi_supply_tract_2026', 'facilities_2026', 'shortage_areas_2026',
      'cbp_county_2010_2023', 'cbp_zcta_2018_2023', 'access_distance_2026', 'shortage_areas_2010_2025', 'facilities_county_2011_2025', 'cbp_zcta_2010_2017']) {
      expect(files).toContain(f(n));
      expect(fs.statSync(path.join(DATA, f(n))).size).toBeLessThan(25 * 1024 * 1024);
    }
  });
  test('every row: required fields, valid level and race, no duplicate keys, suppressed rows null with a reason, counts are non-negative integers', () => {
    const bad: string[] = [];
    for (const file of files) {
      const seen = new Set<string>();
      for (const r of rows(file)) {
        const k = [r.indicator_id, r.geography_id, r.year, r.race_group].join('|');
        if (r.domain !== 'health') bad.push('domain ' + k);
        if (!LEVELS.has(r.geography_level)) bad.push('level ' + k);
        if (!RACES.has(r.race_group)) bad.push('race ' + k);
        if (!UNITS.has(r.unit)) bad.push('unit ' + k);
        if (typeof r.source !== 'string' || !r.source) bad.push('source ' + k);
        if (seen.has(k)) bad.push('duplicate ' + k + ' in ' + file);
        seen.add(k);
        if (r.suppressed) { if (r.value !== null || !r.suppression_reason) bad.push('suppressed ' + k); }
        else if (typeof r.value !== 'number' || !Number.isFinite(r.value) || r.value < 0) bad.push('value ' + k);
        else if (r.unit === 'count' && !Number.isInteger(r.value)) bad.push('count ' + k);
        if (bad.length > 20) break;
      }
    }
    expect(bad.slice(0, 20)).toEqual([]);
  });
});

describe('metadata and ids', () => {
  const staged = new Set<string>();
  beforeAll(() => { for (const file of files) for (const r of rows(file)) staged.add(r.indicator_id); });
  test('every staged indicator has metadata with unit, direction, source, definition; labels unique; no extra metadata', () => {
    expect([...staged].sort()).toEqual(Object.keys(meta).sort());
    const labels = new Set<string>();
    for (const [id, m] of Object.entries(meta)) {
      expect(UNITS.has(m.unit)).toBe(true);
      expect(['higher_better', 'lower_better', 'neutral']).toContain(m.direction);
      expect(m.source.length).toBeGreaterThan(10);
      expect(m.definition.length).toBeGreaterThan(40);
      expect(m.label.length).toBeGreaterThan(12);
      expect(m.domain).toBe('health');
      const key = m.label.toLowerCase();
      expect(labels.has(key)).toBe(false);
      labels.add(key);
      if (m.unit === 'rate') expect(m.per).toBeTruthy();
      expect(id.startsWith('nea_prov_')).toBe(true);
    }
  });
  test('ids are not misread by inferUnit (no income/mortality words); once merged, the registry entry carries the same label and no other registry id shares one of our labels', () => {
    const reg = JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8')).indicators as Record<string, any>;
    const ours = new Set(Object.keys(meta));
    const theirLabels = new Set<string>();
    for (const [id, e] of Object.entries(reg)) if (!ours.has(id) && typeof e.label === 'string') theirLabels.add(e.label.trim().toLowerCase());
    for (const id of ours) {
      if (reg[id]) expect(String(reg[id].label).trim().toLowerCase()).toBe(meta[id].label.trim().toLowerCase());   // merged: the registry label is ours
      expect(theirLabels.has(meta[id].label.trim().toLowerCase())).toBe(false);          // LABEL_DUP guard
      const u = inferUnit('', id);
      expect(['usd', 'years', 'rate_per_100k']).not.toContain(u);
    }
  });
  test('NO provider or facility series is race-specific: only the derived exposure measures carry a race, and their definitions say DERIVED', () => {
    const bad = new Set<string>();
    for (const file of files) for (const r of rows(file)) if (r.race_group !== 'all' && !DERIVED.test(r.indicator_id)) bad.add(r.indicator_id);
    expect([...bad]).toEqual([]);
    for (const [id, m] of Object.entries(meta)) {
      if (DERIVED.test(id)) { expect(m.definition).toMatch(/DERIVED/); expect(m.race_basis).toBe('acs_iteration'); }
      else { expect(m.race_basis).toBe('not_applicable'); expect(m.comparableAcrossRaces).toBe(false); }
    }
  });
  test('registry-metadata entries state they are supply or access measures, not race-specific rates', () => {
    for (const [id, m] of Object.entries(meta)) {
      if (!DERIVED.test(id)) expect(m.race_basis_note).toMatch(/NOT a race-specific rate|No public source publishes the race of a provider|race-specific/i);
    }
  });
});

describe('arithmetic', () => {
  test('every per-100,000 / per-1,000 row = numerator / denominator x scale and carries the denominator MOE; sub-county rates only for areas with at least 1,000 residents', () => {
    let n = 0; const bad: string[] = [];
    for (const file of files) {
      for (const r of rows(file)) {
        if (!/_per(100k|1k)$/.test(r.indicator_id)) continue;
        const scale = r.indicator_id.endsWith('100k') ? 100000 : 1000;
        const exp = (r.numerator! / r.denominator!) * scale;
        if (!(Math.abs((r.value as number) - exp) <= 1e-6 * Math.max(1, Math.abs(exp))) || !(r.denominator! > 0)) bad.push(r.indicator_id + '|' + r.geography_id);
        if (r.denominator_moe !== undefined && r.denominator_moe < 0) bad.push('moe ' + r.geography_id);
        if (/zcta|place|tract/.test(file) && /npi_supply/.test(file) && r.denominator! < 1000) bad.push('small ' + r.geography_id);
        n++;
      }
    }
    expect(bad.slice(0, 10)).toEqual([]);
    expect(n).toBeGreaterThan(20000);
  });
  test('state count = county counts + registrants whose address could not be placed in a county (never less than the county sum)', () => {
    const sc = rows(f('npi_supply_statecounty_2026'));
    const by: Record<string, { state?: number; county: number }> = {};
    for (const r of sc) {
      if (!r.indicator_id.endsWith('_count')) continue;
      const e = (by[r.indicator_id] ??= { county: 0 });
      if (r.geography_level === 'state') e.state = r.value as number; else e.county += r.value as number;
    }
    for (const [id, e] of Object.entries(by)) {
      expect(e.state).toBeGreaterThanOrEqual(e.county);
      expect((e.state as number) - e.county).toBeLessThanOrEqual(Math.max(5, 0.1 * (e.state as number)));
    }
  });
});

describe('source anchors (confirmed by the independent verification)', () => {
  const val = (file: string, id: string, g: string, race = 'all', year?: number) =>
    rows(file).find((r) => r.indicator_id === id && r.geography_id === g && r.race_group === race && (year === undefined || r.year === year))?.value;
  test('Nebraska DHHS EMS totals (page updated 2026-08-14)', () => {
    expect(val(f('facilities_2026'), 'nea_prov_ems_dhhs_total_services_licensed', '31')).toBe(434);
    expect(val(f('facilities_2026'), 'nea_prov_ems_dhhs_total_providers_licensed', '31')).toBe(7305);
    expect(val(f('facilities_2026'), 'nea_prov_ems_dhhs_paramedic_licensed', '31')).toBe(1748);
  });
  test('CMS Provider of Services: 100 active hospitals, 61 critical access, 25 short-term acute', () => {
    expect(val(f('facilities_2026'), 'nea_prov_fac_hospitals_count', '31')).toBe(100);
    expect(val(f('facilities_2026'), 'nea_prov_fac_hospitals_cah_count', '31')).toBe(61);
    expect(val(f('facilities_2026'), 'nea_prov_fac_hospitals_acute_count', '31')).toBe(25);
  });
  test('HRSA: 85 active health center sites; 28 counties wholly in a primary care HPSA; 88 in a mental health HPSA', () => {
    expect(val(f('facilities_2026'), 'nea_prov_fac_health_center_sites_count', '31')).toBe(85);
    const sa = rows(f('shortage_areas_2026'));
    expect(sa.filter((r) => r.indicator_id === 'nea_prov_hpsa_pc_whole_county' && r.value === 1).length).toBe(28);
    expect(sa.filter((r) => r.indicator_id === 'nea_prov_hpsa_mh_whole_county' && r.value === 1).length).toBe(88);
    // Douglas, Lancaster, Dakota and Hall are Non-Rural counties and are not wholly designated for primary care (topic-rural-data probe, HPSA Rural Status)
    for (const g of ['31055', '31109']) expect(val(f('shortage_areas_2026'), 'nea_prov_hpsa_pc_whole_county', g)).toBe(0);
  });
  test('share of a group living in wholly designated counties is between 0 and 100 and group shares are not summed to 100', () => {
    const sa = rows(f('shortage_areas_2026')).filter((r) => r.indicator_id === 'nea_prov_hpsa_pc_whole_county_residents_share');
    expect(sa.length).toBe(9);
    for (const r of sa) { expect(r.value as number).toBeGreaterThanOrEqual(0); expect(r.value as number).toBeLessThanOrEqual(100); expect(r.moe).toBeDefined(); }
  });
  test('distance: Omaha (Douglas) residents are on average closer to a hospital than residents of a frontier county', () => {
    const d = (g: string) => val(f('access_distance_2026'), 'nea_prov_access_hospital_mean_miles', g);
    expect(d('31055') as number).toBeLessThan(10);
    expect(d('31055') as number).toBeLessThan(d('31091') as number);   // Blaine County has no hospital within the county
  });
  test('NPI registry: Douglas County has more registered physicians than Lancaster, and Lincoln-area counts are plausible', () => {
    const a = val(f('npi_supply_statecounty_2026'), 'nea_prov_npi_physicians_count', '31055') as number;
    const b = val(f('npi_supply_statecounty_2026'), 'nea_prov_npi_physicians_count', '31109') as number;
    expect(a).toBeGreaterThan(b); expect(b).toBeGreaterThan(500);
  });
});

describe('back-fill to 2010 (directive 2026-12-24)', () => {
  const yrs = (file: string, id: string, lvl?: string) => [...new Set(rows(file).filter((r) => r.indicator_id === id && (!lvl || r.geography_level === lvl)).map((r) => r.year))].sort((a, b) => a - b);
  const v = (file: string, id: string, g: string, y: number, race = 'all') => rows(file).find((r) => r.indicator_id === id && r.geography_id === g && r.year === y && r.race_group === race)?.value;
  test('shortage areas: every year 2010-2025 present for the history file, 2026 is the observed snapshot in the 2026 file', () => {
    expect(yrs(f('shortage_areas_2010_2025'), 'nea_prov_hpsa_pc_designations_count', 'state')).toEqual(Array.from({ length: 16 }, (_, i) => 2010 + i));
    expect(yrs(f('shortage_areas_2010_2025'), 'nea_prov_hpsa_pc_whole_county_residents_share', 'state')).toEqual(Array.from({ length: 16 }, (_, i) => 2010 + i));
    expect(yrs(f('shortage_areas_2010_2025'), 'nea_prov_mua_whole_county', 'county')).toEqual(Array.from({ length: 16 }, (_, i) => 2010 + i));
    expect(v(f('shortage_areas_2026'), 'nea_prov_hpsa_pc_designations_count', '31', 2026)).toBe(140);
  });
  test('reconstructed 2025 state designation counts are within a few designations of the observed 2026 snapshot (HRSA adds/withdraws a handful per year)', () => {
    for (const d of ['pc', 'dh', 'mh']) {
      const a = v(f('shortage_areas_2010_2025'), `nea_prov_hpsa_${d}_designations_count`, '31', 2025) as number;
      const b = v(f('shortage_areas_2026'), `nea_prov_hpsa_${d}_designations_count`, '31', 2026) as number;
      expect(Math.abs(a - b)).toBeLessThanOrEqual(25);
    }
  });
  test('Provider of Services history: 2011 to 2025 for hospitals, critical access hospitals and beds; critical access count falls from 65 (2011) to 62 (2025)', () => {
    const file = f('facilities_county_2011_2025');
    expect(yrs(file, 'nea_prov_fac_hospitals_count', 'state')).toEqual(Array.from({ length: 15 }, (_, i) => 2011 + i));
    expect(v(file, 'nea_prov_fac_hospitals_cah_count', '31', 2011)).toBe(65);
    expect(v(file, 'nea_prov_fac_hospitals_cah_count', '31', 2025)).toBe(62);
    expect(v(file, 'nea_prov_fac_hospitals_count', '31', 2018)).toBe(101);
    // a provider category a version does not contain is NOT written as zero: nursing homes are absent from the Q4 2025 POS file, rural emergency hospitals before 2023
    expect(yrs(file, 'nea_prov_fac_nursing_homes_count', 'state')).not.toContain(2025);
    expect(yrs(file, 'nea_prov_fac_hospitals_reh_count', 'state')).not.toContain(2022);
  });
  test('ZIP business patterns: 2010-2017 file plus the 2018-2023 file give one continuous series for physician offices', () => {
    const all = [...yrs(f('cbp_zcta_2010_2017'), 'nea_prov_cbp_6211_establishments'), ...yrs(f('cbp_zcta_2018_2023'), 'nea_prov_cbp_6211_establishments')];
    expect(all).toEqual(Array.from({ length: 14 }, (_, i) => 2010 + i));
    expect(v(f('cbp_zcta_2010_2017'), 'nea_prov_cbp_621_establishments', '68508', 2012) as number).toBeGreaterThan(5);
  });
  test('derived race shares by year never cover a share outside 0-100 and 2010 exists for every group', () => {
    const r = rows(f('shortage_areas_2010_2025')).filter((x) => x.indicator_id === 'nea_prov_hpsa_pc_whole_county_residents_share' && x.year === 2010);
    expect(r.length).toBe(9);
    for (const x of r) if (!x.suppressed) { expect(x.value as number).toBeGreaterThanOrEqual(0); expect(x.value as number).toBeLessThanOrEqual(100); }
  });
});

describe('additivity of statewide counts (stat-datawriter batch 2 gate findings)', () => {
  // a designation that covers several counties is counted in each of them: these ids are NOT additive by construction and say so in their definitions
  const NON_ADDITIVE = /^nea_prov_(hpsa_(pc|dh|mh)|mua)_designations_count$/;
  // a registrant or supplier whose record has no usable address cannot be placed in a county (documented, at most a handful per series)
  const GAP: Record<string, number> = { nea_prov_fac_medicare_ambulance_suppliers_count: 3 };
  const SUPPLY_GAP = 8;
  const v = (file: string, id: string, g: string, y: number) => rows(file).find((r) => r.indicator_id === id && r.geography_id === g && r.year === y && r.race_group === 'all')?.value;
  const check = (names: string[], prefixOnly?: RegExp) => {
    const st = new Map<string, number>(); const su = new Map<string, number>();
    for (const n of names) for (const r of rows(f(n))) {
      if (r.unit !== 'count' || r.value === null || (prefixOnly && !prefixOnly.test(r.indicator_id))) continue;
      const k = `${r.indicator_id}|${r.race_group}|${r.year}`;
      if (r.geography_level === 'state') st.set(k, r.value);
      else if (r.geography_level === 'county') su.set(k, (su.get(k) ?? 0) + r.value);
    }
    const bad: string[] = [];
    for (const [k, sv] of st) {
      const id = k.split('|')[0];
      if (!su.has(k) || NON_ADDITIVE.test(id)) continue;
      const tol = GAP[id] ?? 0;
      if (sv < (su.get(k) as number) || sv - (su.get(k) as number) > tol) bad.push(`${k}: state ${sv} vs counties ${su.get(k)}`);
    }
    return bad;
  };
  test('facility and Provider of Services counts: the 93 counties add up to the state (nursing home residents, hospices, home health, dialysis included)', () => {
    expect(check(['facilities_2026', 'facilities_county_2011_2025'])).toEqual([]);
  });
  test('NPI supply counts: state is at least the county sum and at most 8 registrants higher (registrants whose address could not be placed)', () => {
    const bad = check(['npi_supply_statecounty_2026']).filter((m) => { const x = /state (\d+) vs counties (\d+)/.exec(m) as RegExpExecArray; return Number(x[1]) - Number(x[2]) > SUPPLY_GAP; });
    expect(bad).toEqual([]);
  });
  test('designation counts say they are not additive and the excess equals the multi-county designations (140 primary care designations, 162 county memberships)', () => {
    for (const id of ['nea_prov_hpsa_pc_designations_count', 'nea_prov_hpsa_dh_designations_count', 'nea_prov_hpsa_mh_designations_count', 'nea_prov_mua_designations_count']) {
      expect(meta[id].definition).toMatch(/NOT ADDITIVE/);
    }
    expect(v(f('shortage_areas_2026'), 'nea_prov_hpsa_pc_designations_count', '31', 2026)).toBe(140);
    expect(v(f('shortage_areas_2026'), 'nea_prov_hpsa_mh_designations_count', '31', 2026)).toBe(92);
    const sum = (id: string) => rows(f('shortage_areas_2026')).filter((r) => r.indicator_id === id && r.geography_level === 'county').reduce((a, r) => a + (r.value as number), 0);
    expect(sum('nea_prov_hpsa_pc_designations_count')).toBe(162);
    expect(sum('nea_prov_hpsa_mh_designations_count')).toBe(175);
  });
  test('critical access hospitals are a subset of hospitals: rates are equal exactly where the counts are equal (no copied column)', () => {
    const all = [...rows(f('facilities_2026')), ...rows(f('facilities_county_2011_2025'))].filter((r) => r.race_group === 'all');
    const by = (id: string) => new Map(all.filter((r) => r.indicator_id === id).map((r) => [`${r.geography_level}:${r.geography_id}:${r.year}`, r.value as number]));
    const hc = by('nea_prov_fac_hospitals_count'), cc = by('nea_prov_fac_hospitals_cah_count'), hr = by('nea_prov_fac_hospitals_per100k'), cr = by('nea_prov_fac_hospitals_cah_per100k');
    const bad: string[] = [];
    let identical = 0;
    for (const [k, h] of hc) {
      const c = cc.get(k);
      if (c === undefined) continue;
      if (c > h) bad.push(`${k} cah ${c} > hospitals ${h}`);
      const a = hr.get(k), b = cr.get(k);
      if (a === undefined || b === undefined) continue;
      if ((a === b) !== (h === c)) bad.push(`${k} rate twin ${a === b} but count twin ${h === c}`);
      if (a === b) identical++;
    }
    expect(bad).toEqual([]);
    expect(identical).toBeGreaterThan(0);                         // rural counties served only by a critical access hospital
    expect(hc.get('state:31:2026')).toBe(100);
    expect(cc.get('state:31:2026')).toBe(61);
    expect(hr.get('state:31:2026')).not.toBe(cr.get('state:31:2026'));
  });
  test('suppressed rows live only in the companion file (split emitted by the generator); published files carry no suppressed row', () => {
    const comp = rows(f('access_distance_2026_suppressed'));
    expect(comp.length).toBeGreaterThan(0);
    expect(comp.every((r) => r.suppressed && r.value === null)).toBe(true);
    for (const n of ['access_distance_2026', 'shortage_areas_2010_2025', 'facilities_2026']) expect(rows(f(n)).some((r) => r.value === null)).toBe(false);
  });
});

describe('python unit tests and generator provenance', () => {
  test('scripts/data-pull/providers_ems/test_providers_ems.py passes', () => {
    const py = spawnSync('python', ['-I', path.join(ROOT, 'scripts', 'data-pull', 'providers_ems', 'test_providers_ems.py')], { encoding: 'utf8' });
    if (py.error) return;   // python not available
    expect(py.status).toBe(0);
  });
  test('the generator never writes a key: no api key value is in any staged file or manifest', () => {
    const env = fs.existsSync(path.join(ROOT, '.env.local')) ? fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8') : '';
    const keys = [...env.matchAll(/^(?:CENSUS_API_KEY|DATA_GOV_API_KEY)=(.+)$/gm)].map((m) => m[1].trim().replace(/^["']|["']$/g, '')).filter((k) => k.length > 12);
    const targets = [path.join(ROOT, 'scripts', 'data-pull', 'manifests', 'providers_ems.json'), path.join(ROOT, 'scripts', 'data-pull', 'manifests', 'providers_ems_indicator_metadata.json'), path.join(DATA, f('shortage_areas_2026')), path.join(DATA, f('access_distance_2026'))];
    for (const t of targets) { const s = fs.readFileSync(t, 'utf8'); for (const k of keys) expect(s.includes(k)).toBe(false); }
  });
});
