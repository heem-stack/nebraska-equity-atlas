'use client';
/**
 * <CoverageNotes ids domains level registry /> -- the honest on-site flags of lib/coverage-notes.json that apply to what a page shows
 * (a source that serves only its latest year, a series not published via an API, a level this site does not serve, ...). Sits beside <PrecisionNote />.
 * Renders nothing when no note applies, or until the registry is available (source rules need it).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { loadIndicatorRegistry, type Registry } from '@/lib/indicator-registry';
import { coverageNotesFor } from '@/lib/coverage-notes';

export default function CoverageNotes({ ids = [], sources = [], domains = [], level, registry: given }: { ids?: string[]; sources?: string[]; domains?: string[]; level?: string | null; registry?: Registry | null }) {
  const [loaded, setLoaded] = useState<Registry | null>(null);
  const needsRegistry = ids.length > 0;
  useEffect(() => {
    if (given || !needsRegistry) return; // source, topic and level rules need no registry
    let live = true;
    loadIndicatorRegistry().then((r) => { if (live) setLoaded(r); }).catch(() => undefined);
    return () => { live = false; };
  }, [given, needsRegistry]);
  const registry = given ?? loaded;
  const idKey = ids.join('\u0000');
  const domKey = domains.join('\u0000');
  const srcKey = sources.join('\u0000');
  const notes = useMemo(
    () => coverageNotesFor({ ids: idKey ? idKey.split('\u0000') : [], sources: srcKey ? srcKey.split('\u0000') : [], domains: domKey ? domKey.split('\u0000') : [], level, registry }),
    [registry, idKey, srcKey, domKey, level],
  );
  if (notes.length === 0) return null;
  return (
    <div data-testid="coverage-notes" style={{ margin: '0.5rem 0', padding: '0.5rem 1rem', fontSize: '0.75rem', color: '#565C65', backgroundColor: '#F9F9F9', border: '1px solid #DFE1E2', lineHeight: 1.5 }}>
      {notes.map((n, i) => (
        <p key={n.id} data-coverage-note={n.id} data-kind={n.kind} style={{ margin: i === 0 ? 0 : '0.25rem 0 0' }}>
          <strong>{n.title}:</strong> {n.text}
        </p>
      ))}
    </div>
  );
}
