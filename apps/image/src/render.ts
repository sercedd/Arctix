import { assets } from './assets';
import { EFFECTS, blank, css, ctx2d } from './effects';
import { liveMask } from './maskbrush';
import { layerMatrix, type Design, type Effect, type ImageLayer, type Layer, type Paint, type TextLayer } from './model';

/** Renders designs with Canvas 2D. Each layer is rasterised in document space, run through its effects, then composited. */

const measureCtx = ctx2d(blank(1, 1));
const requested = new Set<string>();

export const fontString = (l: TextLayer) => `${l.italic ? 'italic ' : ''}${l.weight} ${l.size}px "${l.font}"`;

/** Canvas text does not trigger font downloads, so request the face and re-render once it arrives. */
function ensureFont(font: string) {
  if (requested.has(font)) return;
  requested.add(font);
  document.fonts.load(font).then((faces) => { if (faces.length) assets.bump(); }, () => {});
}

export function textLayout(l: TextLayer) {
  const font = fontString(l);
  ensureFont(font);
  measureCtx.font = font;
  measureCtx.letterSpacing = `${l.letterSpacing}px`;
  const lines = (l.uppercase ? l.text.toUpperCase() : l.text).split('\n');
  const lineH = l.size * l.lineHeight;
  const w = Math.max(1, ...lines.map((t) => measureCtx.measureText(t).width));
  return { font, lines, lineH, w, h: Math.max(lineH, lines.length * lineH) };
}

export function layerSize(l: Layer): { w: number; h: number } {
  if (l.type === 'text') {
    const t = textLayout(l);
    return { w: t.w, h: t.h };
  }
  return { w: l.width, h: l.height };
}

function paintStyle(g: CanvasRenderingContext2D, p: Paint, w: number, h: number): string | CanvasGradient {
  if (p.kind === 'solid') return css(p.color);
  let grad: CanvasGradient;
  if (p.kind === 'linear') {
    const a = (p.angle * Math.PI) / 180, dx = Math.cos(a), dy = -Math.sin(a);
    const half = Math.abs((w / 2) * dx) + Math.abs((h / 2) * dy);
    grad = g.createLinearGradient(-dx * half, -dy * half, dx * half, dy * half);
  } else {
    grad = g.createRadialGradient(0, 0, 0, 0, 0, Math.hypot(w, h) / 2);
  }
  grad.addColorStop(0, css(p.from));
  grad.addColorStop(1, css(p.to));
  return grad;
}

// Masked versions of source images, keyed by image then mask asset. Images and masks never change once loaded.
const maskedCache = new WeakMap<HTMLImageElement, Map<string, HTMLCanvasElement>>();

/** The layer's source image with its mask applied (the mask's alpha is stretched to the image size). */
function maskedImage(l: ImageLayer): CanvasImageSource | undefined {
  const img = assets.image(l.assetId);
  if (!img || !l.mask?.enabled) return img;
  const mask = assets.image(l.mask.assetId);
  if (!mask) return img;
  let byMask = maskedCache.get(img);
  if (!byMask) maskedCache.set(img, (byMask = new Map()));
  let c = byMask.get(l.mask.assetId);
  if (!c) {
    c = blank(img.naturalWidth, img.naturalHeight);
    const g = ctx2d(c);
    g.drawImage(img, 0, 0);
    g.globalCompositeOperation = 'destination-in';
    g.imageSmoothingQuality = 'high';
    g.drawImage(mask, 0, 0, c.width, c.height);
    byMask.set(l.mask.assetId, c);
  }
  return c;
}

