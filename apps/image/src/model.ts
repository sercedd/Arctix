import { EFFECTS, defaultParams } from './effects';

/** Arctix Image document model. Plain JSON, updated immutably, so undo can keep snapshots. */

export const BLEND_MODES = [
  'source-over', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn',
  'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity',
] as const;
export type BlendMode = (typeof BLEND_MODES)[number];

export type Paint =
  | { kind: 'solid'; color: string }
  | { kind: 'linear'; from: string; to: string; angle: number }
  | { kind: 'radial'; from: string; to: string };

export type ParamValue = number | string | boolean;

export interface Effect {
  id: string;
  type: string;
  enabled: boolean;
  params: Record<string, ParamValue>;
}

interface LayerBase {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  blend: BlendMode;
  /** Centre of the layer in document pixels. */
  x: number;
  y: number;
  /** Degrees, clockwise. */
  rotation: number;
  scaleX: number;
  scaleY: number;
  effects: Effect[];
}

export interface ImageLayer extends LayerBase {
  type: 'image';
  assetId: string;
  width: number;
  height: number;
  /** Non-destructive alpha mask (an image asset whose alpha is the matte), e.g. from background removal. */
  mask?: LayerMask;
}
/** Refinement fields are applied at render time and left out when zero/false. Distances are in source-image pixels. */
export interface LayerMask {
  assetId: string;
  enabled: boolean;
  /** Edge-aware refine radius: the edge follows detail in the image, e.g. hair. */
  edge?: number;
  feather?: number;
  /** Grow (+) or shrink (−) the cut-out. */
  shift?: number;
  /** Replace leftover background colour in semi-transparent edge pixels. */
  decontaminate?: boolean;
}
export const MASK_LIMITS = { edge: [0, 40], feather: [0, 100], shift: [-50, 50] } as const;

export interface TextLayer extends LayerBase {
  type: 'text';
  text: string;
  font: string;
  weight: number;
  italic: boolean;
  size: number;
  fill: Paint;
  letterSpacing: number;
  lineHeight: number;
  align: 'left' | 'center' | 'right';
  uppercase: boolean;
}
export interface ShapeLayer extends LayerBase { type: 'shape'; shape: 'rect' | 'ellipse'; width: number; height: number; radius: number; fill: Paint }

export type Layer = ImageLayer | TextLayer | ShapeLayer;

export interface Design {
  id: string;
  name: string;
  width: number;
  height: number;
  background: string;
  /** Bottom to top. */
  layers: Layer[];
}

export interface FontRef { family: string; assetId: string }

export interface Project {
  name: string;
  designs: Design[];
  active: string;
  fonts: FontRef[];
}

export const MAX_DIMENSION = 8192;

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

const base = (name: string, x: number, y: number): LayerBase => ({
  id: uid(), name, visible: true, locked: false, opacity: 1, blend: 'source-over',
  x, y, rotation: 0, scaleX: 1, scaleY: 1, effects: [],
});

export const makeText = (x: number, y: number, text = 'YOUR TITLE'): TextLayer => ({
  ...base('Text', x, y), type: 'text', text, font: 'Anton', weight: 400, italic: false, size: 140,
  fill: { kind: 'solid', color: '#ffffffff' }, letterSpacing: 0, lineHeight: 1.05, align: 'center', uppercase: false,
});

export const makeShape = (shape: 'rect' | 'ellipse', x: number, y: number, width = 320, height = 200): ShapeLayer => ({
  ...base(shape === 'rect' ? 'Rectangle' : 'Ellipse', x, y), type: 'shape', shape, width, height, radius: 0,
  fill: { kind: 'solid', color: '#3b82f6ff' },
});

export const makeImage = (assetId: string, name: string, width: number, height: number, x: number, y: number, scale: number): ImageLayer => ({
  ...base(name, x, y), type: 'image', assetId, width, height, scaleX: scale, scaleY: scale,
});

export const makeEffect = (type: string, params?: Record<string, ParamValue>): Effect => ({
  id: uid(), type, enabled: true, params: { ...defaultParams(type), ...params },
});

export const makeDesign = (name: string, width: number, height: number, background = '#101418ff'): Design => ({
  id: uid(), name, width, height, background, layers: [],
});

export function newProject(width = 1280, height = 720): Project {
  const d = makeDesign('Variant A', width, height);
  return { name: 'Untitled', designs: [d], active: d.id, fonts: [] };
}

