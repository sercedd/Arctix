import { useMemo, useState, useSyncExternalStore } from 'react';
import { EFFECT_LIST, blank, ctx2d, type EffectDef } from '../effects';
import { makeEffect, type Effect } from '../model';
import { BUILT_IN_STYLES, presetEffects, type StylePreset } from '../presets';
import { editor, useEditor } from '../store';
import { Icon, toast } from './controls';

/** Searchable effects and styles. Hovering previews on the selected layer; clicking applies. */

// Favourites and saved styles are per-browser conveniences kept in localStorage.
const read = <T,>(key: string, def: T): T => { try { return JSON.parse(localStorage.getItem(key) ?? '') as T; } catch { return def; } };
const write = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage unavailable */ } };

let favs: string[] = read('arctix:favorites', []);
let userStyles: StylePreset[] = read('arctix:styles', []);
let recent: string[] = read('arctix:recent', []);
const subs = new Set<() => void>();
let version = 0;
const notify = () => { version++; subs.forEach((f) => f()); };
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

export function saveUserStyle(name: string, effects: Effect[]) {
  userStyles = [...userStyles, { id: `u${Date.now()}`, name, effects: effects.map((e) => ({ type: e.type, params: { ...e.params } })) }];
  write('arctix:styles', userStyles);
  notify();
}
function deleteUserStyle(id: string) {
  userStyles = userStyles.filter((s) => s.id !== id);
  write('arctix:styles', userStyles);
  notify();
}
function toggleFav(type: string) {
  favs = favs.includes(type) ? favs.filter((f) => f !== type) : [...favs, type];
  write('arctix:favorites', favs);
  notify();
}
function used(type: string) {
  recent = [type, ...recent.filter((r) => r !== type)].slice(0, 6);
  write('arctix:recent', recent);
  notify();
}

const thumbs = new Map<string, string>();
/** A small sample render of each effect at default settings. */
function thumb(def: EffectDef): string {
  const hit = thumbs.get(def.type);
  if (hit) return hit;
  const s = 0.3, W = 240, H = 136;
  let c = blank(W, H);
  const g = ctx2d(c);
  g.font = `900 ${Math.round(H * 0.55)}px "Montserrat", Arial Black, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const grad = g.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, '#ffd400');
  grad.addColorStop(1, '#ff4d6d');
  g.fillStyle = grad;
  g.fillText('Aa', W / 2, H / 2 + 4);
  c = def.apply(c, makeEffect(def.type).params, s * 2);
  const out = blank(W, H), go = ctx2d(out);
  go.fillStyle = '#3a4150';
  go.fillRect(0, 0, W, H);
  go.drawImage(c, 0, 0);
  const url = out.toDataURL();
  thumbs.set(def.type, url);
  return url;
}

export function EffectsBrowser() {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<string>('All');
  const selection = useEditor((s) => s.ui.selection);
  useSyncExternalStore(subscribe, () => version);
  const cats = ['All', 'Favorites', ...new Set(EFFECT_LIST.map((e) => e.category))];

  const effects = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return EFFECT_LIST.filter((e) => (cat === 'All' || e.category === cat || (cat === 'Favorites' && favs.includes(e.type)))
      && words.every((w) => [e.name, e.category, e.description, ...e.tags].join(' ').toLowerCase().includes(w)));
  }, [q, cat, favs]);
  const styles = [...BUILT_IN_STYLES, ...userStyles].filter((s) => !q || s.name.toLowerCase().includes(q.toLowerCase()));

  const layer = editor.selected;
  const preview = (effects: Effect[] | null) => {
    const l = editor.selected;
    editor.setUI({ preview: l && effects ? { layerId: l.id, effects: [...l.effects, ...effects] } : null });
  };
  const applyEffects = (list: Effect[], label: string) => {
    const l = editor.selected;
    if (!l) { toast('Select a layer first'); return; }
    editor.setUI({ preview: null });
    editor.setEffects(l.id, (e) => [...e, ...list]);
    toast(`${label} applied to ${l.name}`);
  };

  return (
    <div className="browser">
      <input className="search" type="search" placeholder="Search effects and styles…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search effects" />
      <div className="chips" role="tablist" aria-label="Effect categories">
        {cats.map((c) => <button key={c} role="tab" aria-selected={cat === c} className={`chip ${cat === c ? 'on' : ''}`} onClick={() => setCat(c)}>{c}</button>)}
      </div>
      {!selection && <p className="hint">Select a layer, then hover an effect to preview it and click to apply.</p>}
      {recent.length > 0 && !q && cat === 'All' && (
        <div className="recent">
          <span className="muted">Recent:</span>
          {recent.map((t) => EFFECT_LIST.find((e) => e.type === t)).filter(Boolean).map((e) => (
            <button key={e!.type} className="chip" onClick={() => { used(e!.type); applyEffects([makeEffect(e!.type)], e!.name); }}>{e!.name}</button>
          ))}
        </div>
      )}

      {cat === 'All' && styles.length > 0 && (
        <>
          <h4>Styles</h4>
          <div className="styles">
            {styles.map((s) => (
              <div key={s.id} className="style-card"
                onMouseEnter={() => preview(presetEffects(s))} onMouseLeave={() => preview(null)}>
                <button className="style-apply" disabled={!layer} onClick={() => applyEffects(presetEffects(s), s.name)}>
                  {s.name}
                  <small>{s.effects.map((e) => EFFECT_LIST.find((d) => d.type === e.type)?.name).join(' + ')}</small>
                </button>
                {s.id.startsWith('u') && <button className="icon-btn" aria-label={`Delete style ${s.name}`} onClick={() => deleteUserStyle(s.id)}><Icon name="trash" /></button>}
              </div>
            ))}
          </div>
        </>
      )}

      <h4>Effects</h4>
      <div className="fx-grid">
        {effects.map((e) => (
          <div key={e.type} className="fx-card" onMouseEnter={() => preview([makeEffect(e.type)])} onMouseLeave={() => preview(null)}>
            <button className="fx-card-main" disabled={!layer} title={e.description} onClick={() => { used(e.type); applyEffects([makeEffect(e.type)], e.name); }}>
              <img src={thumb(e)} alt="" width={120} height={68} />
              <span>{e.name}</span>
            </button>
            <button className={`fav ${favs.includes(e.type) ? 'on' : ''}`} aria-label={`${favs.includes(e.type) ? 'Unfavorite' : 'Favorite'} ${e.name}`}
              aria-pressed={favs.includes(e.type)} onClick={() => toggleFav(e.type)}><Icon name="star" /></button>
          </div>
        ))}
        {effects.length === 0 && <p className="hint">No effects match.</p>}
      </div>
    </div>
  );
}
