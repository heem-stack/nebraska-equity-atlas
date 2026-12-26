/**
 * The analyze pages load their large JSON client-side (instead of inlining it in the HTML).
 * This exercises the real loader: loading state -> failure with a retry button -> successful retry.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

jest.mock('@/components/analyze-client', () => ({
  __esModule: true,
  default: (p: { data: unknown[]; defaultDomain?: string }) =>
    React.createElement('div', { 'data-testid': 'client', 'data-rows': String(p.data.length), 'data-domain': p.defaultDomain ?? '' }),
}));

import AnalyzeDataLoader from '@/components/analyze-data-loader';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

function mockFetch(ok: boolean) {
  const fn = jest.fn(async (url: string) => ({
    ok,
    status: ok ? 200 : 503,
    json: async () => (/analyze_tools_data|zcta_black_population_concentration|zcta_black_white_gap/.test(url) ? {} : [{ geography_id: '31055' }]),
  }));
  (global as unknown as { fetch: unknown }).fetch = fn;
  return fn;
}

describe('AnalyzeDataLoader', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('shows an error with a retry button when the data cannot load, then recovers on retry', async () => {
    mockFetch(false);
    await act(async () => { root.render(<AnalyzeDataLoader defaultDomain="health" />); });
    await flush();

    const status = container.querySelector('[role="status"]')!;
    expect(status.textContent).toContain('Could not load the equity data');
    const retry = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Try again')!;
    expect(retry).toBeTruthy();
    // the tools still render (empty) so the page layout and server text never disappear
    expect(container.querySelector('[data-testid="client"]')!.getAttribute('data-domain')).toBe('health');

    const okFetch = mockFetch(true);
    await act(async () => { retry.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush();

    expect(okFetch).toHaveBeenCalled();
    expect(container.querySelector('[role="status"]')!.textContent).toBe('');
    expect(Number(container.querySelector('[data-testid="client"]')!.getAttribute('data-rows'))).toBeGreaterThan(0);
  });
});