/** Deep-copies a layer with fresh ids (duplicate, paste, templates). */
export const cloneLayer = <L extends Layer>(l: L): L =>
  ({ ...structuredClone(l), id: uid(), effects: l.effects.map((e) => ({ ...structuredClone(e), id: uid() })) });

export const cloneDesign = (d: Design, name: string): Design => ({ ...structuredClone(d), id: uid(), name, layers: d.layers.map(cloneLayer) });

/** Every image asset the project's layers reference, masks included. */
export const imageAssetIds = (p: Project): Set<string> =>
  new Set(p.designs.flatMap((d) => d.layers.flatMap((l) => (l.type !== 'image' ? [] : l.mask ? [l.assetId, l.mask.assetId] : [l.assetId]))));

// ---------- Validation of untrusted project JSON ----------

export class ProjectError extends Error {}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, def: number, min = -1e6, max = 1e6) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def;
const str = (v: unknown, def: string, maxLen = 10_000) => (typeof v === 'string' ? v.slice(0, maxLen) : def);
const bool = (v: unknown, def: boolean) => (typeof v === 'boolean' ? v : def);
const oneOf = <T extends string>(v: unknown, opts: readonly T[], def: T): T => (opts.includes(v as T) ? (v as T) : def);
const COLOR = /^#[0-9a-f]{8}$/i;
const color = (v: unknown, def: string) => (typeof v === 'string' && COLOR.test(v) ? v.toLowerCase() : def);
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const id = (v: unknown) => (typeof v === 'string' && ID.test(v) ? v : uid());

function paint(v: unknown, def: Paint): Paint {
  if (!isObj(v)) return def;
  if (v.kind === 'linear') return { kind: 'linear', from: color(v.from, '#ffffffff'), to: color(v.to, '#000000ff'), angle: num(v.angle, 90, -360, 360) };
  if (v.kind === 'radial') return { kind: 'radial', from: color(v.from, '#ffffffff'), to: color(v.to, '#000000ff') };
  return { kind: 'solid', color: color(v.color, def.kind === 'solid' ? def.color : '#ffffffff') };
}

function effect(v: unknown, warnings: string[]): Effect | null {
  if (!isObj(v) || typeof v.type !== 'string') return null;
  const def = EFFECTS[v.type];
  if (!def) {
    warnings.push(`Unknown effect "${v.type}" was removed.`);
    return null;
  }
  const raw = isObj(v.params) ? v.params : {};
  const params: Record<string, ParamValue> = {};
  for (const p of def.params) {
    const r = raw[p.key];
    params[p.key] = p.kind === 'number' ? num(r, p.default, p.min, p.max)
      : p.kind === 'color' ? color(r, p.default)
      : p.kind === 'bool' ? bool(r, p.default)
      : oneOf(r, p.options.map((o) => o.value), p.default);
  }
  return { id: id(v.id), type: v.type, enabled: bool(v.enabled, true), params };
}

function layer(v: unknown, warnings: string[]): Layer | null {
  if (!isObj(v)) return null;
  const b: LayerBase = {
    id: id(v.id), name: str(v.name, 'Layer', 200), visible: bool(v.visible, true), locked: bool(v.locked, false),
    opacity: num(v.opacity, 1, 0, 1), blend: oneOf(v.blend, BLEND_MODES, 'source-over'),
    x: num(v.x, 0), y: num(v.y, 0), rotation: num(v.rotation, 0, -3600, 3600),
    scaleX: num(v.scaleX, 1, -100, 100), scaleY: num(v.scaleY, 1, -100, 100),
    effects: Array.isArray(v.effects) ? v.effects.map((e) => effect(e, warnings)).filter((e): e is Effect => e !== null) : [],
  };
  switch (v.type) {
    case 'image': {
      if (typeof v.assetId !== 'string' || !ID.test(v.assetId)) { warnings.push(`Image layer "${b.name}" had no valid image and was removed.`); return null; }
      const img: ImageLayer = { ...b, type: 'image', assetId: v.assetId, width: num(v.width, 1, 1, MAX_DIMENSION * 4), height: num(v.height, 1, 1, MAX_DIMENSION * 4) };
      const m = v.mask;
      if (isObj(m) && typeof m.assetId === 'string' && ID.test(m.assetId)) {
        const mask: LayerMask = { assetId: m.assetId, enabled: bool(m.enabled, true) };
        for (const k of ['edge', 'feather', 'shift'] as const) {
          const v = num(m[k], 0, ...MASK_LIMITS[k]);
          if (v) mask[k] = v;
        }
        if (m.decontaminate === true) mask.decontaminate = true;
        img.mask = mask;
      }
      return img;
    }
    case 'text': {
      const t = makeText(0, 0);
      return {
        ...b, type: 'text', text: str(v.text, ''), font: str(v.font, t.font, 200), weight: num(v.weight, 400, 100, 900),
        italic: bool(v.italic, false), size: num(v.size, t.size, 1, 2000), fill: paint(v.fill, t.fill),
        letterSpacing: num(v.letterSpacing, 0, -200, 1000), lineHeight: num(v.lineHeight, 1.05, 0.3, 5),
        align: oneOf(v.align, ['left', 'center', 'right'] as const, 'center'), uppercase: bool(v.uppercase, false),
      };
    }
    case 'shape':
      return {
        ...b, type: 'shape', shape: oneOf(v.shape, ['rect', 'ellipse'] as const, 'rect'),
        width: num(v.width, 100, 1, MAX_DIMENSION * 4), height: num(v.height, 100, 1, MAX_DIMENSION * 4),
        radius: num(v.radius, 0, 0, MAX_DIMENSION), fill: paint(v.fill, { kind: 'solid', color: '#3b82f6ff' }),
      };
    default:
      warnings.push(`Unknown layer type "${String(v.type)}" was removed.`);
      return null;
  }
}

