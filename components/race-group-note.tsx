'use client';
/**
 * <RaceGroupNote ids={[...]} /> -- names the combined group a series serves under a single-group race key
 * (for example Asian and Pacific Islander combined, served as 'asian'). Presentational: pass the indicator ids on
 * screen; it reads the indicator registry (or the `registry` you already loaded) and lib/race-group-labels.json.
 * Renders nothing when no indicator on screen is such a series.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { loadIndicatorRegistry, type Registry } from '@/lib/indicator-registry';
import { raceGroupNotesFor } from '@/lib/race-labels';

export default function RaceGroupNote({ ids, registry: given, races }: { ids: string[]; registry?: Registry | null; races?: readonly string[] }) {
  const [loaded, setLoaded] = useState<Registry | null>(null);
  useEffect(() => {
    if (given) return;
    let live = true;
    loadIndicatorRegistry().then(r => { if (live) setLoaded(r); }).catch(() => undefined);
    return () => { live = false; };
  }, [given]);
  const registry = given ?? loaded;
  const idKey = ids.join('\u0000');
  const raceKey = (races ?? []).join(',');
  const notes = useMemo(
    () => raceGroupNotesFor(idKey ? idKey.split('\u0000') : [], registry, raceKey ? { races: raceKey.split(',') } : {}),
    [registry, idKey, raceKey],
  );
  if (notes.length === 0) return null;
  return (
    <div
      data-testid="race-group-note"
      style={{ padding: '0.5rem 1rem', fontSize: '0.75rem', color: '#565C65', backgroundColor: '#F9F9F9', border: '1px solid #DFE1E2', lineHeight: 1.5 }}
    >
      {notes.map(n => (
        <p key={n.id} data-race-group-note={n.id} style={{ margin: '0 0 0.25rem' }}>
          <strong>{n.label}.</strong> {n.text}
        </p>
      ))}
    </div>
  );
}
