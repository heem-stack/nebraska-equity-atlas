'use client';

import { useId, useMemo } from 'react';
import { findGroup, groupIndicatorVariants } from '@/lib/indicator-display';

interface PickerItem {
  id: string;
  label: string;
}

interface Props {
  /** visible field label, e.g. "Indicator" */
  label: string;
  /** every selectable indicator vintage / source; repeated indicators are grouped into one option */
  items: PickerItem[];
  /** selected indicator id (one variant) */
  value: string;
  onChange: (id: string) => void;
  /** optional search box shown above the select */
  search?: { value: string; onChange: (v: string) => void; ariaLabel: string; placeholder: string };
}

/**
 * One option per indicator (R2). When an indicator exists for several years or sources the years are
 * chips below the select, latest year selected by default. The full label of the selection is printed
 * in a wrapping line, because a closed native select clips long text (R1).
 */
export default function IndicatorVariantPicker({ label, items, value, onChange, search }: Props) {
  const baseId = useId();
  const groups = useMemo(() => groupIndicatorVariants(items), [items]);
  const group = findGroup(groups, value) ?? groups[0];
  const variant = group?.variants.find((v) => v.id === value) ?? group?.variants[0];

  return (
    <div className="az-field ivp">
      <label htmlFor={baseId}>{label}</label>
      {search && (
        <input
          type="text"
          aria-label={search.ariaLabel}
          placeholder={search.placeholder}
          value={search.value}
          onChange={(e) => search.onChange(e.target.value)}
          className="ivp-search"
        />
      )}
      <select
        id={baseId}
        className="ivp-select"
        value={group?.key ?? ''}
        onChange={(e) => {
          const g = groups.find((x) => x.key === e.target.value);
          if (g) onChange(g.defaultId);
        }}
      >
        {groups.map((g) => (
          <option key={g.key} value={g.key}>{g.label}</option>
        ))}
      </select>
      {variant && (
        <div className="ivp-selected label-wrap" data-testid="ivp-selected">
          {variant.label}
        </div>
      )}
      {group && group.variants.length > 1 && (
        <div role="radiogroup" aria-label="Year or source" className="ivp-chips">
          {group.variants.map((v) => (
            <button
              key={v.id}
              type="button"
              role="radio"
              aria-checked={v.id === variant?.id}
              className={`ivp-chip${v.id === variant?.id ? ' is-active' : ''}`}
              onClick={() => onChange(v.id)}
            >
              {v.qualifier}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
