import type { ParamValue } from './model';

/**
 * Non-destructive layer effects. Each effect takes the layer's rendered pixels
 * (a document-sized canvas) and returns new pixels; a layer's effects run top
 * to bottom, so a Drop Shadow listed after a Stroke shadows the outlined shape.
 * Parameters are in document pixels and multiplied by the render scale `s`.
 */

export type ParamDef = { key: string; label: string } & (
  | { kind: 'number'; min: number; max: number; step: number; default: number; unit?: string }
  | { kind: 'color'; default: string }
  | { kind: 'bool'; default: boolean }
  | { kind: 'select'; options: { value: string; label: string }[]; default: string }
);

type P = Record<string, ParamValue>;
type Canvas = HTMLCanvasElement;

export interface EffectDef {
  type: string;
  name: string;
  category: 'Shadows & Glows' | 'Stroke & 3D' | 'Color' | 'Blur' | 'Stylize';
  tags: string[];
  description: string;
  params: ParamDef[];
  apply(src: Canvas, p: P, s: number): Canvas;
}

// ---------- Pixel helpers ----------

export function blank(w: number, h: number): Canvas {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}
const like = (c: Canvas) => blank(c.width, c.height);
export const ctx2d = (c: Canvas) => c.getContext('2d')!;

/** Canvas colour from #rrggbbaa. */
export function css(hex8: string): string {
  const n = parseInt(hex8.slice(1, 7), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${parseInt(hex8.slice(7, 9) || 'ff', 16) / 255})`;
}

/** The layer's alpha shape filled with one colour. */
function silhouette(src: Canvas, color: string): Canvas {
  const c = like(src), g = ctx2d(c);
  g.drawImage(src, 0, 0);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = css(color);
  g.fillRect(0, 0, c.width, c.height);
  return c;
}

/**
 * Grows a shape by r pixels by stamping it around concentric rings.
 * ponytail: O(r) stamps per ring; switch to a GPU distance field if strokes over ~150px get slow.
 */
function dilate(sil: Canvas, r: number): Canvas {
  if (r < 0.5) return sil;
  const c = like(sil), g = ctx2d(c);
  g.drawImage(sil, 0, 0);
  const rings = Math.max(1, Math.ceil(r / 6));
  for (let k = 1; k <= rings; k++) {
    const rr = (r * k) / rings;
    const steps = Math.min(96, Math.max(8, Math.ceil((2 * Math.PI * rr) / 1.5)));
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      g.drawImage(sil, Math.cos(a) * rr, Math.sin(a) * rr);
    }
  }
  return c;
}

function blurred(src: Canvas, radius: number): Canvas {
  if (radius < 0.25) return src;
  const c = like(src), g = ctx2d(c);
  g.filter = `blur(${radius}px)`;
  g.drawImage(src, 0, 0);
  return c;
}

/** Draws `under` (with alpha) beneath `src`. */
function behind(src: Canvas, under: Canvas, alpha: number, times = 1): Canvas {
  const c = like(src), g = ctx2d(c);
  g.globalAlpha = alpha;
  for (let i = 0; i < times; i++) g.drawImage(under, 0, 0);
  g.globalAlpha = 1;
  g.drawImage(src, 0, 0);
  return c;
}

let noiseTile: Canvas | null = null;
function noise(): Canvas {
  if (noiseTile) return noiseTile;
  const c = blank(256, 256), g = ctx2d(c), img = g.createImageData(256, 256);
  let seed = 1234567;
  for (let i = 0; i < img.data.length; i += 4) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    const v = seed >>> 24;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return (noiseTile = c);
}

const n = (p: P, k: string) => p[k] as number;
const col = (p: P, k: string) => p[k] as string;
const rad = (deg: number) => (deg * Math.PI) / 180;

// ---------- Parameter shorthands ----------

const color = (key: string, label: string, def: string): ParamDef => ({ key, label, kind: 'color', default: def });
const num = (key: string, label: string, min: number, max: number, def: number, step = 1, unit?: string): ParamDef =>
  ({ key, label, kind: 'number', min, max, step, default: def, unit });
const opacity = (def = 1) => num('opacity', 'Opacity', 0, 1, def, 0.01);
const angle = (def: number) => num('angle', 'Angle', -180, 180, def, 1, '°');

// ---------- Effects ----------

const list: EffectDef[] = [
  {
    type: 'dropShadow', name: 'Drop Shadow', category: 'Shadows & Glows', tags: ['shadow', 'depth', 'separation'],
    description: 'Casts a soft shadow away from the light angle. Separates subjects and text from busy backgrounds.',
    params: [color('color', 'Color', '#000000ff'), opacity(0.75), angle(120), num('distance', 'Distance', 0, 300, 12, 1, 'px'),
      num('size', 'Size', 0, 250, 18, 1, 'px'), num('spread', 'Spread', 0, 100, 0, 1, 'px')],
    apply(src, p, s) {
      const sh = blurred(dilate(silhouette(src, col(p, 'color')), n(p, 'spread') * s), (n(p, 'size') * s) / 2);
      const d = n(p, 'distance') * s, a = rad(n(p, 'angle'));
      const c = like(src), g = ctx2d(c);
      g.globalAlpha = n(p, 'opacity');
      g.drawImage(sh, -Math.cos(a) * d, Math.sin(a) * d);
      g.globalAlpha = 1;
      g.drawImage(src, 0, 0);
      return c;
    },
  },
  {
    type: 'outerGlow', name: 'Outer Glow', category: 'Shadows & Glows', tags: ['glow', 'neon', 'light', 'halo'],
    description: 'A coloured halo around the layer. Raise intensity for a hot neon look.',
    params: [color('color', 'Color', '#ffd400ff'), opacity(0.9), num('size', 'Size', 0, 250, 28, 1, 'px'),
      num('spread', 'Spread', 0, 100, 2, 1, 'px'), num('intensity', 'Intensity', 1, 5, 2, 1)],
    apply(src, p, s) {
      const glow = blurred(dilate(silhouette(src, col(p, 'color')), n(p, 'spread') * s), (n(p, 'size') * s) / 2);
      return behind(src, glow, n(p, 'opacity'), n(p, 'intensity'));
    },
  },
  {
    type: 'innerGlow', name: 'Inner Glow', category: 'Shadows & Glows', tags: ['glow', 'rim', 'light'],
    description: 'Light bleeding inward from the edges of the layer.',
    params: [color('color', 'Color', '#ffffffff'), opacity(0.8), num('size', 'Size', 0, 200, 20, 1, 'px')],
    apply(src, p, s) {
      const inv = like(src), gi = ctx2d(inv);
      gi.fillStyle = css(col(p, 'color'));
      gi.fillRect(0, 0, inv.width, inv.height);
      gi.globalCompositeOperation = 'destination-out';
      gi.drawImage(src, 0, 0);
      const glow = blurred(inv, (n(p, 'size') * s) / 2);
      const c = like(src), g = ctx2d(c);
      g.drawImage(src, 0, 0);
      g.globalCompositeOperation = 'source-atop';
      g.globalAlpha = n(p, 'opacity');
      g.drawImage(glow, 0, 0);
      return c;
    },
  },
  {
    type: 'stroke', name: 'Stroke', category: 'Stroke & 3D', tags: ['outline', 'border', 'sticker', 'cutout'],
    description: 'An outline outside the layer\'s shape. Works on text and on cut-out subjects.',
    params: [color('color', 'Color', '#000000ff'), num('width', 'Width', 0, 150, 10, 1, 'px'), opacity(1)],
    apply(src, p, s) {
      return behind(src, dilate(silhouette(src, col(p, 'color')), n(p, 'width') * s), n(p, 'opacity'));
    },
  },
  {
    type: 'extrude', name: 'Extrude', category: 'Stroke & 3D', tags: ['3d', 'depth', 'block', 'long shadow', 'text'],
    description: 'Solid 3D depth: stacks copies of the shape along an angle. Classic bold thumbnail titles.',
    params: [color('color', 'Color', '#7a1d00ff'), num('depth', 'Depth', 0, 200, 18, 1, 'px'), angle(-60), opacity(1)],
    apply(src, p, s) {
      const sil = silhouette(src, col(p, 'color'));
      const depth = n(p, 'depth') * s, a = rad(n(p, 'angle'));
      const c = like(src), g = ctx2d(c);
      g.globalAlpha = n(p, 'opacity');
      for (let i = Math.ceil(depth); i >= 1; i--) g.drawImage(sil, -Math.cos(a) * i, Math.sin(a) * i);
      g.globalAlpha = 1;
      g.drawImage(src, 0, 0);
      return c;
    },
  },
  {
    type: 'adjust', name: 'Color Adjust', category: 'Color', tags: ['brightness', 'contrast', 'saturation', 'hue', 'grade', 'correction'],
    description: 'Brightness, contrast, saturation and hue for this layer only.',
    params: [num('brightness', 'Brightness', 0, 300, 100, 1, '%'), num('contrast', 'Contrast', 0, 300, 100, 1, '%'),
      num('saturation', 'Saturation', 0, 300, 100, 1, '%'), num('hue', 'Hue', -180, 180, 0, 1, '°')],
    apply(src, p) {
      const c = like(src), g = ctx2d(c);
      g.filter = `brightness(${n(p, 'brightness')}%) contrast(${n(p, 'contrast')}%) saturate(${n(p, 'saturation')}%) hue-rotate(${n(p, 'hue')}deg)`;
      g.drawImage(src, 0, 0);
      return c;
    },
  },
  {
    type: 'colorOverlay', name: 'Color Overlay', category: 'Color', tags: ['tint', 'fill', 'recolor', 'silhouette'],
    description: 'Tints the layer with a colour. At full opacity it becomes a flat silhouette.',
    params: [color('color', 'Color', '#ff2d55ff'), opacity(0.6)],
    apply(src, p) {
      const c = like(src), g = ctx2d(c);
      g.drawImage(src, 0, 0);
      g.globalCompositeOperation = 'source-atop';
      g.globalAlpha = n(p, 'opacity');
      g.fillStyle = css(col(p, 'color'));
      g.fillRect(0, 0, c.width, c.height);
      return c;
    },
  },
  {
    type: 'gaussianBlur', name: 'Gaussian Blur', category: 'Blur', tags: ['blur', 'soft', 'depth of field', 'background'],
    description: 'Softens the layer. Blur the background to fake shallow depth of field.',
    params: [num('radius', 'Radius', 0, 200, 8, 0.5, 'px')],
    apply(src, p, s) {
      return blurred(src, n(p, 'radius') * s);
    },
  },
  {
    type: 'motionBlur', name: 'Directional Blur', category: 'Blur', tags: ['motion', 'speed', 'streak', 'action'],
    description: 'Streaks the layer along an angle to suggest speed.',
    params: [angle(0), num('distance', 'Distance', 0, 300, 40, 1, 'px')],
    apply(src, p, s) {
      const d = n(p, 'distance') * s;
      if (d < 1) return src;
      const a = rad(n(p, 'angle')), samples = Math.min(48, Math.max(4, Math.ceil(d / 2)));
      const c = like(src), g = ctx2d(c);
      // ponytail: running-average via globalAlpha, approximate where alpha varies; accumulate in WebGL if banding shows.
      for (let i = 0; i < samples; i++) {
        const t = i / (samples - 1) - 0.5;
        g.globalAlpha = 1 / (i + 1);
        g.drawImage(src, Math.cos(a) * d * t, -Math.sin(a) * d * t);
      }
      return c;
    },
  },
  {
    type: 'rgbSplit', name: 'RGB Split', category: 'Stylize', tags: ['chromatic aberration', 'glitch', 'gaming', 'vhs'],
    description: 'Offsets the red and blue channels for a chromatic-aberration or glitch look.',
    params: [num('amount', 'Amount', 0, 60, 6, 0.5, 'px'), angle(0)],
    apply(src, p, s) {
      const d = n(p, 'amount') * s;
      if (d < 0.25) return src;
      const a = rad(n(p, 'angle')), dx = Math.cos(a) * d, dy = -Math.sin(a) * d;
      const channel = (fill: string) => {
        const ch = like(src), g = ctx2d(ch);
        g.drawImage(src, 0, 0);
        g.globalCompositeOperation = 'multiply';
        g.fillStyle = fill;
        g.fillRect(0, 0, ch.width, ch.height);
        g.globalCompositeOperation = 'destination-in';
        g.drawImage(src, 0, 0);
        return ch;
      };
      const c = like(src), g = ctx2d(c);
      g.globalCompositeOperation = 'lighter';
      g.drawImage(channel('#ff0000'), dx, dy);
      g.drawImage(channel('#00ff00'), 0, 0);
      g.drawImage(channel('#0000ff'), -dx, -dy);
      return c;
    },
  },
  {
    type: 'grain', name: 'Film Grain', category: 'Stylize', tags: ['noise', 'film', 'texture', 'grit'],
    description: 'Overlays fine monochrome noise. Glues composited elements together.',
    params: [num('amount', 'Amount', 0, 1, 0.25, 0.01), num('size', 'Size', 1, 6, 1, 0.5, 'px')],
    apply(src, p, s) {
      const tmp = like(src), gt = ctx2d(tmp), k = n(p, 'size') * s;
      gt.scale(k, k);
      gt.fillStyle = gt.createPattern(noise(), 'repeat')!;
      gt.fillRect(0, 0, tmp.width / k, tmp.height / k);
      gt.setTransform(1, 0, 0, 1, 0, 0);
      gt.globalCompositeOperation = 'destination-in';
      gt.drawImage(src, 0, 0);
      const c = like(src), g = ctx2d(c);
      g.drawImage(src, 0, 0);
      g.globalCompositeOperation = 'overlay';
      g.globalAlpha = n(p, 'amount');
      g.drawImage(tmp, 0, 0);
      return c;
    },
  },
];

export const EFFECTS: Record<string, EffectDef> = Object.fromEntries(list.map((e) => [e.type, e]));
export const EFFECT_LIST = list;

export function defaultParams(type: string): Record<string, ParamValue> {
  return Object.fromEntries((EFFECTS[type]?.params ?? []).map((p) => [p.key, p.default]));
}
