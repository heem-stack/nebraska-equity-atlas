'use client'

import { useState, useEffect } from 'react';
import Link from 'next/link';

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [locked, setLocked] = useState<boolean>(false);

  useEffect(() => {
    setLocked(false);
  }, [error]);

  function handleReset() {
    setLocked(true);
    reset();
    setTimeout(() => setLocked(false), 3000);
  }

  return (
    <main id="main-content" tabIndex={-1}>
      <div className="page-header">
        <div className="page-header__inner">
          <h1>Something went wrong</h1>
          <p className="page-header__lead">{error.message.slice(0, 200)}</p>
        </div>
      </div>
      <div className="container">
        <button
          className="btn btn--primary"
          onClick={handleReset}
          disabled={locked}
        >
          Reset
        </button>
        <Link href="/" className="btn btn--outline">
          Return home
        </Link>
      </div>
    </main>
  );
}
