import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Check, Download } from 'lucide-react';
import { Icon } from '@/components/icon';

(global as unknown as { React: typeof React }).React = React;

describe('Icon wrapper (lucide-react, replaces emoji)', () => {
  it('renders a decorative icon hidden from assistive tech', () => {
    const html = renderToStaticMarkup(<Icon icon={Download} />);
    expect(html).toMatch(/^<svg /);
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('focusable="false"');
    expect(html).not.toContain('role="img"');
    expect(html).toContain('width="1em"');
    expect(html).toContain('vertical-align:-0.125em');
  });

  it('renders a meaningful icon with an accessible name', () => {
    const html = renderToStaticMarkup(<Icon icon={Check} label="Eligible" size={20} />);
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Eligible"');
    expect(html).not.toContain('aria-hidden="true"');
    expect(html).toContain('width="20"');
  });
});
