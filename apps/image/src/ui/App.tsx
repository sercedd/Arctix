import { useEffect, useRef, useState, type DragEvent } from 'react';
import { discardRecovery, getRecovery, importFiles, openProjectBytes, saveProject, scheduleAutosave, userError, type Recovery } from '../io';
import { brush } from '../maskbrush';
import { editor, useEditor, type Tool } from '../store';
import { Icon, Toasts, toast } from './controls';
import { Dialogs } from './Dialogs';
import { EffectsBrowser } from './EffectsBrowser';
import { Inspector } from './Inspector';
import { LayersPanel } from './LayersPanel';
import { PreviewMode } from './PreviewMode';
import { UpdateBanner } from './UpdateBanner';
import { Viewport } from './Viewport';

const TOOLS: { id: Tool; icon: Parameters<typeof Icon>[0]['name']; label: string; key: string }[] = [
  { id: 'move', icon: 'move', label: 'Move', key: 'V' },
  { id: 'text', icon: 'text', label: 'Text', key: 'T' },
  { id: 'rect', icon: 'rect', label: 'Rectangle', key: 'R' },
  { id: 'ellipse', icon: 'ellipse', label: 'Ellipse', key: 'E' },
  { id: 'mask', icon: 'brush', label: 'Mask brush', key: 'B' },
  { id: 'hand', icon: 'hand', label: 'Hand', key: 'H' },
];

const report = (msgs: string[]) => msgs.forEach((m) => toast(m, /could not|missing|unsupported|error|damaged|not an/i.test(m) ? 'error' : 'info'));

async function save(as = false) {
  try {
    if (await saveProject(as)) toast('Project saved');
  } catch (e) {
    toast(`Save failed: ${userError(e)}`, 'error');
  }
}

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

