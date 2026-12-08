'use client';

import { useState, useEffect } from 'react';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [locked, setLocked] = useState(false);

  useEffect(() => {
    setLocked(false);
  }, [error]);

  function handleReset() {
    setLocked(true);
    reset();
    setTimeout(() => setLocked(false), 3000);
  }

  return (
    <html lang="en">
      <body>
        <main style={{ padding: '3rem 1rem', textAlign: 'center', fontFamily: 'sans-serif' }}>
          <h1 style={{ fontSize: '1.5rem', marginBottom: '1rem' }}>Something went wrong</h1>
          <p style={{ color: '#3d4551', marginBottom: '2rem' }}>
            {error.message.slice(0, 200)}
          </p>
          <button
            onClick={handleReset}
            disabled={locked}
            style={{
              padding: '0.75rem 1.5rem',
              background: '#005EA2',
              color: '#fff',
              border: 'none',
              borderRadius: '4px',
              cursor: locked ? 'not-allowed' : 'pointer',
              marginRight: '1rem',
            }}
          >
            Try again
          </button>
          <a href="/" style={{ padding: '0.75rem 1.5rem', border: '1px solid #005EA2', color: '#005EA2', borderRadius: '4px', textDecoration: 'none' }}>
            Go to Home
          </a>
        </main>
      </body>
    </html>
  );
}
