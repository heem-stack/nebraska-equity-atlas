/**
 * /analyze/civic (live-test D-08/D-15): the Voter Registration & Turnout card used hand-typed percentages ("Black 64%",
 * "ACS CPS 2022"). It now reads the statewide shard's CPS Voting and Registration Supplement rows, with the margin of error,
 * and says so when a group's estimate is suppressed or too imprecise to publish. Uses the real state shard.
 */
import fs from 'fs';
import path from 'path';
import { loadCivicCpsRows, cpsFigure, CPS_REGISTERED, CPS_TURNOUT, cpsRaceKey, LOW_RELIABILITY_MOE_PTS, differenceWithinMargin } from '@/lib/analyze-civic-shard';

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

  // live re-test B-10: Black 2020 registration 63.0% (+/-22.7 pts) was published while 2022/2024 were withheld
  it('one reliability rule: a published estimate is flagged low reliability exactly when its margin of error exceeds the limit', () => {
    expect(LOW_RELIABILITY_MOE_PTS).toBe(10);
    const black2020 = cpsFigure(rows, CPS_REGISTERED, 'black', 2020);
    expect(black2020.status).toBe('published');
    expect(black2020.moe).toBeCloseTo(22.74, 2);
    expect(black2020.lowReliability).toBe(true);
    const white2020 = cpsFigure(rows, CPS_REGISTERED, 'white', 2020);
    expect(white2020.lowReliability).toBe(false);
    for (const r of rows) {
      const f = cpsFigure(rows, r.indicator_id, r.race_group, r.year);
      if (f.status === 'published' && f.moe != null) expect({ r: `${r.race_group} ${r.year}`, low: f.lowReliability }).toEqual({ r: `${r.race_group} ${r.year}`, low: f.moe > LOW_RELIABILITY_MOE_PTS });
    }
  });

  it('a difference smaller than the combined margin of error is not detectable (Black 63.0% vs White 72.9% in 2020)', () => {
    const b = cpsFigure(rows, CPS_REGISTERED, 'black', 2020);
    const w = cpsFigure(rows, CPS_REGISTERED, 'white', 2020);
    if (b.status !== 'published' || w.status !== 'published') throw new Error('expected published');
    const d = differenceWithinMargin(b, w);
    expect(d).not.toBeNull();
    expect(d!.within).toBe(true);
    expect(d!.moe).toBeCloseTo(Math.sqrt(22.74 ** 2 + 4.11 ** 2), 1);
    // a clear difference is detected: all-races 2024 (73.75 +/- 4.04) vs Hispanic 2022 turnout is not used; use a made-up pair
    expect(differenceWithinMargin({ status: 'published', value: 80, moe: 3, lowReliability: false }, { status: 'published', value: 60, moe: 4, lowReliability: false })!.within).toBe(false);
    expect(differenceWithinMargin({ status: 'published', value: 80, moe: null, lowReliability: false }, { status: 'published', value: 60, moe: 4, lowReliability: false })).toBeNull();
  });
});