function design(v: unknown, i: number, warnings: string[]): Design {
  if (!isObj(v)) throw new ProjectError(`Design ${i + 1} is damaged.`);
  return {
    id: id(v.id), name: str(v.name, `Variant ${i + 1}`, 200),
    width: Math.round(num(v.width, 1280, 1, MAX_DIMENSION)), height: Math.round(num(v.height, 720, 1, MAX_DIMENSION)),
    background: color(v.background, '#000000ff'),
    layers: Array.isArray(v.layers) ? v.layers.map((l) => layer(l, warnings)).filter((l): l is Layer => l !== null) : [],
  };
}

/** Validates and normalises project JSON from disk or autosave. Repairs what it can and reports what it dropped. */
export function parseProject(v: unknown): { project: Project; warnings: string[] } {
  const warnings: string[] = [];
  if (!isObj(v) || !Array.isArray(v.designs) || v.designs.length === 0) throw new ProjectError('The project has no designs.');
  const designs = v.designs.map((d, i) => design(d, i, warnings));
  const fonts = Array.isArray(v.fonts)
    ? v.fonts.filter((f): f is Obj => isObj(f) && typeof f.family === 'string' && typeof f.assetId === 'string' && ID.test(f.assetId))
        .map((f) => ({ family: str(f.family, 'Font', 100), assetId: f.assetId as string }))
    : [];
  const active = designs.some((d) => d.id === v.active) ? (v.active as string) : designs[0].id;
  return { project: { name: str(v.name, 'Untitled', 200), designs, active, fonts }, warnings };
}

// ---------- Geometry ----------

/** 2D affine matrix in canvas order [a, b, c, d, e, f]. */
export type Mat = [number, number, number, number, number, number];

export function layerMatrix(l: Pick<LayerBase, 'x' | 'y' | 'rotation' | 'scaleX' | 'scaleY'>): Mat {
  const r = (l.rotation * Math.PI) / 180;
  const cos = Math.cos(r), sin = Math.sin(r);
  return [cos * l.scaleX, sin * l.scaleX, -sin * l.scaleY, cos * l.scaleY, l.x, l.y];
}

export function invert([a, b, c, d, e, f]: Mat): Mat {
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-12) return [1, 0, 0, 1, -e, -f];
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

export const apply = ([a, b, c, d, e, f]: Mat, x: number, y: number) => ({ x: a * x + c * y + e, y: b * x + d * y + f });

/** True when document point (px, py) is inside the layer's w×h box. */
export function hitBox(l: LayerBase, w: number, h: number, px: number, py: number, pad = 0): boolean {
  const p = apply(invert(layerMatrix(l)), px, py);
  const padX = pad / Math.abs(l.scaleX || 1), padY = pad / Math.abs(l.scaleY || 1);
  return Math.abs(p.x) <= w / 2 + padX && Math.abs(p.y) <= h / 2 + padY;
}

// ---------- Colour helpers (#rrggbbaa) ----------

export const hexOf = (c: string) => c.slice(0, 7);
export const alphaOf = (c: string) => parseInt(c.slice(7, 9) || 'ff', 16) / 255;
export const withAlpha = (hex: string, a: number) => hex.slice(0, 7) + Math.round(Math.min(1, Math.max(0, a)) * 255).toString(16).padStart(2, '0');

export const EFFECT_TYPES = Object.keys(EFFECTS);
