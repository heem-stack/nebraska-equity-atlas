'use client';

import React, { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';

/**
 * A wide table in a narrow box: a keyboard-focusable, named scroll region with a visible cue that more columns are off to the side.
 *
 * Before this wrapper the tables of the Grant Builder scrolled sideways inside a 266 px box with the Ratio column half cut off and the Reading
 * column out of sight, and nothing said so. The cue has three parts, all driven by measurement so none shows when the table fits:
 *   - a hint line above the table ("Scroll sideways to see all columns"), tied to the region with aria-describedby;
 *   - an edge shadow on the side that still has columns (data-more-left / data-more-right on the wrapper, styled in app/globals.css);
 *   - the region itself takes focus (tabIndex 0, role="region", aria-label) so a keyboard user can scroll it with the arrow keys.
 * The wrapper is max-width 100% and min-width 0, so it can never widen the page.
 */
export default function ScrollableTable({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const hintId = useId();
  const [state, setState] = useState({ overflow: false, left: false, right: false });

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const overflow = el.scrollWidth > el.clientWidth + 1;
    const left = overflow && el.scrollLeft > 1;
    const right = overflow && el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setState((prev) => (prev.overflow === overflow && prev.left === left && prev.right === right ? prev : { overflow, left, right }));
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    measure();
    const details = el.closest('details');
    const onToggle = () => measure();
    window.addEventListener('resize', measure);
    details?.addEventListener('toggle', onToggle);
    // a table inside a closed <details> has no width until it opens; the observer also catches a font or container change
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => measure()) : null;
    if (ro) {
      ro.observe(el);
      if (el.firstElementChild) ro.observe(el.firstElementChild);
    }
    return () => {
      window.removeEventListener('resize', measure);
      details?.removeEventListener('toggle', onToggle);
      ro?.disconnect();
    };
  }, [measure]);

  return (
    <>
      {state.overflow && (
        <p id={hintId} data-testid="scroll-hint" className="scroll-region__hint">
          Scroll sideways to see all columns
        </p>
      )}
      <div
        className="scroll-region-wrap"
        data-more-left={state.left ? 'true' : undefined}
        data-more-right={state.right ? 'true' : undefined}
      >
        <div
          ref={ref}
          className="scroll-region"
          role="region"
          tabIndex={0}
          aria-label={label}
          aria-describedby={state.overflow ? hintId : undefined}
          onScroll={measure}
        >
          {children}
        </div>
      </div>
    </>
  );
}
