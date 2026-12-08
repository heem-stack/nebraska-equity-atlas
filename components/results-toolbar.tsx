'use client';

import Link from 'next/link';

export default function ResultsToolbar({ geo }: { geo: string }) {
  function handleShare() {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(window.location.href).catch(() => {});
    }
  }

  return (
    <div className="results-toolbar">
      <span className="results-toolbar__geo">
        {geo ? `Results for: ${geo}` : 'Nebraska — Statewide'}
      </span>
      <div className="results-toolbar__actions">
        <Link href={`/downloads`} className="btn btn--outline">
          Download CSV
        </Link>
        <button className="btn btn--primary" onClick={handleShare} aria-label="Copy link to clipboard">
          Share
        </button>
      </div>
    </div>
  );
}
