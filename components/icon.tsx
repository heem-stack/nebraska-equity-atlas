import type { CSSProperties } from 'react';
import type { LucideIcon } from 'lucide-react';

/**
 * Shared wrapper for official `lucide-react` icons (the site uses no emoji or pictographic
 * Unicode glyphs; see __tests__/no-emoji-guard.test.ts).
 *
 * - Decorative by default: `aria-hidden="true"`, `focusable="false"`, no title. Use this when the
 *   adjacent text already says what the icon means (button labels, section headings).
 * - Meaningful on its own: pass `label` and the icon becomes `role="img"` with an accessible name.
 * - Sized in `em` by default so it tracks the surrounding text and never changes line height;
 *   inline, vertically aligned to the text baseline, never shrinks inside flex rows.
 */
export interface IconProps {
  icon: LucideIcon;
  /** Accessible name. Omit for decorative icons (the default). */
  label?: string;
  /** CSS size (number = px). Default 1em (inherits font size). */
  size?: number | string;
  strokeWidth?: number;
  className?: string;
  style?: CSSProperties;
}

export function Icon({ icon: Glyph, label, size = '1em', strokeWidth = 2, className, style }: IconProps) {
  const base: CSSProperties = {
    display: 'inline-block',
    verticalAlign: '-0.125em',
    flexShrink: 0,
    ...style,
  };
  if (label) {
    return (
      <Glyph
        size={size}
        strokeWidth={strokeWidth}
        className={className}
        style={base}
        role="img"
        aria-label={label}
        focusable="false"
      />
    );
  }
  return (
    <Glyph
      size={size}
      strokeWidth={strokeWidth}
      className={className}
      style={base}
      aria-hidden="true"
      focusable="false"
    />
  );
}

export default Icon;
