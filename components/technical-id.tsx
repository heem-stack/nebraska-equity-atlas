'use client';

import { useState } from 'react';

/**
 * Hides a raw internal identifier (e.g. `acs5_2022.bachelors_or_higher`) behind a disclosure
 * toggle, so the default view shows only a human-readable label. The id is still reachable —
 * for a researcher who wants to cite or cross-reference it — but no longer shown to every
 * visitor by default. Replaces downloads-client.tsx's always-visible monospace id line.
 */
export default function TechnicalId({ id }: { id: string }) {
  const [shown, setShown] = useState(false);
  return (
    <div style={{ marginTop: '2px' }}>
      <button
        type="button"
        onClick={() => setShown((v) => !v)}
        aria-expanded={shown}
        style={{
          background: 'none',
          border: 'none',
          padding: 0,
          cursor: 'pointer',
          fontSize: '0.75rem',
          color: 'var(--g-ink-light, #71767a)',
          textDecoration: 'underline dotted',
        }}
      >
        {shown ? 'Hide technical ID' : 'Show technical ID'}
      </button>
      {shown && (
        <div
          style={{
            fontSize: '0.75rem',
            color: 'var(--g-ink-light, #71767a)',
            marginTop: '2px',
            fontFamily: 'monospace',
          }}
        >
          {id}
        </div>
      )}
    </div>
  );
}
