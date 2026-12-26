/**
 * Why an empty cell is empty (lib/cell-availability.ts), built from the pipeline's two availability files, with no per-indicator code.
 * Rule from stat-datawriter: published 0 and a suppression count -> "Suppressed by the source (small numbers)"; neither -> "Not published".
 */
import fs from 'fs';
import path from 'path';
import { cellAvailability, loadCellAvailability, resetCellAvailabilityCache, type AvailabilityData } from '@/lib/cell-availability';

const DATA = path.join(__dirname, '..', 'public', 'data');
const readJson = (f: string) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8').replace(/^\uFEFF/, ''));

const SYN: AvailabilityData = {
  published: {
    ind_a: { county: { black: 12, white: 40 }, state: { black: 1 } },
    ind_b: { county: { white: 5 } },
    ind_c: { state: { all: 2 } },
  },
  suppressed: {
    ind_a: { county: { black: { suppressed: 3, reasons: { low_n: 3 } } } },
    ind_b: { county: { black: { suppressed: 9, reasons: { low_n: 2, high_moe: 7 } }, aian: { suppressed: 4, reasons: { api_no_estimate: 4 } }, asian: { suppressed: 1, reasons: { zero_population: 1 } }, nhpi: { suppressed: 2, reasons: { 'top-coded by source: Prevalence shown as >=90% to protect privacy': 2 } } } },
    ind_c: { state: { white: 2 } },
  },
};

describe('cellAvailability', () => {
  it('published elsewhere for the group: says the source publishes it for other places or years, never "suppressed"', () => {
    const a = cellAvailability(SYN, 'ind_a', 'county', 'black');
    expect(a.kind).toBe('published_elsewhere');
    expect(a.text).toMatch(/other places or years/);
    expect(a.text).not.toMatch(/uppressed/);
  });

  it('nothing published and a suppression count -> "Suppressed by the source (small numbers)"', () => {
    const b = cellAvailability(SYN, 'ind_b', 'county', 'black');
    // dominant reason is high_moe (7 of 9), which is the atlas withholding, not the source
    expect(b.kind).toBe('withheld_high_moe');
    const c = cellAvailability(SYN, 'ind_c', 'state', 'white');
    expect(c.kind).toBe('suppressed_small_numbers');
    expect(c.text).toBe('Suppressed by the source (small numbers)');
    expect(c.short).toBe('Suppressed');
  });

  it('maps each pipeline reason to what it means', () => {
    expect(cellAvailability(SYN, 'ind_b', 'county', 'aian').kind).toBe('no_estimate');
    expect(cellAvailability(SYN, 'ind_b', 'county', 'aian').short).toBe('No estimate');
    // fold rows whose AIAN cells were White alone: withheld, read as no estimate, never as suppressed-for-small-numbers or a zero
    const mapErr: AvailabilityData = { published: { ind_m: { place: { white: 3 } } }, suppressed: { ind_m: { place: { aian: { suppressed: 5, reasons: { source_race_mapping_error_aian_cells_were_white_alone_pending_regeneration: 5 } } } } } };
    expect(cellAvailability(mapErr, 'ind_m', 'place', 'aian').kind).toBe('no_estimate');
    expect(cellAvailability(SYN, 'ind_b', 'county', 'asian').kind).toBe('no_residents');
    expect(cellAvailability(SYN, 'ind_b', 'county', 'nhpi').kind).toBe('top_coded');
  });

  it('in neither file for a known indicator -> "Not published by the source for this group"', () => {
    const n = cellAvailability(SYN, 'ind_b', 'state', 'black');
    expect(n.kind).toBe('not_published');
    expect(n.text).toBe('Not published by the source for this group');
  });

  it('an indicator the pipeline does not list, or files not loaded: unknown, with no text, so the cell keeps its plain dash', () => {
    expect(cellAvailability(SYN, 'ind_zz', 'county', 'black')).toEqual({ kind: 'unknown', text: '', short: '' });
    expect(cellAvailability(null, 'ind_a', 'county', 'black')).toEqual({ kind: 'unknown', text: '', short: '' });
  });
});

describe('the shipped files', () => {
  const pub = readJson('published_by_race.json').ids as AvailabilityData['published'];
  const sup = readJson('suppression_summary.json').ids as AvailabilityData['suppressed'];

  it('every suppressed (id, level, race) with nothing published reads as a suppression kind, not "not published"', () => {
    let checked = 0;
    for (const [id, levels] of Object.entries(sup)) {
      for (const [level, races] of Object.entries(levels)) {
        for (const [race, e] of Object.entries(races)) {
          const n = typeof e === 'number' ? e : e.suppressed ?? 0;
          if (!(n > 0) || (pub[id]?.[level]?.[race] ?? 0) > 0) continue;
          const kind = cellAvailability({ published: pub, suppressed: sup }, id, level, race).kind;
          expect(['suppressed_small_numbers', 'withheld_high_moe', 'no_estimate', 'no_residents', 'top_coded']).toContain(kind);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('the loader reads both files, once, and returns null when either is unreadable', async () => {
    resetCellAvailabilityCache();
    const calls: string[] = [];
    const ok = await loadCellAvailability(async (u) => { calls.push(u); return readJson(path.basename(u)); });
    expect(ok && Object.keys(ok.published).length).toBeGreaterThan(1000);
    await loadCellAvailability(async () => { throw new Error('should not refetch'); });
    expect(calls).toEqual(['/data/published_by_race.json', '/data/suppression_summary.json']);
    resetCellAvailabilityCache();
    expect(await loadCellAvailability(async () => { throw new Error('404'); })).toBeNull();
    resetCellAvailabilityCache();
  });
});
