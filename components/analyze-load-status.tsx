'use client';

// Fixed-height status strip shown above the analyze tools while their data loads or after a load fails.
// The strip always occupies the same height, so swapping loading -> ready (or -> error) never shifts the page.
const STRIP_HEIGHT = '3rem';

export default function AnalyzeLoadStatus({ state, onRetry, loadingLabel, errorLabel }: {
  state: 'loading' | 'ready' | 'error';
  onRetry: () => void;
  loadingLabel: string;
  errorLabel: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy={state === 'loading'}
      style={{ minHeight: STRIP_HEIGHT, display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0 1.25rem', boxSizing: 'border-box' }}
    >
      {state === 'loading' && (
        <>
          <style>{`
            @keyframes az-skel-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
            .az-skel-bar { height: 0.75rem; width: min(22rem, 60%); border-radius: 4px; background: linear-gradient(90deg, #e5e7eb 25%, #f3f4f6 50%, #e5e7eb 75%); background-size: 200% 100%; animation: az-skel-shimmer 1.4s linear infinite; }
            @media (prefers-reduced-motion: reduce) { .az-skel-bar { animation: none; } }
          `}</style>
          <span className="az-skel-bar" aria-hidden="true" />
          <span style={{ fontSize: '0.85rem', color: '#565c65' }}>{loadingLabel}</span>
        </>
      )}
      {state === 'error' && (
        <>
          <span style={{ fontSize: '0.9rem', color: '#b50909' }}>{errorLabel}</span>
          <button type="button" onClick={onRetry} style={{ fontSize: '0.85rem', padding: '0.25rem 0.75rem', cursor: 'pointer' }}>
            Try again
          </button>
        </>
      )}
    </div>
  );
}
