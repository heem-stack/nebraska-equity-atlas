/**
 * R1 on /legislation: a bill's description was cut at 150 characters with "…" in the card. The full text is shown and wraps.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import LegislationClient from '../components/legislation-client';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LONG = 'Interim study to examine funding sources, fee structures, service types, oversight structures, reimbursement structures, and appropriations for cross-system services between child welfare and juvenile justice and the long tail of a very long description that must be readable to the very last word END_MARKER';
const BILL = {
  bill_id: 's1', bill_number: 'LR452', bill_type: 'R', body: 'S', title: 'Short title', description: LONG,
  status: '1', status_date: '2025-02-01', last_action: 'x', last_action_date: '2025-02-01',
  equity_keyword: 'False', keywords: '', url: 'https://legiscan.com/NE/bill/LR452/2025',
  equity_domain: 'Economics', equity_domains: ['Economics'], domain_confidence: 0.9,
};

describe('Legislation bill cards show full text', () => {
  let container: HTMLDivElement;
  let root: Root;
  const originalFetch = global.fetch;
  beforeEach(async () => {
    global.fetch = ((u: RequestInfo | URL) => Promise.resolve({ ok: true, json: async () => (String(u).includes('legislation_bills_v2') ? [BILL] : []) } as Response)) as typeof fetch;
    container = document.createElement('div');
    document.body.appendChild(container);
    await act(async () => { root = createRoot(container); root.render(<LegislationClient />); });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); global.fetch = originalFetch; });

  test('a long description is rendered in full with no ellipsis', () => {
    const d = container.querySelector('.legislation-bill-description')!;
    expect(d.textContent).toBe(LONG);
    expect(d.textContent).toContain('END_MARKER');
    expect(d.textContent).not.toMatch(/…$/);
  });

  test('no bill title or description element clips its text', () => {
    for (const el of container.querySelectorAll('.legislation-bill-title, .legislation-bill-description')) {
      const st = (el as HTMLElement).style;
      expect(st.textOverflow).toBe('');
      expect(st.whiteSpace).not.toBe('nowrap');
    }
  });
});
