import { useState } from 'react';
import type { Layer } from '../model';
import { editor, useEditor } from '../store';
import { Icon } from './controls';

const glyph = (l: Layer) => (l.type === 'text' ? 'text' : l.type === 'image' ? 'image' : l.shape === 'ellipse' ? 'ellipse' : 'rect');

export function LayersPanel() {
  const design = useEditor((s) => s.project.designs.find((d) => d.id === s.project.active) ?? s.project.designs[0]);
  const selection = useEditor((s) => s.ui.selection);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const rows = [...design.layers].reverse();
  const n = design.layers.length;

  return (
    <section className="panel layers" aria-label="Layers">
      <header className="panel-head">
        <h2>Layers</h2>
        <span className="muted">{n}</span>
      </header>
      <ul className="layer-list" role="listbox" aria-label="Layers, top first"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (dragId && dropAt !== null) {
            const from = design.layers.findIndex((l) => l.id === dragId);
            // dropAt is a top-first row index; convert to a bottom-first insert index.
            let to = n - dropAt;
            if (from < to) to -= 1;
            editor.reorder(dragId, to);
          }
          setDragId(null); setDropAt(null);
        }}>
        {rows.length === 0 && <li className="empty">Drop images here or use the tools on the left.</li>}
        {rows.map((l, i) => (
          <li key={l.id} role="option" aria-selected={l.id === selection}
            className={`layer ${l.id === selection ? 'selected' : ''} ${!l.visible ? 'hidden' : ''} ${dropAt === i ? 'drop-before' : ''} ${dropAt === i + 1 && i === rows.length - 1 ? 'drop-after' : ''}`}
            draggable={renaming !== l.id}
            onDragStart={(e) => { setDragId(l.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', l.id); }}
            onDragOver={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setDropAt(e.clientY < r.top + r.height / 2 ? i : i + 1);
            }}
            onDragEnd={() => { setDragId(null); setDropAt(null); }}
            onClick={() => editor.setUI({ selection: l.id })}>
            <button className="icon-btn" title={l.visible ? 'Hide' : 'Show'} aria-label={l.visible ? `Hide ${l.name}` : `Show ${l.name}`}
              onClick={(e) => { e.stopPropagation(); editor.updateLayer(l.id, { visible: !l.visible }); }}>
              <Icon name={l.visible ? 'eye' : 'eyeOff'} />
            </button>
            <span className="glyph"><Icon name={glyph(l)} /></span>
            {renaming === l.id ? (
              <input className="rename" autoFocus defaultValue={l.name} aria-label="Layer name"
                onBlur={(e) => { editor.updateLayer(l.id, { name: e.target.value.trim() || l.name }); setRenaming(null); }}
                onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setRenaming(null); }} />
            ) : (
              <span className="name" onDoubleClick={() => setRenaming(l.id)} title="Double-click to rename">{l.name}</span>
            )}
            {l.effects.length > 0 && <span className="fx" title={`${l.effects.length} effect(s)`}>fx</span>}
            <button className={`icon-btn ${l.locked ? 'on' : 'dim'}`} title={l.locked ? 'Unlock' : 'Lock'} aria-label={l.locked ? `Unlock ${l.name}` : `Lock ${l.name}`}
              onClick={(e) => { e.stopPropagation(); editor.updateLayer(l.id, { locked: !l.locked }); }}>
              <Icon name={l.locked ? 'lock' : 'unlock'} />
            </button>
          </li>
        ))}
      </ul>
      <footer className="panel-foot">
        <button className="icon-btn" disabled={!selection} title="Bring forward (Ctrl+])" aria-label="Bring forward" onClick={() => selection && editor.step(selection, 1)}><Icon name="up" /></button>
        <button className="icon-btn" disabled={!selection} title="Send backward (Ctrl+[)" aria-label="Send backward" onClick={() => selection && editor.step(selection, -1)}><Icon name="down" /></button>
        <button className="icon-btn" disabled={!selection} title="Duplicate (Ctrl+D)" aria-label="Duplicate layer" onClick={() => selection && editor.duplicateLayer(selection)}><Icon name="copy" /></button>
        <button className="icon-btn" disabled={!selection} title="Delete (Del)" aria-label="Delete layer" onClick={() => selection && editor.removeLayer(selection)}><Icon name="trash" /></button>
      </footer>
    </section>
  );
}