export function App() {
  const ui = useEditor((s) => s.ui);
  const canUndo = useEditor((s) => s.canUndo);
  const canRedo = useEditor((s) => s.canRedo);
  const project = useEditor((s) => s.project);
  const [tab, setTab] = useState<'props' | 'effects'>('props');
  const [theme, setTheme] = useState(() => { try { return localStorage.getItem('arctix:theme') ?? 'dark'; } catch { return 'dark'; } });
  const [recovery, setRecovery] = useState<Recovery | null>(null);
  const [dropping, setDropping] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('arctix:theme', theme); } catch { /* storage unavailable */ }
  }, [theme]);

  // Autosave every change; offer recovery of the last unsaved session on start.
  useEffect(() => {
    editor.onChange = scheduleAutosave;
    getRecovery().then((r) => { if (r) setRecovery(r); });
    const before = (e: BeforeUnloadEvent) => { if (editor.ui.dirty) e.preventDefault(); };
    window.addEventListener('beforeunload', before);
    return () => window.removeEventListener('beforeunload', before);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === 's') { e.preventDefault(); void save(e.shiftKey); return; }
      if (mod && k === 'o') { e.preventDefault(); fileInput.current?.click(); return; }
      if (mod && k === 'e') { e.preventDefault(); editor.setUI({ dialog: 'export' }); return; }
      if (mod && k === 'n') { e.preventDefault(); editor.setUI({ dialog: 'new' }); return; }
      if (typing(e.target) || editor.ui.dialog) return;
      const sel = editor.selected;
      if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) editor.redo(); else editor.undo(); return; }
      if (mod && k === 'y') { e.preventDefault(); editor.redo(); return; }
      if (mod && e.altKey && k === 'c') { e.preventDefault(); editor.copyEffects(); toast('Effects copied'); return; }
      if (mod && e.altKey && k === 'v') { e.preventDefault(); editor.pasteEffects(); return; }
      if (mod && k === 'd') { e.preventDefault(); if (sel) editor.duplicateLayer(sel.id); return; }
      if (mod && e.key === ']') { e.preventDefault(); if (sel) editor.step(sel.id, 1); return; }
      if (mod && e.key === '[') { e.preventDefault(); if (sel) editor.step(sel.id, -1); return; }
      if (mod && k === '0') { e.preventDefault(); window.dispatchEvent(new CustomEvent('arctix:zoom', { detail: 'fit' })); return; }
      if (mod && k === '1') { e.preventDefault(); window.dispatchEvent(new CustomEvent('arctix:zoom', { detail: 1 })); return; }
      if (mod && (k === '=' || k === '+')) { e.preventDefault(); window.dispatchEvent(new CustomEvent('arctix:zoom', { detail: editor.ui.zoom * 1.25 })); return; }
      if (mod && k === '-') { e.preventDefault(); window.dispatchEvent(new CustomEvent('arctix:zoom', { detail: editor.ui.zoom / 1.25 })); return; }
      if (mod) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { e.preventDefault(); editor.removeLayer(sel.id); return; }
      if (e.key === 'Escape') { editor.setUI({ selection: null }); return; }
      if (e.key.startsWith('Arrow') && sel && !sel.locked) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        editor.updateLayer(sel.id, { x: sel.x + dx, y: sel.y + dy }, `nudge:${sel.id}`);
        return;
      }
      if (editor.ui.tool === 'mask') {
        const b = brush.get();
        if (k === 'x') { brush.set({ mode: b.mode === 'erase' ? 'restore' : 'erase' }); return; }
        if (e.key === '[' || e.key === ']') { brush.set({ size: e.key === ']' ? b.size * 1.25 + 1 : b.size / 1.25 }); return; }
      }
      if (k === 'p') { editor.setUI({ mode: editor.ui.mode === 'edit' ? 'preview' : 'edit', preview: null }); return; }
      const tool = TOOLS.find((t) => t.key.toLowerCase() === k);
      if (tool) editor.setUI({ tool: tool.id });
    };
    const onPaste = (e: ClipboardEvent) => {
      if (typing(e.target)) return;
      const files = [...(e.clipboardData?.files ?? [])];
      if (files.length) { e.preventDefault(); importFiles(files).then(report); }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('paste', onPaste);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('paste', onPaste); };
  }, []);

  const onDrop = (e: DragEvent) => {
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    setDropping(false);
    importFiles([...e.dataTransfer.files]).then(report);
  };

  const restore = async () => {
    if (!recovery) return;
    try {
      report(await openProjectBytes(recovery.bytes));
      editor.setUI({ dirty: true });
      toast('Unsaved work restored');
    } catch (e) {
      toast(`Could not restore: ${userError(e)}`, 'error');
    }
    setRecovery(null);
  };

  return (
    <div className="app" onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDropping(true); } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDropping(false); }} onDrop={onDrop}>
      <header className="topbar">
        <div className="brand"><img src="/icon.svg" alt="" width={22} height={22} /><span>Arctix <b>Image</b></span></div>
        <nav className="menu" aria-label="File">
          <button className="btn ghost" onClick={() => editor.setUI({ dialog: 'new' })} title="New (Ctrl+N)">New</button>
          <button className="btn ghost" onClick={() => fileInput.current?.click()} title="Open (Ctrl+O)">Open</button>
          <button className="btn ghost" onClick={() => void save()} title="Save (Ctrl+S)">Save{ui.dirty ? ' •' : ''}</button>
          <button className="btn ghost" onClick={() => editor.setUI({ dialog: 'export' })} title="Export (Ctrl+E)">Export</button>
          <input ref={fileInput} type="file" hidden multiple accept=".arctix,image/*,.ttf,.otf,.woff,.woff2"
            onChange={(e) => { importFiles([...(e.target.files ?? [])]).then(report); e.target.value = ''; }} />
        </nav>
        <div className="sep" />
        <button className="icon-btn" disabled={!canUndo} onClick={() => editor.undo()} title="Undo (Ctrl+Z)" aria-label="Undo"><Icon name="undo" /></button>
        <button className="icon-btn" disabled={!canRedo} onClick={() => editor.redo()} title="Redo (Ctrl+Shift+Z)" aria-label="Redo"><Icon name="redo" /></button>
        <span className="doc-title" title="Project name">{project.name}</span>
        <span className="spacer" />
        <div className="seg" role="tablist" aria-label="Mode">
          <button role="tab" aria-selected={ui.mode === 'edit'} className={ui.mode === 'edit' ? 'on' : ''} onClick={() => editor.setUI({ mode: 'edit' })}>Design</button>
          <button role="tab" aria-selected={ui.mode === 'preview'} className={ui.mode === 'preview' ? 'on' : ''} onClick={() => editor.setUI({ mode: 'preview', preview: null })} title="Feed preview (P)">Feed preview</button>
        </div>
        <button className="btn ghost zoom" onClick={() => window.dispatchEvent(new CustomEvent('arctix:zoom', { detail: 'fit' }))} title="Fit (Ctrl+0)">{Math.round(ui.zoom * 100)}%</button>
        <button className="icon-btn" onClick={() => editor.setUI({ dialog: 'shortcuts' })} title="Keyboard shortcuts" aria-label="Keyboard shortcuts">?</button>
        <button className="icon-btn" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} title="Toggle theme" aria-label="Toggle light or dark theme">
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
        </button>
      </header>

      <aside className="toolbar" aria-label="Tools">
        {TOOLS.map((t) => (
          <button key={t.id} className={`tool ${ui.tool === t.id ? 'on' : ''}`} aria-pressed={ui.tool === t.id}
            onClick={() => editor.setUI({ tool: t.id })} title={`${t.label} (${t.key})`} aria-label={t.label}>
            <Icon name={t.icon} />
          </button>
        ))}
        <div className="sep-h" />
        <button className="tool" onClick={() => fileInput.current?.click()} title="Import image or font" aria-label="Import image or font"><Icon name="image" /></button>
      </aside>

      <main className="stage">
        <UpdateBanner />
        {recovery && (
          <div className="banner" role="alert">
            Unsaved work from {new Date(recovery.savedAt).toLocaleString()} ({recovery.name}) was found.
            <button className="btn primary sm" onClick={restore}>Restore</button>
            <button className="btn sm" onClick={() => { void discardRecovery(); setRecovery(null); }}>Discard</button>
          </div>
        )}
        {ui.mode === 'edit' ? <Viewport /> : <PreviewMode />}
        {dropping && <div className="drop-hint">Drop images, fonts or an .arctix project</div>}
        <VariantBar />
      </main>

      <aside className="sidebar">
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'props'} className={tab === 'props' ? 'on' : ''} onClick={() => setTab('props')}>Properties</button>
          <button role="tab" aria-selected={tab === 'effects'} className={tab === 'effects' ? 'on' : ''} onClick={() => setTab('effects')}>Effects &amp; styles</button>
        </div>
        <div className="tab-body">{tab === 'props' ? <Inspector /> : <EffectsBrowser />}</div>
        <LayersPanel />
      </aside>
      <Dialogs />
      <Toasts />
    </div>
  );
}

function VariantBar() {
  const project = useEditor((s) => s.project);
  return (
    <div className="variants" role="tablist" aria-label="Variants">
      {project.designs.map((d) => (
        <button key={d.id} role="tab" aria-selected={d.id === project.active} className={`variant ${d.id === project.active ? 'on' : ''}`}
          onClick={() => editor.setActive(d.id)} title={`${d.name} · ${d.width}×${d.height}`}>{d.name}</button>
      ))}
      <button className="btn xs" onClick={() => editor.duplicateDesign()} title="Duplicate the current variant to try an alternative">+ Variant</button>
      {project.designs.length > 1 && (
        <button className="btn xs" onClick={() => { if (confirm(`Delete ${project.designs.find((d) => d.id === project.active)?.name}?`)) editor.removeDesign(project.active); }}>Delete variant</button>
      )}
      <span className="spacer" />
      <span className="muted">{project.designs.length} variant{project.designs.length > 1 ? 's' : ''} · compare them in Feed preview</span>
    </div>
  );
}
