import { useEffect, useRef } from 'react';
import { assets } from '../assets';
import { beginStroke, brush, endStroke, removedOverlay, strokeTo } from '../maskbrush';
import { apply, hitBox, invert, layerMatrix, makeShape, makeText, type ImageLayer, type Layer } from '../model';
import { layerSize, renderDesign } from '../render';
import { editor } from '../store';
import { toast } from './controls';

/** The canvas: draws the document at the current zoom and handles select, move, scale, rotate, draw, mask painting and pan. */

type Drag =
  | { kind: 'pan'; sx: number; sy: number; px: number; py: number }
  | { kind: 'move'; id: string; dx: number; dy: number; key: string }
  | { kind: 'scale'; id: string; cx: number; cy: number; startDist: number; sx0: number; sy0: number; w: number; h: number; rot: number; key: string }
  | { kind: 'rotate'; id: string; cx: number; cy: number; a0: number; r0: number; key: string }
  | { kind: 'draw'; id: string; x0: number; y0: number; key: string }
  | { kind: 'paint'; id: string };

const HANDLE = 5;
const ROT_OFFSET = 28;
const SNAP_PX = 6;
let gesture = 0;

function corners(l: Layer) {
  const { w, h } = layerSize(l);
  const m = layerMatrix(l);
  return [apply(m, -w / 2, -h / 2), apply(m, w / 2, -h / 2), apply(m, w / 2, h / 2), apply(m, -w / 2, h / 2)];
}

