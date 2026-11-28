import { useEffect, useState, type ReactNode } from 'react';
import { MAX_DIMENSION, type Design } from '../model';
import { SIZES, TEMPLATES } from '../presets';
import { exportBlob } from '../render';
import { appVersion } from '../desktop';
import { download, newDocument } from '../io';
import { editor, useEditor } from '../store';
import { toast } from './controls';

function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <header><h2>{title}</h2><button className="icon-btn" aria-label="Close" onClick={onClose}>✕</button></header>
        {children}
      </div>
    </div>
  );
}

const close = () => editor.setUI({ dialog: null });

export function Dialogs() {
  const dialog = useEditor((s) => s.ui.dialog);
  if (dialog === 'new') return <NewDialog />;
  if (dialog === 'export') return <ExportDialog />;
  if (dialog === 'shortcuts') return <ShortcutsDialog />;
  return null;
}

function NewDialog() {
  const [w, setW] = useState(1280);
  const [h, setH] = useState(720);
  const [tpl, setTpl] = useState('bigtitle');
  const valid = w >= 16 && h >= 16 && w <= MAX_DIMENSION && h <= MAX_DIMENSION;
  const create = () => {
    if (!valid) return;
    if (editor.ui.dirty && !confirm('Discard unsaved changes and start a new project?')) return;
    const d = TEMPLATES.find((t) => t.id === tpl)!.make(w, h);
    newDocument();
    editor.load({ name: 'Untitled', designs: [d], active: d.id, fonts: [] });
    close();
  };
  return (
    <Modal title="New design" onClose={close}>
      <h3>Size</h3>
      <div className="size-grid">
        {SIZES.map((s) => (
          <button key={s.name} className={`size-card ${w === s.w && h === s.h ? 'on' : ''}`} onClick={() => { setW(s.w); setH(s.h); }}>
            <span className="ratio" style={{ aspectRatio: `${s.w} / ${s.h}` }} />
            <strong>{s.name}</strong><small>{s.w} × {s.h}</small><small className="muted">{s.note}</small>
          </button>
        ))}
      </div>
      <div className="custom-size">
        <label>Width <input type="number" min={16} max={MAX_DIMENSION} value={w} onChange={(e) => setW(Math.round(+e.target.value))} /></label>
        <label>Height <input type="number" min={16} max={MAX_DIMENSION} value={h} onChange={(e) => setH(Math.round(+e.target.value))} /></label>
        {!valid && <span className="error">Use 16–{MAX_DIMENSION} px.</span>}
      </div>
      <h3>Start from</h3>
      <div className="tpl-grid">
        {TEMPLATES.map((t) => (
          <button key={t.id} className={`tpl-card ${tpl === t.id ? 'on' : ''}`} onClick={() => setTpl(t.id)}>
            <strong>{t.name}</strong><small>{t.description}</small>
          </button>
        ))}
      </div>
      <footer><button className="btn" onClick={close}>Cancel</button><button className="btn primary" disabled={!valid} onClick={create}>Create</button></footer>
    </Modal>
  );
}

