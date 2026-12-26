'use client';

/**
 * IndicatorPicker -- a searchable listbox (ARIA 1.2 combobox, list autocomplete) for the compare page's Indicator control.
 *
 * Why not a native <select>: with ~470 indicators whose titles run to 150 characters, a native <select> clips an option to
 * the width of the control (on a phone, to ~40 characters) and cannot be searched. Here every option WRAPS onto as many
 * lines as it needs, so a title is always read in full, and typing narrows the list (every word must match, any order).
 *
 * Contract: the <input> is the combobox and is named by the page's <label htmlFor={id}>; options are one per indicator, grouped
 * by domain when `grouped`; ArrowUp/Down/Home/End move, Enter chooses, Escape closes, Tab leaves. The chosen indicator is
 * written out in full under the box (an input would clip it) with a Clear button.
 */
import { useId, useMemo, useRef, useState, useEffect } from 'react';
import { WRAP_LABEL_STYLE } from '@/lib/indicator-display'; // shared: a box that holds an indicator label wraps, never clips

export interface PickerItem { value: string; label: string; domain: string }

interface Props {
  id: string;
  items: PickerItem[];
  /** group the options under their domain heading (false when the page's Domain control already narrows the list) */
  grouped: boolean;
  groupLabel: (domain: string) => string;
  selected: string;
  /** shown for the selection when it is not among `items` */
  selectedLabel?: string;
  onSelect: (value: string) => void;
  placeholder?: string;
}

const hidden = { position: 'absolute', width: 1, height: 1, margin: -1, padding: 0, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap', border: 0 } as const;

export default function IndicatorPicker({ id, items, grouped, groupLabel, selected, selectedLabel, onSelect, placeholder = 'Search indicators…' }: Props) {
  const listId = useId();
  const selId = `${id}-selected`;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // every word of the query must appear in the title or the domain heading
  const filtered = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    const list = terms.length
      ? items.filter((i) => { const hay = `${i.label} ${groupLabel(i.domain)}`.toLowerCase(); return terms.every((t) => hay.includes(t)); })
      : items;
    if (!grouped) return { flat: list, groups: null as null | Array<[string, PickerItem[]]> };
    const g = new Map<string, PickerItem[]>();
    for (const i of list) { const l = g.get(i.domain); if (l) l.push(i); else g.set(i.domain, [i]); }
    const groups = Array.from(g.entries()).sort((a, b) => groupLabel(a[0]).localeCompare(groupLabel(b[0])));
    return { flat: groups.flatMap(([, l]) => l), groups };
  }, [items, query, grouped, groupLabel]);
  const flat = filtered.flat;
  const optId = (i: number) => `${listId}-o${i}`;

  useEffect(() => {
    if (!open || active < 0) return;
    document.getElementById(optId(active))?.scrollIntoView?.({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, open]);

  const close = () => { setOpen(false); setQuery(''); setActive(-1); };
  const choose = (value: string) => { onSelect(value); close(); };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    switch (e.key) {
      case 'ArrowDown': e.preventDefault(); if (!open) setOpen(true); setActive((a) => Math.min(flat.length - 1, a + 1)); break;
      case 'ArrowUp': e.preventDefault(); if (!open) setOpen(true); setActive((a) => Math.max(0, a - 1)); break;
      // Home and End stay with the text box (caret movement), as the ARIA authoring guide asks of an editable combobox
      case 'Enter': if (open && active >= 0 && flat[active]) { e.preventDefault(); choose(flat[active].value); } break;
      case 'Escape': if (open) { e.preventDefault(); close(); } break;
      case 'Tab': close(); break;
      default: break;
    }
  };

  const selectedItemLabel = selected ? (items.find((i) => i.value === selected)?.label ?? selectedLabel ?? selected) : '';
  const count = flat.length;
  let n = 0;
  const renderOption = (i: PickerItem) => {
    const idx = n++;
    const isActive = idx === active; const isSel = i.value === selected;
    return (
      <div
        key={i.value}
        id={optId(idx)}
        role="option"
        aria-selected={isSel}
        data-value={i.value}
        onMouseMove={() => { if (active !== idx) setActive(idx); }}
        onClick={() => choose(i.value)}
        style={{
          padding: '10px 12px', minHeight: 44, boxSizing: 'border-box', cursor: 'pointer', fontSize: 14, lineHeight: 1.4,
          ...WRAP_LABEL_STYLE, color: '#1b1b1b',
          background: isActive ? '#d9e8f6' : isSel ? '#f0f6fb' : '#fff', fontWeight: isSel ? 600 : 400, borderBottom: '1px solid #f0f0f0',
        }}
      >
        {i.label}
      </div>
    );
  };

  return (
    <div style={{ position: 'relative', minWidth: 0 }}>
      <input
        ref={inputRef}
        id={id}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 && flat[active] ? optId(active) : undefined}
        aria-describedby={selected ? selId : undefined}
        autoComplete="off"
        spellCheck={false}
        value={query}
        placeholder={placeholder}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); setActive(0); }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={close}
        onKeyDown={onKeyDown}
        className="cmp-control"
        style={{ width: '100%', boxSizing: 'border-box', fontSize: 16, padding: '8px 10px', minHeight: 40, border: '1px solid #c9d2dc', borderRadius: 4 }}
      />
      <div role="status" aria-live="polite" style={hidden}>{open ? (count === 0 ? 'No indicators match' : `${count} indicator${count === 1 ? '' : 's'}`) : ''}</div>
      {open && (
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label="Indicators"
          onMouseDown={(e) => e.preventDefault() /* keep focus in the input while scrolling or clicking */}
          style={{
            position: 'absolute', zIndex: 30, left: 0, right: 0, top: '100%', marginTop: 2, maxHeight: 'min(60vh, 26rem)', overflowY: 'auto',
            background: '#fff', border: '1px solid #c9d2dc', borderRadius: 4, boxShadow: '0 8px 24px rgba(0,0,0,0.14)',
          }}
        >
          {count === 0 && <div style={{ padding: '12px', fontSize: 14, color: '#565c65' }}>No indicators match “{query}”. Try fewer or different words.</div>}
          {filtered.groups
            ? filtered.groups.map(([domain, list]) => (
                <div key={domain} role="group" aria-label={groupLabel(domain)}>
                  <div aria-hidden="true" style={{ position: 'sticky', top: 0, zIndex: 1, background: '#eef1f4', color: '#1b1b1b', fontSize: 12, fontWeight: 700, letterSpacing: '0.02em', padding: '6px 12px', borderBottom: '1px solid #dfe1e2' }}>
                    {groupLabel(domain)}
                  </div>
                  {list.map(renderOption)}
                </div>
              ))
            : flat.map(renderOption)}
        </div>
      )}
      {selected && (
        <div id={selId} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginTop: 6, fontSize: 14, lineHeight: 1.4, color: '#1b1b1b' }}>
          <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}><span style={{ color: '#565c65' }}>Selected: </span><strong>{selectedItemLabel}</strong></span>
          <button type="button" className="cmp-clear" aria-label="Clear selected indicator" onClick={() => { onSelect(''); inputRef.current?.focus(); /* the button is about to unmount: keep the keyboard user in the box */ }} style={{ flexShrink: 0, fontSize: 12, padding: '4px 8px', minHeight: 28, border: '1px solid #c9d2dc', borderRadius: 4, background: '#fff', cursor: 'pointer' }}>Clear</button>
        </div>
      )}
    </div>
  );
}
