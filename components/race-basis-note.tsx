'use client';
/**
 * <RaceBasisNote ids={[...]} /> -- the "race and ethnicity basis" caption for the indicators a page shows.
 * Presentational: pass the indicator ids on screen; it reads the indicator registry (or the `registry` you
 * already loaded) and prints one short paragraph per distinct basis. Renders nothing when no id has a race
 * breakdown. Rules: docs/data-standard.md section 3 (lib/data-guards.ts raceBasisCaption).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { loadIndicatorRegistry, type Registry } from '@/lib/indicator-registry';
import { raceBasisCaption } from '@/lib/data-guards';

export default function RaceBasisNote({ ids, registry: given }: { ids: string[]; registry?: Registry | null }) {
  const [loaded, setLoaded] = useState<Registry | null>(null);
  useEffect(() => {
    if (given) return;
    let live = true;
    loadIndicatorRegistry().then(r => { if (live) setLoaded(r); }).catch(() => undefined);
    return () => { live = false; };
  }, [given]);
  const registry = given ?? loaded;
  const idKey = ids.join('\u0000');
  const captions = useMemo(
    () => (registry ? raceBasisCaption(idKey ? idKey.split('\u0000') : [], registry) : []),
    [registry, idKey],
  );
  if (captions.length === 0) return null;
  return (
    <div
      data-testid="race-basis-note"
      style={{ padding: '0.5rem 1rem', fontSize: '0.75rem', color: '#565C65', backgroundColor: '#F9F9F9', border: '1px solid #DFE1E2', lineHeight: 1.5 }}
    >
      {captions.map(c => (
        <p key={c.code} style={{ margin: '0 0 0.25rem' }}>
          <strong>Race and ethnicity basis{captions.length > 1 ? ` (${c.count} indicator${c.count === 1 ? '' : 's'} here)` : ''}:</strong> {c.caption}
        </p>
      ))}
    </div>
  );
}