function drawContent(g: CanvasRenderingContext2D, l: Layer) {
  if (l.type === 'image') {
    // While the refine brush is painting, show its working mask instead of the committed one.
    const img = liveMask(l.id)?.masked ?? maskedImage(l);
    if (img) g.drawImage(img, -l.width / 2, -l.height / 2, l.width, l.height);
    else {
      g.fillStyle = 'rgba(255,0,80,0.25)';
      g.fillRect(-l.width / 2, -l.height / 2, l.width, l.height);
    }
  } else if (l.type === 'shape') {
    g.fillStyle = paintStyle(g, l.fill, l.width, l.height);
    g.beginPath();
    if (l.shape === 'ellipse') g.ellipse(0, 0, l.width / 2, l.height / 2, 0, 0, Math.PI * 2);
    else g.roundRect(-l.width / 2, -l.height / 2, l.width, l.height, Math.min(l.radius, l.width / 2, l.height / 2));
    g.fill();
  } else {
    const t = textLayout(l);
    g.font = t.font;
    g.letterSpacing = `${l.letterSpacing}px`;
    g.textBaseline = 'middle';
    g.textAlign = l.align;
    g.fillStyle = paintStyle(g, l.fill, t.w, t.h);
    const x = l.align === 'left' ? -t.w / 2 : l.align === 'right' ? t.w / 2 : 0;
    t.lines.forEach((line, i) => g.fillText(line, x, -t.h / 2 + t.lineH * (i + 0.5)));
  }
}

export function renderLayer(l: Layer, d: Design, s: number, effects: Effect[] = l.effects): HTMLCanvasElement {
  let c = blank(d.width * s, d.height * s);
  const g = ctx2d(c);
  g.scale(s, s);
  g.transform(...layerMatrix(l));
  drawContent(g, l);
  for (const e of effects) {
    const def = EFFECTS[e.type];
    if (e.enabled && def) c = def.apply(c, e.params, s);
  }
  return c;
}

// Layers are immutable, so an unchanged layer object can reuse its last raster.
// ponytail: full-document buffers per layer (~3.7 MB each at 1280×720); crop to layer bounds if projects get large.
const cache = new WeakMap<Layer, { s: number; v: number; lv: number; dw: number; dh: number; effects: Effect[]; canvas: HTMLCanvasElement }>();

export interface RenderOptions {
  scale?: number;
  /** Temporary effect stack for one layer, used for hover previews in the Effects Browser. */
  preview?: { layerId: string; effects: Effect[] } | null;
  hidden?: Set<string>;
}

export function renderDesign(d: Design, opts: RenderOptions = {}): HTMLCanvasElement {
  const s = opts.scale ?? 1;
  const out = blank(d.width * s, d.height * s);
  const g = ctx2d(out);
  g.fillStyle = css(d.background);
  g.fillRect(0, 0, out.width, out.height);
  for (const l of d.layers) {
    if (!l.visible || opts.hidden?.has(l.id)) continue;
    const effects = opts.preview?.layerId === l.id ? opts.preview.effects : l.effects;
    const lv = liveMask(l.id)?.version ?? -1;
    let hit = cache.get(l);
    if (!hit || hit.s !== s || hit.v !== assets.version || hit.lv !== lv || hit.effects !== effects || hit.dw !== d.width || hit.dh !== d.height) {
      hit = { s, v: assets.version, lv, dw: d.width, dh: d.height, effects, canvas: renderLayer(l, d, s, effects) };
      cache.set(l, hit);
    }
    g.globalAlpha = l.opacity;
    g.globalCompositeOperation = l.blend;
    g.drawImage(hit.canvas, 0, 0);
  }
  return out;
}

export function exportBlob(d: Design, scale: number, type: string, quality?: number): Promise<Blob> {
  const c = renderDesign(d, { scale });
  if (type === 'image/jpeg') {
    // JPEG has no alpha: flatten onto the background so transparent areas don't turn black.
    const flat = blank(c.width, c.height), g = ctx2d(flat);
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, flat.width, flat.height);
    g.drawImage(c, 0, 0);
    return toBlob(flat, type, quality);
  }
  return toBlob(c, type, quality);
}

const toBlob = (c: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('The browser could not encode the image.'))), type, quality));
