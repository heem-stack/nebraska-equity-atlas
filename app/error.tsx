'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';

export default function ErrorPage({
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
    <main>
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Something went wrong</h1>
          <p className="page-header__lead">{error.message.slice(0, 200)}</p>
        </div>
      </header>
      <div className="container" style={{ padding: '3rem 1rem', textAlign: 'center' }}>
        <button
          className="btn btn--primary"
          onClick={handleReset}
          disabled={locked}
          style={{ marginRight: '1rem' }}
        >
          Try again
        </button>
        <Link href="/" className="btn btn--outline">
          Go to Home
        </Link>
      </div>
    </main>
  );
}
