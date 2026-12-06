import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { assets } from '../assets';
import { bgState, gpuSupport, MODEL_MB, removeBackground } from '../bgremove';
import { BRUSH_LIMITS, brush } from '../maskbrush';
import type { Dtype } from '../bgremove/protocol';
import { EFFECTS, EFFECT_LIST } from '../effects';
import { BLEND_MODES, makeEffect, type Effect, type ImageLayer, type Layer, type LayerMask, MASK_LIMITS, type Paint, type ParamValue } from '../model';
import { FONTS } from '../presets';
import { editor, useEditor } from '../store';
import { ColorField, Icon, NumberField, Row, Select, toast } from './controls';
import { saveUserStyle } from './EffectsBrowser';

const BLEND_LABELS = BLEND_MODES.map((b) => ({ value: b, label: b === 'source-over' ? 'Normal' : b.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) }));

export function Inspector() {
  const layer = useEditor((s) => s.project.designs.find((d) => d.id === s.project.active)?.layers.find((l) => l.id === s.ui.selection));
  return layer ? <LayerInspector layer={layer} /> : <DocumentInspector />;
}

function DocumentInspector() {
  const project = useEditor((s) => s.project);
  const design = project.designs.find((d) => d.id === project.active) ?? project.designs[0];
  return (
    <div className="inspector">
      <h3>Document</h3>
      <Row label="Project">
        <input type="text" value={project.name} maxLength={200} onChange={(e) => editor.commit({ ...project, name: e.target.value }, 'project-name')} />
      </Row>
      <Row label="Variant">
        <input type="text" value={design.name} maxLength={200} onChange={(e) => editor.renameDesign(design.id, e.target.value)} />
      </Row>
      <Row label="Size"><span className="muted">{design.width} × {design.height} px</span></Row>
      <ColorField label="Background" value={design.background} onChange={(v) => editor.updateDesign((d) => ({ ...d, background: v }), 'bg')} />
      <p className="hint">Select a layer to edit it. Drop or paste images onto the canvas to add them.</p>
    </div>
  );
}

function LayerInspector({ layer: l }: { layer: Layer }) {
  const set = (patch: Partial<Layer>, field: string) => editor.updateLayer(l.id, patch, `${l.id}:${field}`);
  const scale = Math.abs(l.scaleX);
  return (
    <div className="inspector">
      <h3>{l.type === 'text' ? 'Text' : l.type === 'image' ? 'Image' : 'Shape'} <span className="muted">· {l.name}</span></h3>
      <div className="grid2">
        <NumberField label="X" value={l.x} min={-20000} max={20000} slider={false} onChange={(x) => set({ x }, 'x')} />
        <NumberField label="Y" value={l.y} min={-20000} max={20000} slider={false} onChange={(y) => set({ y }, 'y')} />
      </div>
      <NumberField label="Scale" value={Math.round(scale * 1000) / 10} min={1} max={1000} step={1} unit="%"
        onChange={(v) => { const k = v / 100 / (scale || 1); set({ scaleX: l.scaleX * k, scaleY: l.scaleY * k }, 'scale'); }} />
      <NumberField label="Rotation" value={l.rotation} min={-180} max={180} step={0.5} unit="°" onChange={(rotation) => set({ rotation }, 'rot')} />
      <Row label="Flip">
        <button className="btn sm" onClick={() => editor.updateLayer(l.id, { scaleX: -l.scaleX })}>Horizontal</button>
        <button className="btn sm" onClick={() => editor.updateLayer(l.id, { scaleY: -l.scaleY })}>Vertical</button>
      </Row>
      <NumberField label="Opacity" value={Math.round(l.opacity * 100)} min={0} max={100} unit="%" onChange={(v) => set({ opacity: v / 100 }, 'opacity')} />
      <Select label="Blend" value={l.blend} options={BLEND_LABELS} onChange={(blend) => editor.updateLayer(l.id, { blend })} />

      {l.type === 'text' && <TextProps layer={l} set={set} />}
      {l.type === 'shape' && (
        <>
          <h4>Shape</h4>
          <Select label="Type" value={l.shape} options={[{ value: 'rect', label: 'Rectangle' }, { value: 'ellipse', label: 'Ellipse' }]}
            onChange={(shape) => editor.updateLayer(l.id, { shape } as Partial<Layer>)} />
          <div className="grid2">
            <NumberField label="W" value={l.width} min={1} max={20000} slider={false} onChange={(width) => set({ width } as Partial<Layer>, 'w')} />
            <NumberField label="H" value={l.height} min={1} max={20000} slider={false} onChange={(height) => set({ height } as Partial<Layer>, 'h')} />
          </div>
          {l.shape === 'rect' && <NumberField label="Radius" value={l.radius} min={0} max={1000} onChange={(radius) => set({ radius } as Partial<Layer>, 'radius')} />}
          <PaintField paint={l.fill} onChange={(fill) => set({ fill } as Partial<Layer>, 'fill')} />
        </>
      )}
      {l.type === 'image' && (
        <>
          <h4>Image</h4>
          <Row label="Source"><span className="muted">{l.width} × {l.height} px</span></Row>
          <Row label="">
            <button className="btn sm" onClick={() => editor.updateLayer(l.id, { scaleX: Math.sign(l.scaleX) || 1, scaleY: Math.sign(l.scaleY) || 1 })}>Actual size</button>
            <button className="btn sm" onClick={() => {
              const d = editor.design, k = Math.max(d.width / l.width, d.height / l.height);
              editor.updateLayer(l.id, { x: d.width / 2, y: d.height / 2, rotation: 0, scaleX: k, scaleY: k });
            }}>Fill canvas</button>
          </Row>
          <CutoutProps layer={l} />
        </>
      )}
      <EffectStack layer={l} />
    </div>
  );
}

