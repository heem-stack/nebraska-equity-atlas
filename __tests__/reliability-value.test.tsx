import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { classifyReliability } from '@/lib/reliability';
import { ReliableValue, ReliabilityBadge, ReliabilityLegend } from '@/components/reliability-value';

const mk = (o: Parameters<typeof classifyReliability>[0]) => classifyReliability(o);
const html = (el: React.ReactElement) => renderToStaticMarkup(el);

describe('ReliableValue renders each status per the standard', () => {
  const reliable = mk({ value: 50, unit: 'percent_0_100', source_family: 'acs', moe: 2 });
  const caution = mk({ value: 100, unit: 'count', source_family: 'acs', moe: 30 });
  const unreliable = mk({ value: 100, unit: 'count', source_family: 'acs', moe: 57.6 });
  const suppressed = mk({ value: null, unit: 'count', suppressed: true, suppression_reason: 'small_denominator' });
  const modeled = mk({ value: 12, unit: 'percent_0_100', source_family: 'places', moe: 3 });
  const exactZero = mk({ value: 0, unit: 'percent_0_100', group_population: 0, zero_is_exact: true });
  const ctx = { level: 'county', unit: 'count', race: 'black' };
  test('reliable is the plain value with no badge', () => {
    const h = html(<ReliableValue result={reliable} text="50.0%" ctx={ctx} />);
    expect(h).toContain('50.0%'); expect(h).not.toContain('data-reliability');
  });
  test('caution shows the value, the badge and optionally the interval', () => {
    const h = html(<ReliableValue result={caution} text="100" ctx={ctx} showInterval digits={0} />);
    expect(h).toContain('100'); expect(h).toContain('Use with caution'); expect(h).toContain('95% interval');
  });
  test('modeled is labelled', () => { expect(html(<ReliableValue result={modeled} text="12.0%" ctx={ctx} />)).toContain('Modeled estimate'); });
  test('unreliable is never a bare number: withheld text plus badge by default', () => {
    const h = html(<ReliableValue result={unreliable} text="100" ctx={ctx} />);
    expect(h).not.toMatch(/>100</); expect(h).toContain('Unreliable'); expect(h).toContain('Unreliable (too few cases)');
  });
  test('unreliable may be revealed only inside the warning box (detail panels)', () => {
    const h = html(<ReliableValue result={unreliable} text="100" ctx={ctx} revealUnreliable />);
    expect(h).toContain('line-through'); expect(h).toContain('dashed'); expect(h).toContain('not reliable');
  });
  test('suppressed and exact-zero never show a number even when asked to reveal', () => {
    const s = html(<ReliableValue result={suppressed} text="33" ctx={ctx} revealUnreliable />);
    expect(s).not.toMatch(/>33</); expect(s).toContain('Suppressed');
    const z = html(<ReliableValue result={exactZero} text="0%" ctx={ctx} revealUnreliable />);
    expect(z).not.toContain('0%'); expect(z).toContain('No residents of this group');
  });
  test('badge alone and legend', () => {
    expect(html(<ReliabilityBadge result={reliable} />)).toBe('');
    expect(html(<ReliabilityLegend />)).toContain('Values marked &#x27;Use with caution&#x27;');
    expect(html(<ReliabilityLegend short />)).toContain('not ranked');
  });
  test('no emoji and an icon for every non-reliable state', () => {
    for (const r of [caution, unreliable, suppressed, modeled, exactZero]) {
      const h = html(<ReliabilityBadge result={r} />); expect(h).toContain('<svg'); expect(/[\u{1F300}-\u{1FAFF}]/u.test(h)).toBe(false);
    }
  });
});
