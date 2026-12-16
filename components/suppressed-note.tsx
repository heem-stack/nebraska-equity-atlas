'use client';

import type { CSSProperties } from 'react';
import { GlossaryTerm } from '@/components/glossary-term';

export type DataStatus = 'ok' | 'suppressed' | 'no_data';

const STATUS_TEXT: Record<Exclude<DataStatus, 'ok'>, string> = {
  suppressed: 'Suppressed (small sample or unreliable estimate)',
  no_data: 'No data available for this geography/group',
};

/** Standardizes the suppressed-vs-missing footnote so it reads the same everywhere
 *  instead of "—†" in one table and a bare "—" or "N/A" in another. Accepts a `status`
 *  so callers with a real tri-state (once the data layer provides one) can distinguish
 *  "suppressed" from "no data"; defaults to "suppressed" for call sites that only know
 *  today's single suppressed signal. */
export default function SuppressedNote({
  status = 'suppressed',
  style,
}: {
  status?: Exclude<DataStatus, 'ok'>;
  style?: CSSProperties;
}) {
  return (
    <div style={{ fontSize: '0.75rem', color: '#71767a', ...style }}>
      {status === 'suppressed' ? (
        <>
          <GlossaryTerm glossaryKey="suppressed">†</GlossaryTerm> {STATUS_TEXT.suppressed}
        </>
      ) : (
        <>‡ {STATUS_TEXT.no_data}</>
      )}
    </div>
  );
}

/** Inline marker for a table cell — the dagger/double-dagger alone, for use next to a
 *  value, paired with one <SuppressedNote /> footnote per table. */
export function SuppressedMark({ status = 'suppressed' }: { status?: Exclude<DataStatus, 'ok'> }) {
  return status === 'suppressed' ? (
    <GlossaryTerm glossaryKey="suppressed">—†</GlossaryTerm>
  ) : (
    <span>—‡</span>
  );
}
