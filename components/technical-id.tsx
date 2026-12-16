'use client';

import { useState } from 'react';

/** Hides a raw internal indicator/object id behind a click, instead of showing it
 *  permanently in monospace with no explanation of what it is for. */
export default function TechnicalId({ id }: { id: string }) {
  const [shown, setShown] = useState(false);
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        setShown((s) => !s);
      }}
      style={{
        font: 'inherit',
        fontSize: '0.7rem',
        color: '#71767a',
        background: 'none',
        border: 'none',
        padding: 0,
        cursor: 'pointer',
        textDecoration: 'underline',
        textDecorationStyle: 'dotted',
      }}
      aria-expanded={shown}
    >
      {shown ? <span style={{ fontFamily: 'monospace' }}>{id}</span> : 'Show technical ID'}
    </button>
  );
}
