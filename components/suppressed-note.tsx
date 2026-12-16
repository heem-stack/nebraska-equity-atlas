import { GlossaryTerm } from '@/components/glossary-term';

/**
 * Standard inline footnote marking that one or more values in the surrounding table/chart were
 * withheld for small-sample suppression — distinct from a true missing/null value. Centralizes
 * the "† Suppressed (small sample...)" text that previously existed only in the main results
 * table, so every other display surface (bar chart, disparity table) that drops suppressed
 * values can show the same note instead of silently omitting them.
 */
export default function SuppressedNote({ style }: { style?: React.CSSProperties }) {
  return (
    <span style={{ fontSize: '0.7rem', color: '#71767a', ...style }}>
      <GlossaryTerm glossaryKey="suppressed">†</GlossaryTerm> Suppressed (small sample or unreliable estimate)
    </span>
  );
}
