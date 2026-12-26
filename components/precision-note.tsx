'use client';
/**
 * <PrecisionNote ids={[...]} /> -- "Source publishes no precision" for the indicators a page shows whose registry entry says so
 * (`precision_basis: source_publishes_none`). Sits beside <RaceBasisNote /> on Analyze, Compare and trends. Renders nothing when none of the ids is such a
 * series, or until the registry is available. The wording is shared with Results and Downloads (lib/cell-precision.ts).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { loadIndicatorRegistry, type Registry } from '@/lib/indicator-registry';
import { noPrecisionIndicators, modeledIndicators, SOURCE_NO_PRECISION_BADGE, SOURCE_NO_PRECISION_NOTE, MODELED_BADGE, MODELED_NOTE } from '@/lib/cell-precision';

export default function PrecisionNote({ ids, registry: given }: { ids: string[]; registry?: Registry | null }) {
  const [loaded, setLoaded] = useState<Registry | null>(null);
  useEffect(() => {
    if (given) return;
    let live = true;
    loadIndicatorRegistry().then((r) => { if (live) setLoaded(r); }).catch(() => undefined);
    return () => { live = false; };
  }, [given]);
  const registry = given ?? loaded;
  const idKey = ids.join('\u0000');
  const found = useMemo(() => (registry ? noPrecisionIndicators(idKey ? idKey.split('\u0000') : [], registry) : []), [registry, idKey]);
  const modeled = useMemo(() => (registry ? modeledIndicators(idKey ? idKey.split('\u0000') : [], registry) : []), [registry, idKey]);
  if (found.length === 0 && modeled.length === 0) return null;
  const names = (list: Array<{ label: string }>) => {
    const shown = list.slice(0, 3).map((f) => f.label);
    const more = list.length - shown.length;
    return `${shown.join('; ')}${more > 0 ? `; and ${more} more` : ''}`;
  };
  return (
    <div
      data-testid="precision-note"
      style={{ margin: '0.5rem 0', padding: '0.5rem 1rem', fontSize: '0.75rem', color: '#565C65', backgroundColor: '#F9F9F9', border: '1px solid #DFE1E2', lineHeight: 1.5 }}
    >
      {found.length > 0 && (
        <p style={{ margin: 0 }}>
          <strong>{SOURCE_NO_PRECISION_BADGE}{found.length > 1 ? ` (${found.length} indicators here)` : ''}:</strong> {names(found)}. {SOURCE_NO_PRECISION_NOTE}
        </p>
      )}
      {modeled.length > 0 && (
        <p style={{ margin: found.length > 0 ? '0.25rem 0 0' : 0 }} data-testid="modeled-note">
          <strong>{MODELED_BADGE}{modeled.length > 1 ? ` (${modeled.length} indicators here)` : ''}:</strong> {names(modeled)}. {MODELED_NOTE}
        </p>
      )}
    </div>
  );
}
