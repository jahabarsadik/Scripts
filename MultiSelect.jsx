import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

/**
 * Bootstrap-styled multi-select dropdown with checkboxes and removable chips.
 * options: array of strings or { value, label }. value: array of selected values.
 * The list floats above the page (also inside popups, no scrolling to reach it): below the box, or above it when
 * there is not enough room below. Filter: matches the start of any word, e.g. "jah" -> "Jahabar Sadik (jahabarsadik)",
 * "sad" -> "... Sadik ...", "tan_k" -> "... (tan_kl01)", but "ad" does not match "Sadik".
 * noMatchText: shown when the filter matches nothing (default "No matches").
 */
const MENU_MAX = 320; // px: filter + list + Select all / Clear

// Words: letters/digits ("Sadik", "tan", "kl01"); tokens: whole space/bracket-separated pieces, so a 1bank ID with
// "_", "." or "-" (e.g. "tan_kl01", "john.tan") still matches when it is typed in full or in part from its start
const words = (label) => String(label).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const tokens = (label) => String(label).toLowerCase().split(/[\s()[\],;]+/).filter(Boolean);
const matches = (label, filter) => {
  const f = filter.replace(/[()[\],;]+/g, ' ').trim().toLowerCase(); // brackets are separators, as in the label
  if (!f) return true;
  const text = String(label).toLowerCase();
  const all = [...words(label), ...tokens(label)];
  return text.startsWith(f) || all.some((w) => w.startsWith(f)) || f.split(/\s+/).every((part) => all.some((w) => w.startsWith(part)));
};

export default function MultiSelect({ id, options, value, onChange, placeholder = 'Select...', invalid, noMatchText = 'No matches' }) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const [pos, setPos] = useState(null); // { top | bottom, left, width } of the floating list
  const ref = useRef(null);
  const boxRef = useRef(null);

  useEffect(() => {
    const close = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    const onKey = (e) => {
      if (e.key !== 'Escape' || !open) return;
      e.stopPropagation(); // close the list only, not the popup around it
      setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  // Place the floating list next to the box; follow it when the page / popup scrolls or the window resizes
  useLayoutEffect(() => {
    if (!open) return undefined;
    const place = () => {
      const r = boxRef.current.getBoundingClientRect();
      const below = window.innerHeight - r.bottom;
      setPos(below >= Math.min(MENU_MAX, 200) || below >= r.top
        ? { top: r.bottom + 2, left: r.left, width: r.width }
        : { bottom: window.innerHeight - r.top + 2, left: r.left, width: r.width });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, value.length]);

  const toggleOpen = () => setOpen((o) => {
    if (!o) setFilter(''); // a fresh filter each time the list opens
    return !o;
  });

  const opts = useMemo(() => options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o)), [options]);
  const labelOf = (v) => (opts.find((o) => o.value === v) || { label: v }).label;
  const toggle = (v) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  const visible = opts.filter((o) => matches(o.label, filter));

  return (
    <div className="multi-select position-relative" ref={ref}>
      <div
        id={id}
        ref={boxRef}
        role="combobox"
        aria-expanded={open}
        tabIndex={0}
        className={`form-select multi-select-control ${invalid ? 'is-invalid' : ''}`}
        onClick={toggleOpen}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), toggleOpen())}
      >
        {value.length === 0 ? (
          <span className="text-body-secondary">{placeholder}</span>
        ) : (
          value.map((v) => (
            <span key={v} className="badge chip me-1 mb-1">
              {labelOf(v)}
              <button
                type="button"
                className="btn-close btn-close-white ms-1"
                aria-label={`Remove ${labelOf(v)}`}
                onClick={(e) => {
                  e.stopPropagation();
                  toggle(v);
                }}
              />
            </span>
          ))
        )}
      </div>
      {open && pos && (
        <div className="dropdown-menu show p-2 shadow multi-select-menu" style={{ position: 'fixed', ...pos, maxHeight: MENU_MAX }}>
          <input className="form-control form-control-sm mb-2" placeholder="Type to filter..." value={filter} onChange={(e) => setFilter(e.target.value)} autoFocus />
          <div className="multi-select-options">
            {visible.map((opt) => (
              <label key={opt.value} className="dropdown-item d-flex align-items-center gap-2 rounded">
                <input type="checkbox" className="form-check-input m-0" checked={value.includes(opt.value)} onChange={() => toggle(opt.value)} />
                {opt.label}
              </label>
            ))}
            {visible.length === 0 && <div className="small text-body-secondary px-2">{noMatchText}</div>}
          </div>
          <div className="d-flex justify-content-between border-top pt-2 mt-1">
            <button type="button" className="btn btn-link btn-sm p-0" onClick={() => onChange(opts.map((o) => o.value))}>Select all</button>
            <button type="button" className="btn btn-link btn-sm p-0" onClick={() => onChange([])}>Clear</button>
          </div>
        </div>
      )}
    </div>
  );
}
