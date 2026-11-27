import { useId, useSyncExternalStore, type ReactNode } from 'react';
import { alphaOf, hexOf, withAlpha } from '../model';

/** Small form controls shared by the panels. */

export function Row({ label, children, htmlFor }: { label: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="row">
      <label htmlFor={htmlFor}>{label}</label>
      <div className="row-ctl">{children}</div>
    </div>
  );
}

export function NumberField(props: {
  label: string; value: number; min: number; max: number; step?: number; unit?: string;
  onChange: (v: number) => void; slider?: boolean;
}) {
  const id = useId();
  const { value, min, max, step = 1, onChange } = props;
  const set = (raw: string) => {
    const v = parseFloat(raw);
    if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v)));
  };
  const shown = Math.round(value * 1000) / 1000;
  return (
    <Row label={props.label} htmlFor={id}>
      {props.slider !== false && (
        <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => set(e.target.value)} aria-label={props.label} tabIndex={-1} />
      )}
      <span className="num">
        <input id={id} type="number" min={min} max={max} step={step} value={shown} onChange={(e) => set(e.target.value)} />
        {props.unit && <i>{props.unit}</i>}
      </span>
    </Row>
  );
}

export function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <Row label={label} htmlFor={id}>
      <input id={id} type="color" value={hexOf(value)} onChange={(e) => onChange(withAlpha(e.target.value, alphaOf(value)))} />
      <input type="range" min={0} max={1} step={0.01} value={alphaOf(value)} aria-label={`${label} opacity`}
        onChange={(e) => onChange(withAlpha(value, parseFloat(e.target.value)))} />
      <span className="num"><input type="number" min={0} max={100} value={Math.round(alphaOf(value) * 100)} aria-label={`${label} opacity percent`}
        onChange={(e) => onChange(withAlpha(value, parseFloat(e.target.value) / 100 || 0))} /><i>%</i></span>
    </Row>
  );
}

export function Select<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: readonly (T | { value: T; label: string })[]; onChange: (v: T) => void;
}) {
  const id = useId();
  return (
    <Row label={label} htmlFor={id}>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => typeof o === 'string'
          ? <option key={o} value={o}>{o}</option>
          : <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </Row>
  );
}

export function Icon({ name }: { name: keyof typeof ICONS }) {
  return <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[name]} /></svg>;
}

// Simple stroked glyphs (24×24) drawn for Arctix.
const ICONS = {
  move: 'M5 3l13 7-6 1.5L9.5 18z',
  text: 'M5 5h14M12 5v14M9 19h6',
  rect: 'M4 6h16v12H4z',
  ellipse: 'M12 6c4.4 0 8 2.7 8 6s-3.6 6-8 6-8-2.7-8-6 3.6-6 8-6z',
  brush: 'M20 4l-8.5 8.5M10.5 11.5c-2.5-.8-5 .8-5 3.6 0 1.6-.9 2.9-2.5 3.4 4.4 1.3 9-.6 9-4.6zM14 9l1 1',
  hand: 'M8 12V6a1.5 1.5 0 013 0v5M11 11V4.5a1.5 1.5 0 013 0V11M14 11V6a1.5 1.5 0 013 0v7c0 4-2.5 7-6 7-2.5 0-4-1.2-5.5-3.5L4 13.5a1.4 1.4 0 012.2-1.7L8 14',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9.5a1 1 0 100-.1',
  eye: 'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12zM12 9.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5z',
  eyeOff: 'M3 3l18 18M10.6 6.1A10 10 0 0112 6c6.5 0 10 6 10 6a17 17 0 01-3 3.6M6.6 6.6C3.7 8.4 2 12 2 12s3.5 6 10 6c1.6 0 3-.4 4.3-1',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 017 0v3',
  unlock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 016.8-1.2',
  up: 'M12 19V5M6 11l6-6 6 6',
  down: 'M12 5v14M6 13l6 6 6-6',
  copy: 'M8 8h11v11H8zM5 16V5h11',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  plus: 'M12 5v14M5 12h14',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3',
  redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 000 12h3',
  sun: 'M12 8a4 4 0 100 8 4 4 0 000-8zM12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  moon: 'M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z',
  star: 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z',
  drag: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
  x: 'M6 6l12 12M18 6L6 18',
};

// ---------- Toasts ----------

let toasts: { id: number; text: string; kind: 'info' | 'error' }[] = [];
const toastListeners = new Set<() => void>();
let toastSeq = 0;
export function toast(text: string, kind: 'info' | 'error' = 'info') {
  const id = ++toastSeq;
  toasts = [...toasts, { id, text, kind }];
  toastListeners.forEach((f) => f());
  setTimeout(() => { toasts = toasts.filter((t) => t.id !== id); toastListeners.forEach((f) => f()); }, kind === 'error' ? 7000 : 3500);
}
export function Toasts() {
  const list = useSyncExternalStore((f) => { toastListeners.add(f); return () => { toastListeners.delete(f); }; }, () => toasts);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {list.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>)}
    </div>
  );
}
