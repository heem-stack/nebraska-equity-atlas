/**
 * /analyze/civic (live-test D-08/D-15): the Voter Registration & Turnout card used hand-typed percentages ("Black 64%",
 * "ACS CPS 2022"). It now reads the statewide shard's CPS Voting and Registration Supplement rows, with the margin of error,
 * and says so when a group's estimate is suppressed or too imprecise to publish. Uses the real state shard.
 */
import fs from 'fs';
import path from 'path';
import { loadCivicCpsRows, cpsFigure, CPS_REGISTERED, CPS_TURNOUT, cpsRaceKey } from '@/lib/analyze-civic-shard';

const SHARD = path.join(process.cwd(), 'public/data/geo_shards/state/31.json');

describe('CPS voter data from the state shard', () => {
  let rows: Awaited<ReturnType<typeof loadCivicCpsRows>>;
  beforeAll(async () => {
    const body = JSON.parse(fs.readFileSync(SHARD, 'utf8'));
    (global as unknown as { fetch: unknown }).fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => body }));
    rows = await loadCivicCpsRows();
  });

  it('keeps only the two CPS indicators, one row per indicator, group and year', () => {
    expect(rows.length).toBeGreaterThan(50);
    expect(new Set(rows.map((r) => r.indicator_id))).toEqual(new Set([CPS_REGISTERED, CPS_TURNOUT]));
    const keys = rows.map((r) => `${r.indicator_id}|${r.race_group}|${r.year}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('a published estimate carries its value and margin of error', () => {
    const f = cpsFigure(rows, CPS_REGISTERED, 'white', 2024);
    expect(f.status).toBe('published');
    expect(f.value).toBeCloseTo(78.53, 2);
    expect(f.moe).toBeCloseTo(4.03, 2);
  });

  it('a suppressed group is reported as suppressed, never as a number (Black 2024)', () => {
    const f = cpsFigure(rows, CPS_TURNOUT, 'black', 2024);
    expect(f.status).toBe('suppressed');
    expect(f.value).toBeUndefined();
  });

  it('an estimate with a coefficient of variation above 0.40 is "unreliable", not published (Hispanic 2022 turnout 16.75 +/- 14.52)', () => {
    const f = cpsFigure(rows, CPS_TURNOUT, 'hispanic', 2022);
    expect(f.status).toBe('unreliable');
    expect(f.value).toBeUndefined();
  });

  it('a group the survey does not publish is "none"', () => {
    expect(cpsFigure(rows, CPS_TURNOUT, 'poc', 2024).status).toBe('none');
  });

  it('the UI race keys map onto the shard race groups (NE State Avg is the all-races row)', () => {
    expect(cpsRaceKey('ne_state_avg')).toBe('all');
    expect(cpsRaceKey('black')).toBe('black');
    expect(cpsRaceKey('poc')).toBeNull();
    expect(cpsRaceKey('other')).toBeNull();
  });
});
