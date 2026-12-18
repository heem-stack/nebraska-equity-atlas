/**
 * Regression test for: "Clear filters" left the equity-only toggle on.
 *
 * Root cause: the Clear-filters button's onClick reset search/domainFilter/chamberFilter/
 * statusTab but never called setEquityOnly(false). Reproduced live (toggle on, add a filter,
 * click Clear filters -> aria-pressed stayed "true"), fixed by adding the missing call.
 * This test exercises the real component (not a mock of it) so it fails again if the reset
 * is ever dropped.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import LegislationClient from '@/components/legislation-client';

// ts-jest's tsconfig here uses the classic JSX transform (jsx: 'react'), which compiles every
// .tsx file's JSX -- including legislation-client.tsx's own, which (per the project's real
// tsconfig.json "jsx": "preserve" + Next.js's automatic runtime) never imports React itself --
// to bare `React.createElement(...)` calls. Exposing React as a Node global, read before any
// component actually renders, lets those bare calls resolve without editing the component or
// the shared jest.config.js.
(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function click(el: Element) {
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

function findButtonByText(container: HTMLElement, text: string): HTMLButtonElement {
  const btn = [...container.querySelectorAll('button')].find((b) =>
    (b.textContent ?? '').includes(text)
  );
  if (!btn) throw new Error(`No button found with text "${text}"`);
  return btn as HTMLButtonElement;
}

describe('Legislation Clear filters', () => {
  let container: HTMLDivElement;
  let root: Root;
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => [],
    }) as unknown as typeof fetch;
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    global.fetch = originalFetch;
  });

  it('resets the equity-only toggle along with search/domain/chamber/status', async () => {
    await act(async () => {
      root = createRoot(container);
      root.render(<LegislationClient />);
    });

    const equityToggle = findButtonByText(container, 'Show equity-relevant bills only');
    expect(equityToggle.getAttribute('aria-pressed')).toBe('false');

    // Turn the toggle on and apply a domain filter, exactly like the live repro.
    await act(async () => click(equityToggle));
    expect(equityToggle.getAttribute('aria-pressed')).toBe('true');

    const economicsChip = findButtonByText(container, 'Economics');
    await act(async () => click(economicsChip));

    const clearBtn = findButtonByText(container, 'Clear filters');
    await act(async () => click(clearBtn));

    // The domain filter must clear...
    expect(economicsChip.className).not.toMatch(/legislation-chip--active/);
    // ...and so must the equity-only toggle, which is the bug this test guards against.
    expect(equityToggle.getAttribute('aria-pressed')).toBe('false');
  });
});