export function Viewport() {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = canvas.current!, box = wrap.current!;
    const g = el.getContext('2d')!;
    let frame = 0;
    let drag: Drag | null = null;
    let guides: { x?: number; y?: number } = {};
    let hover: string | null = null;
    let space = false;
    /** Last pointer position on the canvas (screen px), for the brush cursor. */
    let pointer: { x: number; y: number } | null = null;
    let size = { w: 1, h: 1 };

    const view = () => editor.ui;
    const toDoc = (cx: number, cy: number) => ({ x: (cx - view().panX) / view().zoom, y: (cy - view().panY) / view().zoom });
    const toScreen = (p: { x: number; y: number }) => ({ x: p.x * view().zoom + view().panX, y: p.y * view().zoom + view().panY });

    const fit = () => {
      const d = editor.design;
      const zoom = Math.max(0.02, Math.min((size.w - 64) / d.width, (size.h - 64) / d.height, 4));
      editor.setUI({ zoom, panX: (size.w - d.width * zoom) / 2, panY: (size.h - d.height * zoom) / 2 });
    };

    const draw = () => {
      frame = 0;
      const dpr = window.devicePixelRatio || 1;
      const d = editor.design, ui = editor.ui;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const styles = getComputedStyle(box);
      g.fillStyle = styles.getPropertyValue('--workspace').trim() || '#16181d';
      g.fillRect(0, 0, size.w, size.h);
      // Snap the document rect to whole device pixels so its edges don't bleed.
      const px = Math.round(ui.panX * dpr) / dpr, py = Math.round(ui.panY * dpr) / dpr;
      const W = Math.round(d.width * ui.zoom * dpr) / dpr, H = Math.round(d.height * ui.zoom * dpr) / dpr;

      // Checkerboard shows through transparent backgrounds.
      g.save();
      g.beginPath();
      g.rect(px, py, W, H);
      g.clip();
      const cell = 10;
      g.fillStyle = '#ffffff';
      g.fillRect(px, py, W, H);
      g.fillStyle = '#d9d9d9';
      for (let y = 0; y * cell < H; y++) for (let x = (y % 2); x * cell < W; x += 2) g.fillRect(px + x * cell, py + y * cell, cell, cell);
      g.restore();

      const scale = ui.zoom * dpr > 1.25 ? Math.min(2, Math.ceil(ui.zoom * dpr * 2) / 2) : 1;
      const composite = renderDesign(d, { scale, preview: ui.preview });
      g.imageSmoothingQuality = 'high';
      g.drawImage(composite, px, py, W, H);

      const sel = editor.selected;
      const painting = ui.tool === 'mask' && ui.mode === 'edit';
      if (painting && sel?.type === 'image' && sel.visible && brush.get().overlay) {
        // Quick-mask view: removed areas of the layer show their original pixels tinted red.
        const ov = removedOverlay(sel);
        if (ov) {
          g.save();
          g.transform(ui.zoom, 0, 0, ui.zoom, px, py);
          g.transform(...layerMatrix(sel));
          g.globalAlpha = 0.75;
          g.drawImage(ov, -sel.width / 2, -sel.height / 2, sel.width, sel.height);
          g.restore();
        }
      }

      const accent = styles.getPropertyValue('--accent').trim() || '#22d3ee';
      const outline = (l: Layer, width: number) => {
        const pts = corners(l).map(toScreen);
        g.beginPath();
        pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
        g.closePath();
        g.lineWidth = width;
        g.strokeStyle = accent;
        g.stroke();
        return pts;
      };
      if (hover && hover !== ui.selection && !drag) {
        const l = d.layers.find((x) => x.id === hover);
        if (l) outline(l, 1);
      }
      if (sel && sel.visible && ui.mode === 'edit') {
        const pts = outline(sel, 1.5);
        if (!sel.locked && !painting) {
          const top = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
          const c = { x: (pts[0].x + pts[2].x) / 2, y: (pts[0].y + pts[2].y) / 2 };
          const len = Math.hypot(top.x - c.x, top.y - c.y) || 1;
          const rot = { x: top.x + ((top.x - c.x) / len) * ROT_OFFSET, y: top.y + ((top.y - c.y) / len) * ROT_OFFSET };
          g.beginPath(); g.moveTo(top.x, top.y); g.lineTo(rot.x, rot.y); g.stroke();
          g.fillStyle = '#fff';
          g.beginPath(); g.arc(rot.x, rot.y, HANDLE, 0, Math.PI * 2); g.fill(); g.stroke();
          for (const p of pts) { g.fillRect(p.x - HANDLE, p.y - HANDLE, HANDLE * 2, HANDLE * 2); g.strokeRect(p.x - HANDLE, p.y - HANDLE, HANDLE * 2, HANDLE * 2); }
        }
      }
      g.strokeStyle = '#ff3df5';
      g.lineWidth = 1;
      g.setLineDash([4, 4]);
      if (guides.x !== undefined) { const x = toScreen({ x: guides.x, y: 0 }).x; g.beginPath(); g.moveTo(x, py); g.lineTo(x, py + H); g.stroke(); }
      if (guides.y !== undefined) { const y = toScreen({ x: 0, y: guides.y }).y; g.beginPath(); g.moveTo(px, y); g.lineTo(px + W, y); g.stroke(); }
      g.setLineDash([]);

      if (painting && pointer && !space) {
        // Brush cursor: a two-tone ring sized to the brush, so it reads on light and dark pixels.
        const b = brush.get(), r = Math.max(1, (b.size / 2) * ui.zoom);
        g.lineWidth = 1;
        g.strokeStyle = 'rgba(0,0,0,0.8)';
        g.beginPath(); g.arc(pointer.x, pointer.y, r + 1, 0, Math.PI * 2); g.stroke();
        g.strokeStyle = b.mode === 'erase' ? '#ff6b8b' : '#7dffb0';
        g.beginPath(); g.arc(pointer.x, pointer.y, r, 0, Math.PI * 2); g.stroke();
        if (b.hardness < 0.95) {
          g.setLineDash([2, 3]);
          g.beginPath(); g.arc(pointer.x, pointer.y, Math.max(1, r * b.hardness), 0, Math.PI * 2); g.stroke();
          g.setLineDash([]);
        }
      }
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(draw); };

    const resize = () => {
      const r = box.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      size = { w: r.width, h: r.height };
      el.width = Math.round(r.width * dpr);
      el.height = Math.round(r.height * dpr);
      el.style.width = `${r.width}px`;
      el.style.height = `${r.height}px`;
      schedule();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(box);
    resize();
    fit();

    let lastFit = editor.ui.fitRequest;
    const unsubEditor = editor.subscribe(() => {
      if (editor.ui.fitRequest !== lastFit) { lastFit = editor.ui.fitRequest; fit(); }
      schedule();
    });
    const unsubAssets = assets.subscribe(schedule);
    const unsubBrush = brush.subscribe(schedule);
    // Workspace colours come from theme tokens, so redraw when the theme flips.
    const themeObserver = new MutationObserver(schedule);
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    const local = (e: PointerEvent | WheelEvent | MouseEvent) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };

    const handleAt = (sx: number, sy: number): { kind: 'scale' | 'rotate' } | null => {
      const l = editor.selected;
      if (!l || l.locked || !l.visible) return null;
      const pts = corners(l).map(toScreen);
      const top = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      const c = { x: (pts[0].x + pts[2].x) / 2, y: (pts[0].y + pts[2].y) / 2 };
      const len = Math.hypot(top.x - c.x, top.y - c.y) || 1;
      const rot = { x: top.x + ((top.x - c.x) / len) * ROT_OFFSET, y: top.y + ((top.y - c.y) / len) * ROT_OFFSET };
      if (Math.hypot(sx - rot.x, sy - rot.y) <= HANDLE + 4) return { kind: 'rotate' };
      if (pts.some((p) => Math.abs(sx - p.x) <= HANDLE + 3 && Math.abs(sy - p.y) <= HANDLE + 3)) return { kind: 'scale' };
      return null;
    };

    const layerAt = (x: number, y: number, includeLocked = false) => {
      const layers = editor.design.layers;
      for (let i = layers.length - 1; i >= 0; i--) {
        const l = layers[i];
        if (!l.visible || (l.locked && !includeLocked)) continue;
        const { w, h } = layerSize(l);
        if (hitBox(l, w, h, x, y, 2 / editor.ui.zoom)) return l;
      }
      return null;
    };

    const down = (e: PointerEvent) => {
      if (editor.ui.mode !== 'edit') return;
      el.setPointerCapture(e.pointerId);
      const s = local(e), p = toDoc(s.x, s.y);
      const tool = editor.ui.tool;
      const key = `g${++gesture}`;
      if (e.button === 1 || space || tool === 'hand') {
        drag = { kind: 'pan', sx: s.x, sy: s.y, px: editor.ui.panX, py: editor.ui.panY };
        return;
      }
      if (e.button !== 0) return;
      if (tool === 'mask') {
        const sel = editor.selected;
        if (sel?.type !== 'image') { toast('Select an image layer to refine its mask.'); return; }
        if (sel.locked || !sel.visible) { toast('Unlock and show the layer to paint its mask.'); return; }
        if (beginStroke(sel, p)) { drag = { kind: 'paint', id: sel.id }; schedule(); }
        return;
      }
      if (tool === 'text') {
        const t = { ...makeText(p.x, p.y, 'NEW TEXT'), size: Math.round(editor.design.height * 0.14) };
        editor.addLayer(t);
        editor.setUI({ tool: 'move' });
        requestAnimationFrame(() => window.dispatchEvent(new CustomEvent('arctix:edit-text')));
        return;
      }
      if (tool === 'rect' || tool === 'ellipse') {
        const l = makeShape(tool, p.x, p.y, 1, 1);
        editor.addLayer(l);
        drag = { kind: 'draw', id: l.id, x0: p.x, y0: p.y, key };
        return;
      }
      const sel = editor.selected;
      const h = handleAt(s.x, s.y);
      if (sel && h) {
        if (h.kind === 'rotate') {
          drag = { kind: 'rotate', id: sel.id, cx: sel.x, cy: sel.y, a0: Math.atan2(p.y - sel.y, p.x - sel.x), r0: sel.rotation, key };
        } else {
          const { w, h: hh } = layerSize(sel);
          drag = { kind: 'scale', id: sel.id, cx: sel.x, cy: sel.y, startDist: Math.hypot(p.x - sel.x, p.y - sel.y) || 1, sx0: sel.scaleX, sy0: sel.scaleY, w, h: hh, rot: sel.rotation, key };
        }
        return;
      }
      // Clicking inside the current selection keeps it, even if a layer above overlaps.
      const target = sel && !sel.locked && sel.visible && hitBox(sel, layerSize(sel).w, layerSize(sel).h, p.x, p.y) ? sel : layerAt(p.x, p.y);
      if (!target) { editor.setUI({ selection: null }); return; }
      editor.setUI({ selection: target.id });
      drag = { kind: 'move', id: target.id, dx: p.x - target.x, dy: p.y - target.y, key };
    };

    const move = (e: PointerEvent) => {
      const s = local(e), p = toDoc(s.x, s.y);
      pointer = s;
      if (editor.ui.tool === 'mask') {
        el.style.cursor = space ? 'grab' : 'none';
        if (drag?.kind === 'paint') {
          const l = editor.design.layers.find((x) => x.id === (drag as { id: string }).id);
          if (l?.type === 'image') strokeTo(l as ImageLayer, p);
        }
        if (drag?.kind !== 'pan') { schedule(); return; }
      }
      if (!drag) {
        const h = editor.ui.tool === 'move' ? handleAt(s.x, s.y) : null;
        el.style.cursor = space || editor.ui.tool === 'hand' ? 'grab' : h?.kind === 'rotate' ? 'alias' : h ? 'nwse-resize'
          : editor.ui.tool === 'move' ? 'default' : 'crosshair';
        const over = editor.ui.tool === 'move' ? layerAt(p.x, p.y)?.id ?? null : null;
        if (over !== hover) { hover = over; schedule(); }
        return;
      }
      const d = editor.design;
      switch (drag.kind) {
        case 'pan':
          editor.setUI({ panX: drag.px + s.x - drag.sx, panY: drag.py + s.y - drag.sy });
          break;
        case 'move': {
          let x = p.x - drag.dx, y = p.y - drag.dy;
          const tol = SNAP_PX / editor.ui.zoom;
          guides = {};
          if (!e.altKey) {
            if (Math.abs(x - d.width / 2) < tol) { x = d.width / 2; guides.x = x; }
            if (Math.abs(y - d.height / 2) < tol) { y = d.height / 2; guides.y = y; }
          }
          editor.updateLayer(drag.id, { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 }, drag.key);
          break;
        }
        case 'scale': {
          if (e.shiftKey) {
            // Free scale: measure the pointer along the layer's own axes.
            const q = apply(invert(layerMatrix({ x: drag.cx, y: drag.cy, rotation: drag.rot, scaleX: 1, scaleY: 1 })), p.x, p.y);
            const sx = Math.max(0.01, Math.abs(q.x) / (drag.w / 2)) * Math.sign(drag.sx0 || 1);
            const sy = Math.max(0.01, Math.abs(q.y) / (drag.h / 2)) * Math.sign(drag.sy0 || 1);
            editor.updateLayer(drag.id, { scaleX: sx, scaleY: sy }, drag.key);
          } else {
            const k = Math.max(0.01, Math.hypot(p.x - drag.cx, p.y - drag.cy) / drag.startDist);
            editor.updateLayer(drag.id, { scaleX: drag.sx0 * k, scaleY: drag.sy0 * k }, drag.key);
          }
          break;
        }
        case 'rotate': {
          let r = drag.r0 + ((Math.atan2(p.y - drag.cy, p.x - drag.cx) - drag.a0) * 180) / Math.PI;
          r = ((r + 540) % 360) - 180;
          if (e.shiftKey) r = Math.round(r / 15) * 15;
          editor.updateLayer(drag.id, { rotation: Math.round(r * 10) / 10 }, drag.key);
          break;
        }
        case 'paint':
          break;
        case 'draw': {
          let w = Math.abs(p.x - drag.x0), h = Math.abs(p.y - drag.y0);
          if (e.shiftKey) w = h = Math.max(w, h);
          const x = drag.x0 + (Math.sign(p.x - drag.x0) * w) / 2, y = drag.y0 + (Math.sign(p.y - drag.y0) * h) / 2;
          editor.updateLayer(drag.id, { x, y, width: Math.max(1, w), height: Math.max(1, h) } as Partial<Layer>, drag.key);
          break;
        }
      }
    };

    const up = () => {
      if (drag?.kind === 'paint') endStroke().catch((err) => toast(`Mask update failed: ${(err as Error).message}`, 'error'));
      if (drag?.kind === 'draw') {
        const l = editor.design.layers.find((x) => x.id === (drag as { id: string }).id);
        if (l && l.type === 'shape' && l.width < 4 && l.height < 4) {
          editor.updateLayer(l.id, { width: 320, height: 200 } as Partial<Layer>, drag.key);
        }
        editor.setUI({ tool: 'move' });
      }
      drag = null;
      guides = {};
      editor.seal();
      schedule();
    };

    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const s = local(e), ui = editor.ui;
      if (e.ctrlKey || e.metaKey) {
        const zoom = Math.max(0.02, Math.min(32, ui.zoom * Math.exp(-e.deltaY * 0.0015)));
        const p = toDoc(s.x, s.y);
        editor.setUI({ zoom, panX: s.x - p.x * zoom, panY: s.y - p.y * zoom });
      } else {
        editor.setUI({ panX: ui.panX - (e.shiftKey ? e.deltaY : e.deltaX), panY: ui.panY - (e.shiftKey ? 0 : e.deltaY) });
      }
    };

    const dbl = (e: MouseEvent) => {
      const s = local(e), p = toDoc(s.x, s.y);
      const l = layerAt(p.x, p.y);
      if (l?.type === 'text') { editor.setUI({ selection: l.id }); window.dispatchEvent(new CustomEvent('arctix:edit-text')); }
    };

    const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    const keyDown = (e: KeyboardEvent) => { if (e.code === 'Space' && !typing(e.target)) { space = true; el.style.cursor = 'grab'; e.preventDefault(); } };
    const keyUp = (e: KeyboardEvent) => { if (e.code === 'Space') { space = false; el.style.cursor = 'default'; } };
    const zoomTo = (e: Event) => {
      const z = (e as CustomEvent<number | 'fit'>).detail;
      if (z === 'fit') return fit();
      const c = toDoc(size.w / 2, size.h / 2), zoom = Math.max(0.02, Math.min(32, z));
      editor.setUI({ zoom, panX: size.w / 2 - c.x * zoom, panY: size.h / 2 - c.y * zoom });
    };

    const ac = new AbortController();
    const opt = { signal: ac.signal };
    el.addEventListener('pointerdown', down, opt);
    el.addEventListener('pointermove', move, opt);
    el.addEventListener('pointerup', up, opt);
    el.addEventListener('pointercancel', up, opt);
    el.addEventListener('wheel', wheel, { passive: false, signal: ac.signal });
    el.addEventListener('dblclick', dbl, opt);
    el.addEventListener('pointerleave', () => { pointer = null; if (!drag && hover) hover = null; schedule(); }, opt);
    window.addEventListener('keydown', keyDown, opt);
    window.addEventListener('keyup', keyUp, opt);
    window.addEventListener('arctix:zoom', zoomTo, opt);
    return () => {
      ac.abort();
      ro.disconnect(); themeObserver.disconnect(); unsubEditor(); unsubAssets(); unsubBrush();
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div className="viewport" ref={wrap}>
      <canvas ref={canvas} aria-label="Design canvas" />
    </div>
  );
}
