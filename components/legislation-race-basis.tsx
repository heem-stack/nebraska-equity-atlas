'use client';
/**
 * <LegislationRaceBasis domains={[...]} /> -- the shared "race and ethnicity basis" caption for the equity-gap
 * scores and rate ratios on /legislation. Those scores compare race groups across the indicators of each
 * domain, so the page says which race/ethnicity basis those indicators use (components/race-basis-note.tsx).
 * Loads the indicator registry once, picks the race-comparable indicator ids of the given domains, and hands
 * them to <RaceBasisNote>. Renders nothing until the registry is available (or when it cannot be loaded).
 */
import React, { useEffect, useMemo, useState } from 'react';
import RaceBasisNote from '@/components/race-basis-note';
import { loadIndicatorRegistry, type Registry } from '@/lib/indicator-registry';
import { raceIndicatorIdsForDomains } from '@/lib/legislation-domains';

export default function LegislationRaceBasis({ domains }: { domains: string[] }) {
  const [registry, setRegistry] = useState<Registry | null>(null);
  useEffect(() => {
    let live = true;
    loadIndicatorRegistry().then(r => { if (live) setRegistry(r); }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  const key = domains.join('\u0000');
  const ids = useMemo(
    () => raceIndicatorIdsForDomains(registry, key ? key.split('\u0000') : []),
    [registry, key],
  );
  if (!registry || ids.length === 0) return null;
  return <RaceBasisNote ids={ids} registry={registry} />;
}