const FORMATS = [
  { mime: 'image/png', ext: 'png', label: 'PNG (lossless, transparency)' },
  { mime: 'image/jpeg', ext: 'jpg', label: 'JPEG (smallest for photos)' },
  { mime: 'image/webp', ext: 'webp', label: 'WebP' },
];
const YT_LIMIT = 2 * 1024 * 1024;
const fmtSize = (b: number) => (b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(2)} MB` : `${Math.round(b / 1024)} KB`);

function ExportDialog() {
  const project = useEditor((s) => s.project);
  const [which, setWhich] = useState<'current' | 'all'>('current');
  const [fmt, setFmt] = useState('image/jpeg');
  const [quality, setQuality] = useState(0.92);
  const [scale, setScale] = useState(1);
  const [estimate, setEstimate] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const design = project.designs.find((d) => d.id === project.active) ?? project.designs[0];
  const outW = Math.round(design.width * scale), outH = Math.round(design.height * scale);
  const tooBig = outW > MAX_DIMENSION * 2 || outH > MAX_DIMENSION * 2;

  // Encode once in the background so the dialog can show the real file size.
  useEffect(() => {
    if (tooBig) return;
    let live = true;
    setEstimate(null);
    const t = setTimeout(() => exportBlob(design, scale, fmt, quality).then((b) => live && setEstimate(b.size), () => {}), 250);
    return () => { live = false; clearTimeout(t); };
  }, [design, scale, fmt, quality, tooBig]);

  const run = async () => {
    setBusy(true);
    try {
      const list: Design[] = which === 'all' ? project.designs : [design];
      const ext = FORMATS.find((f) => f.mime === fmt)!.ext;
      for (const d of list) {
        const blob = await exportBlob(d, scale, fmt, quality);
        const suffix = list.length > 1 ? ` - ${d.name}` : '';
        download(blob, `${project.name || 'Untitled'}${suffix}.${ext}`.replace(/[\\/:*?"<>|]+/g, '-'));
      }
      toast(`Exported ${list.length} image${list.length > 1 ? 's' : ''}`);
      close();
    } catch (e) {
      toast(`Export failed: ${(e as Error).message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Export" onClose={close}>
      <div className="form">
        <label>Variants
          <select value={which} onChange={(e) => setWhich(e.target.value as 'current' | 'all')}>
            <option value="current">Current ({design.name})</option>
            <option value="all">All {project.designs.length} variants</option>
          </select>
        </label>
        <label>Format
          <select value={fmt} onChange={(e) => setFmt(e.target.value)}>
            {FORMATS.map((f) => <option key={f.mime} value={f.mime}>{f.label}</option>)}
          </select>
        </label>
        {fmt !== 'image/png' && (
          <label>Quality <span className="muted">{Math.round(quality * 100)}%</span>
            <input type="range" min={0.4} max={1} step={0.01} value={quality} onChange={(e) => setQuality(+e.target.value)} />
          </label>
        )}
        <label>Scale
          <select value={scale} onChange={(e) => setScale(+e.target.value)}>
            {[0.5, 1, 1.5, 2, 3].map((s) => <option key={s} value={s}>{s}× ({Math.round(design.width * s)} × {Math.round(design.height * s)})</option>)}
          </select>
        </label>
      </div>
      <p className="export-info">
        Output {outW} × {outH} px · {tooBig ? <span className="error">too large to export</span> : estimate === null ? 'measuring size…' : fmtSize(estimate)}
        {estimate !== null && estimate > YT_LIMIT && Math.abs(design.width / design.height - 16 / 9) < 0.01 && (
          <span className="warn"> · Over YouTube's 2 MB thumbnail limit. Use JPEG or lower the quality.</span>
        )}
        {fmt === 'image/jpeg' && <span className="muted"> · JPEG has no transparency; transparent areas become white.</span>}
      </p>
      <footer><button className="btn" onClick={close}>Cancel</button><button className="btn primary" disabled={busy || tooBig} onClick={run}>{busy ? 'Exporting…' : 'Export'}</button></footer>
    </Modal>
  );
}

const SHORTCUTS: [string, string][] = [
  ['V / T / R / E / B / H', 'Move, Text, Rectangle, Ellipse, Mask brush, Hand tools'],
  ['Space + drag, middle drag', 'Pan'],
  ['Ctrl + wheel, Ctrl + = / −', 'Zoom'],
  ['Ctrl + 0 / Ctrl + 1', 'Fit / 100%'],
  ['Ctrl + Z, Ctrl + Shift + Z / Ctrl + Y', 'Undo, Redo'],
  ['Ctrl + S / Ctrl + Shift + S', 'Save / Save as'],
  ['Ctrl + O', 'Open project or image'],
  ['Ctrl + E', 'Export'],
  ['Ctrl + N', 'New design'],
  ['Ctrl + D', 'Duplicate layer'],
  ['Delete / Backspace', 'Delete layer'],
  ['Ctrl + ] / Ctrl + [', 'Bring forward / Send backward'],
  ['Arrows (Shift ×10)', 'Nudge selected layer'],
  ['Ctrl + Alt + C / V', 'Copy / paste layer effects'],
  ['Shift while scaling / rotating', 'Free scale / snap to 15°'],
  ['Alt while moving', 'Turn off centre snapping'],
  ['Double-click text', 'Edit text'],
  ['X / [ / ]', 'Mask brush: swap Erase and Restore, smaller, bigger'],
  ['P', 'Toggle feed preview'],
  ['Esc', 'Deselect'],
];

function ShortcutsDialog() {
  const [version, setVersion] = useState('');
  useEffect(() => { void appVersion().then(setVersion); }, []);
  return (
    <Modal title="Keyboard shortcuts" onClose={close}>
      <table className="shortcuts"><tbody>
        {SHORTCUTS.map(([k, v]) => <tr key={k}><td><kbd>{k}</kbd></td><td>{v}</td></tr>)}
      </tbody></table>
      <p className="muted">On macOS use Cmd in place of Ctrl. Arctix Image {version}</p>
    </Modal>
  );
}
