/**
 * topic-workforce-jobs (keyed API scope): precision_basis on every staged BLS/DOL indicator, the DOL catalog findings, and a guard that
 * the keyed scripts read keys by variable name only. Reads provider metadata and small JSON files; no network, no key values.
 */
import fs from 'node:fs';
import path from 'node:path';
import { PRECISION_BASES } from '../lib/reliability';

const ROOT = path.join(__dirname, '..');
const MAN = path.join(ROOT, 'scripts/data-pull/manifests');
const WJ = path.join(ROOT, 'scripts/data-pull/workforce_jobs');
const bls: Record<string, any> = JSON.parse(fs.readFileSync(path.join(MAN, 'workforce_jobs_bls_indicator_metadata.json'), 'utf8'));
const dolPath = path.join(MAN, 'workforce_jobs_dol_indicator_metadata.json');
const dol: Record<string, any> | null = fs.existsSync(dolPath) ? JSON.parse(fs.readFileSync(dolPath, 'utf8')) : null;

describe('precision_basis on keyed-source indicators', () => {
  it.each(Object.keys(bls))('BLS %s declares a registry precision_basis consistent with its estimate type', (id) => {
    const m = bls[id];
    expect(PRECISION_BASES).toContain(m.precision_basis);
    if (m.reliability_basis === 'administrative_count') expect(m.precision_basis).toBe('exact_count');
    if (m.reliability_basis === 'model_based_no_margin_published') expect(m.precision_basis).toBe('modeled');
    if (m.reliability_basis === 'sample_based_no_se_published') expect(m.precision_basis).toBe('source_publishes_none');
  });
  (dol ? it.each(Object.keys(dol)) : it.skip.each(['(DOL files not staged yet: DOL_API_KEY absent)']))('DOL %s is an exact administrative count', (id: string) => {
    const m = (dol as any)[id];
    expect(m.precision_basis).toBe('exact_count');
    expect(PRECISION_BASES).toContain(m.precision_basis);
    expect(m.domain).toBe('workforce');
  });
});

describe('DOL catalog findings', () => {
  const f = JSON.parse(fs.readFileSync(path.join(WJ, 'dol/out/dol_catalog_findings.json'), 'utf8'));
  it('records what the API serves and what it does not', () => {
    expect(f.families.apprenticeship_by_race.served_by_api).toBe(true);
    expect(f.families.ui_weekly_claims_state.served_by_api).toBe(true);
    expect(f.families.wioa_performance.status).toBe('not published via API');
    expect(f.families.ui_claimant_characteristics_eta203.status).toBe('not published via API');
  });
});

describe('key handling in the keyed scripts', () => {
  const files = ['secure.py', 'bls/common.py', 'bls/fetch_v2.py', 'dol/dol_api.py', 'dol/pull_dol.py'].map((p) => fs.readFileSync(path.join(WJ, p), 'utf8'));
  it('never prints a key value and never puts a key in a URL for BLS', () => {
    const all = files.join('\n');
    expect(all).not.toMatch(/print\([^)]*get_key\(/);
    expect(all).not.toMatch(/[?&]registrationkey=/i);
    expect(all).toMatch(/get_key\("BLS_API_KEY"\)/);
    expect(all).toMatch(/get_key\("DOL_API_KEY"\)/);
  });
});