function CutoutProps({ layer: l }: { layer: ImageLayer }) {
  const bg = useSyncExternalStore(bgState.subscribe, bgState.get);
  const busy = bg.phase === 'downloading' || bg.phase === 'running';
  const mine = bg.layerId === l.id;
  // Re-render once a second while the model runs so the elapsed time stays current.
  const [, tick] = useState(0);
  useEffect(() => {
    if (!(mine && bg.phase === 'running')) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [mine, bg.phase]);
  const tool = useEditor((s) => s.ui.tool);
  const [dtype, setDtype] = useState<Dtype | null | undefined>(undefined);
  useEffect(() => { void gpuSupport().then(setDtype); }, []);

  const run = async () => {
    const img = assets.image(l.assetId);
    if (!img) { toast('The image has not loaded yet.', 'error'); return; }
    try {
      const asset = await assets.addImage(await removeBackground(img, l.id), 'image/png');
      // The layer may have been deleted while the model ran.
      if (!editor.design.layers.some((x) => x.id === l.id)) return;
      editor.updateLayer(l.id, (x) => ({ ...x, mask: { ...(x as ImageLayer).mask, assetId: asset.id, enabled: true } }) as Layer);
      toast(`Background removed in ${((bgState.get().lastMs ?? 0) / 1000).toFixed(1)} s`);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  const mb = (b: number) => Math.round(b / 1e6);
  const elapsed = Math.round((performance.now() - bg.startedAt) / 1000);
  const label = mine && bg.phase === 'downloading' ? `Downloading model… ${bg.total ? `${mb(bg.loaded)} / ${mb(bg.total)} MB` : ''}`
    : mine && bg.phase === 'running' ? `Finding the subject… ${elapsed} s`
    : busy ? 'Busy with another layer…' : l.mask ? 'Re-run background removal' : 'Remove background';
  return (
    <>
      <h4>Cut-out</h4>
      {l.mask && (
        <Row label="Mask">
          <label className="check"><input type="checkbox" checked={l.mask.enabled}
            onChange={(e) => editor.updateLayer(l.id, { mask: { ...l.mask!, enabled: e.target.checked } } as Partial<Layer>)} /> Background removed</label>
          <button className="btn xs" onClick={() => editor.updateLayer(l.id, (x) => { const { mask: _, ...rest } = x as ImageLayer; return rest as Layer; })}>Delete</button>
        </Row>
      )}
      {l.mask?.enabled && <RefineControls layer={l} mask={l.mask} />}
      <button className={`btn cutout-btn ${l.mask ? '' : 'primary'}`} disabled={busy || dtype === null} onClick={run}>{label}</button>
      {mine && bg.phase === 'downloading' && bg.total > 0 && <progress className="bar" max={bg.total} value={bg.loaded} />}
      {mine && bg.phase === 'running' && <progress className="bar" />}
      {mine && bg.phase === 'error' && <p className="error-box" role="alert">{bg.error}</p>}
      <button className={`btn cutout-btn ${tool === 'mask' ? 'on' : ''}`} aria-pressed={tool === 'mask'}
        onClick={() => editor.setUI({ tool: tool === 'mask' ? 'move' : 'mask' })}>
        {tool === 'mask' ? 'Done refining' : l.mask ? 'Refine with brush (B)' : 'Paint a mask (B)'}
      </button>
      {tool === 'mask' && <BrushControls />}
      {dtype === null ? (
        <p className="hint">Background removal needs WebGPU, which this browser or graphics driver does not provide.</p>
      ) : (
        <p className="hint">
          Runs BiRefNet on your GPU. The image never leaves this device. The first run loads a
          {dtype ? ` ${MODEL_MB[dtype]} MB` : ''} model, and on older GPUs a run can take up to a minute.
        </p>
      )}
    </>
  );
}

function RefineControls({ layer: l, mask: m }: { layer: ImageLayer; mask: LayerMask }) {
  // Slider drags coalesce into one undo step per field.
  const set = (patch: Partial<LayerMask>, field: string) => editor.updateLayer(l.id, { mask: { ...m, ...patch } } as Partial<Layer>, `${l.id}:mask-${field}`);
  const L = MASK_LIMITS;
  return (
    <div className="brush-controls">
      <NumberField label="Edge detail" value={m.edge ?? 0} min={L.edge[0]} max={L.edge[1]} unit="px" onChange={(edge) => set({ edge }, 'edge')} />
      <NumberField label="Feather" value={m.feather ?? 0} min={L.feather[0]} max={L.feather[1]} step={0.5} unit="px" onChange={(feather) => set({ feather }, 'feather')} />
      <NumberField label="Shift edge" value={m.shift ?? 0} min={L.shift[0]} max={L.shift[1]} unit="px" onChange={(shift) => set({ shift }, 'shift')} />
      <Row label="">
        <label className="check"><input type="checkbox" checked={!!m.decontaminate}
          onChange={(e) => editor.updateLayer(l.id, { mask: { ...m, decontaminate: e.target.checked } } as Partial<Layer>)} /> Decontaminate colours</label>
      </Row>
      <p className="hint">Edge detail makes the cut follow fine detail in the photo, such as hair. Shift edge grows (+) or shrinks (−) the cut-out. Decontaminate removes leftover background colour from soft edges.</p>
    </div>
  );
}

function BrushControls() {
  const b = useSyncExternalStore(brush.subscribe, brush.get);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.scrollIntoView({ block: 'nearest' }); }, []);
  return (
    <div className="brush-controls" ref={ref}>
      <div className="seg brush-mode" role="radiogroup" aria-label="Brush mode">
        <button role="radio" aria-checked={b.mode === 'erase'} className={b.mode === 'erase' ? 'on' : ''} onClick={() => brush.set({ mode: 'erase' })}>Erase</button>
        <button role="radio" aria-checked={b.mode === 'restore'} className={b.mode === 'restore' ? 'on' : ''} onClick={() => brush.set({ mode: 'restore' })}>Restore</button>
      </div>
      <NumberField label="Size" value={b.size} min={BRUSH_LIMITS.size[0]} max={BRUSH_LIMITS.size[1]} unit="px" onChange={(size) => brush.set({ size })} />
      <NumberField label="Hardness" value={Math.round(b.hardness * 100)} min={0} max={100} unit="%" onChange={(v) => brush.set({ hardness: v / 100 })} />
      <NumberField label="Strength" value={Math.round(b.strength * 100)} min={5} max={100} unit="%" onChange={(v) => brush.set({ strength: v / 100 })} />
      <Row label="">
        <label className="check"><input type="checkbox" checked={b.overlay} onChange={(e) => brush.set({ overlay: e.target.checked })} /> Show removed areas in red</label>
      </Row>
      <p className="hint">Paint on the canvas. X swaps Erase and Restore, and [ ] change the size. Each stroke is one undo step. Use low strength with a soft brush for hair.</p>
    </div>
  );
}

function TextProps({ layer: l, set }: { layer: Extract<Layer, { type: 'text' }>; set: (p: Partial<Layer>, f: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const fonts = useEditor((s) => s.project.fonts);
  useEffect(() => {
    const focus = () => { ref.current?.focus(); ref.current?.select(); };
    window.addEventListener('arctix:edit-text', focus);
    return () => window.removeEventListener('arctix:edit-text', focus);
  }, []);
  const families = [...new Set([...FONTS, ...fonts.map((f) => f.family), l.font])];
  return (
    <>
      <h4>Text</h4>
      <textarea ref={ref} rows={3} value={l.text} aria-label="Text content" onChange={(e) => set({ text: e.target.value } as Partial<Layer>, 'text')} />
      <Select label="Font" value={l.font} options={families} onChange={(font) => editor.updateLayer(l.id, { font } as Partial<Layer>)} />
      <div>
        <Select label="Weight" value={String(l.weight)} options={['100', '200', '300', '400', '500', '600', '700', '800', '900']}
          onChange={(w) => editor.updateLayer(l.id, { weight: +w } as Partial<Layer>)} />
        <Select label="Align" value={l.align} options={['left', 'center', 'right'] as const} onChange={(align) => editor.updateLayer(l.id, { align } as Partial<Layer>)} />
      </div>
      <NumberField label="Size" value={l.size} min={4} max={1000} unit="px" onChange={(size) => set({ size } as Partial<Layer>, 'size')} />
      <NumberField label="Tracking" value={l.letterSpacing} min={-50} max={200} step={0.5} unit="px" onChange={(letterSpacing) => set({ letterSpacing } as Partial<Layer>, 'ls')} />
      <NumberField label="Leading" value={l.lineHeight} min={0.5} max={3} step={0.01} onChange={(lineHeight) => set({ lineHeight } as Partial<Layer>, 'lh')} />
      <Row label="Style">
        <label className="check"><input type="checkbox" checked={l.uppercase} onChange={(e) => editor.updateLayer(l.id, { uppercase: e.target.checked } as Partial<Layer>)} /> Caps</label>
        <label className="check"><input type="checkbox" checked={l.italic} onChange={(e) => editor.updateLayer(l.id, { italic: e.target.checked } as Partial<Layer>)} /> Italic</label>
      </Row>
      <PaintField paint={l.fill} onChange={(fill) => set({ fill } as Partial<Layer>, 'fill')} />
    </>
  );
}

function PaintField({ paint, onChange }: { paint: Paint; onChange: (p: Paint) => void }) {
  const a = paint.kind === 'solid' ? paint.color : paint.from;
  const b = paint.kind === 'solid' ? paint.color : paint.to;
  return (
    <>
      <Select label="Fill" value={paint.kind} options={[{ value: 'solid', label: 'Solid' }, { value: 'linear', label: 'Linear gradient' }, { value: 'radial', label: 'Radial gradient' }]}
        onChange={(kind) => onChange(kind === 'solid' ? { kind, color: a } : kind === 'linear' ? { kind, from: a, to: b === a ? '#000000ff' : b, angle: 90 } : { kind, from: a, to: b === a ? '#000000ff' : b })} />
      {paint.kind === 'solid' ? (
        <ColorField label="Color" value={paint.color} onChange={(color) => onChange({ ...paint, color })} />
      ) : (
        <>
          <ColorField label={paint.kind === 'radial' ? 'Center' : 'Start'} value={paint.from} onChange={(from) => onChange({ ...paint, from })} />
          <ColorField label={paint.kind === 'radial' ? 'Edge' : 'End'} value={paint.to} onChange={(to) => onChange({ ...paint, to })} />
          {paint.kind === 'linear' && <NumberField label="Angle" value={paint.angle} min={-180} max={180} unit="°" onChange={(angle) => onChange({ ...paint, angle })} />}
        </>
      )}
    </>
  );
}

function EffectStack({ layer: l }: { layer: Layer }) {
  const [open, setOpen] = useState<string | null>(null);
  const update = (e: Effect, patch: Partial<Effect>, key?: string) =>
    editor.setEffects(l.id, (list) => list.map((x) => (x.id === e.id ? { ...x, ...patch } : x)), key);
  const move = (i: number, d: number) => editor.setEffects(l.id, (list) => {
    const out = [...list];
    const [x] = out.splice(i, 1);
    out.splice(Math.max(0, Math.min(out.length, i + d)), 0, x);
    return out;
  });
  return (
    <>
      <h4 className="fx-head">
        Effects
        <span className="spacer" />
        <button className="btn xs" disabled={!l.effects.length} title="Copy effects" onClick={() => { editor.copyEffects(); toast('Effects copied'); }}>Copy</button>
        <button className="btn xs" disabled={!editor.effectClipboard} title="Paste effects" onClick={() => editor.pasteEffects()}>Paste</button>
        <button className="btn xs" disabled={!l.effects.length} title="Save this stack as a reusable style" onClick={() => {
          const name = prompt('Name this style');
          if (name?.trim()) { saveUserStyle(name.trim(), l.effects); toast(`Saved style "${name.trim()}"`); }
        }}>Save style</button>
      </h4>
      <select className="add-fx" value="" aria-label="Add effect" onChange={(e) => { if (e.target.value) { editor.setEffects(l.id, (list) => [...list, makeEffect(e.target.value)]); } }}>
        <option value="">+ Add effect…</option>
        {EFFECT_LIST.map((d) => <option key={d.type} value={d.type}>{d.name}</option>)}
      </select>
      {l.effects.length === 0 && <p className="hint">No effects. Effects stack top to bottom: each one works on the result of the ones above it.</p>}
      <ol className="fx-list">
        {l.effects.map((e, i) => {
          const def = EFFECTS[e.type];
          const isOpen = open === e.id;
          return (
            <li key={e.id} className={`fx-item ${e.enabled ? '' : 'off'}`}>
              <div className="fx-title">
                <input type="checkbox" checked={e.enabled} aria-label={`Enable ${def.name}`} onChange={(ev) => update(e, { enabled: ev.target.checked })} />
                <button className="fx-name" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : e.id)}>{def.name}</button>
                <button className="icon-btn" disabled={i === 0} aria-label="Move effect up" onClick={() => move(i, -1)}><Icon name="up" /></button>
                <button className="icon-btn" disabled={i === l.effects.length - 1} aria-label="Move effect down" onClick={() => move(i, 1)}><Icon name="down" /></button>
                <button className="icon-btn" aria-label={`Remove ${def.name}`} onClick={() => editor.setEffects(l.id, (list) => list.filter((x) => x.id !== e.id))}><Icon name="x" /></button>
              </div>
              {isOpen && (
                <div className="fx-params">
                  {def.params.map((p) => {
                    const v = e.params[p.key];
                    const setP = (val: ParamValue) => update(e, { params: { ...e.params, [p.key]: val } }, `${e.id}:${p.key}`);
                    if (p.kind === 'number') return <NumberField key={p.key} label={p.label} value={v as number} min={p.min} max={p.max} step={p.step} unit={p.unit} onChange={setP} />;
                    if (p.kind === 'color') return <ColorField key={p.key} label={p.label} value={v as string} onChange={setP} />;
                    if (p.kind === 'bool') return <Row key={p.key} label={p.label}><input type="checkbox" checked={v as boolean} onChange={(ev) => setP(ev.target.checked)} /></Row>;
                    return <Select key={p.key} label={p.label} value={v as string} options={p.options} onChange={setP} />;
                  })}
                  <button className="btn xs" onClick={() => update(e, { params: makeEffect(e.type).params })}>Reset</button>
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </>
  );
}
