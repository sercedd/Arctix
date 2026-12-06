import { assets } from './assets';
import { apply, invert, layerMatrix, type ImageLayer } from './model';
import { editor } from './store';

/**
 * Mask refine brush. Strokes paint into a working canvas at mask resolution and are shown live;
 * when a stroke ends it is encoded to PNG and committed as the layer's new mask asset, so each
 * stroke is one undo step and masks stay immutable, content-addressed assets.
 */

export interface BrushSettings {
  mode: 'erase' | 'restore';
  /** Diameter in document pixels. */
  size: number;
  /** 0 = very soft edge, 1 = hard edge. */
  hardness: number;
  /** Opacity of each dab; low values build up gradually, for hair and soft edges. */
  strength: number;
  /** Tint removed areas red while the brush is active. */
  overlay: boolean;
}

export const BRUSH_LIMITS = { size: [1, 500], hardness: [0, 1], strength: [0.05, 1] } as const;
const MAX_MASK_SIDE = 2048;

let settings: BrushSettings = { mode: 'erase', size: 60, hardness: 0.5, strength: 1, overlay: true };
const listeners = new Set<() => void>();
export const brush = {
  get: () => settings,
  set(patch: Partial<BrushSettings>) {
    settings = { ...settings, ...patch };
    settings.size = Math.min(BRUSH_LIMITS.size[1], Math.max(BRUSH_LIMITS.size[0], Math.round(settings.size)));
    listeners.forEach((f) => f());
  },
  subscribe: (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; },
};

interface Live {
  layerId: string;
  /** Mask asset the working canvas started from (or was last committed as); null for a new mask. */
  assetId: string | null;
  mask: HTMLCanvasElement;
  /** The source image scaled to mask resolution, for fast live previews. */
  small: HTMLCanvasElement;
  /** small × mask, redrawn after each pointer move. */
  masked: HTMLCanvasElement;
  version: number;
  /** True while a stroke is in progress or still being committed; the renderer then shows the working canvas. */
  active: boolean;
  last: { x: number; y: number } | null;
}

let live: Live | null = null;
let pendingCommits = 0;
let commitChain: Promise<void> = Promise.resolve();

const canvas = (w: number, h: number) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};

/** What the renderer should draw for this layer instead of its committed mask, if anything. */
export function liveMask(layerId: string): { masked: HTMLCanvasElement; version: number } | null {
  return live?.active && live.layerId === layerId ? { masked: live.masked, version: live.version } : null;
}

function prepare(l: ImageLayer): Live | null {
  const currentId = l.mask?.assetId ?? null;
  if (live && live.layerId === l.id && (live.active || live.assetId === currentId)) return live;
  const img = assets.image(l.assetId);
  if (!img) return null;
  const maskImg = l.mask ? assets.image(l.mask.assetId) : undefined;
  if (l.mask && !maskImg) return null;
  const k = Math.min(1, MAX_MASK_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const w = maskImg?.naturalWidth ?? Math.max(1, Math.round(img.naturalWidth * k));
  const h = maskImg?.naturalHeight ?? Math.max(1, Math.round(img.naturalHeight * k));
  const mask = canvas(w, h);
  const gm = mask.getContext('2d')!;
  if (maskImg) gm.drawImage(maskImg, 0, 0);
  else { gm.fillStyle = '#fff'; gm.fillRect(0, 0, w, h); } // no mask yet: start fully visible
  const small = canvas(w, h);
  const gs = small.getContext('2d')!;
  gs.imageSmoothingQuality = 'high';
  gs.drawImage(img, 0, 0, w, h);
  live = { layerId: l.id, assetId: currentId, mask, small, masked: canvas(w, h), version: 0, active: false, last: null };
  recompose(live);
  return live;
}

function recompose(lv: Live) {
  const g = lv.masked.getContext('2d')!;
  g.globalCompositeOperation = 'copy';
  g.drawImage(lv.small, 0, 0);
  g.globalCompositeOperation = 'destination-in';
  g.drawImage(lv.mask, 0, 0);
  lv.version++;
}

/**
 * Maps a document point onto mask pixels through the layer's transform (move, scale, rotate, flip),
 * and converts a brush diameter in document pixels to a radius in mask pixels.
 */
export function docToMask(l: ImageLayer, maskW: number, maskH: number, size: number, p: { x: number; y: number }) {
  const q = apply(invert(layerMatrix(l)), p.x, p.y);
  const kx = maskW / l.width, ky = maskH / l.height;
  // ponytail: non-uniform scale gives an elliptical footprint; the brush uses the average (round dab).
  const avgScale = (Math.abs(l.scaleX) + Math.abs(l.scaleY)) / 2 || 1;
  return { x: (q.x + l.width / 2) * kx, y: (q.y + l.height / 2) * ky, r: Math.max(0.5, ((size / 2 / avgScale) * (kx + ky)) / 2) };
}

const toMask = (l: ImageLayer, lv: Live, p: { x: number; y: number }) => docToMask(l, lv.mask.width, lv.mask.height, settings.size, p);

function dab(g: CanvasRenderingContext2D, x: number, y: number, r: number) {
  const inner = r * Math.min(0.98, settings.hardness);
  const grad = g.createRadialGradient(x, y, inner, x, y, r);
  grad.addColorStop(0, `rgba(255,255,255,${settings.strength})`);
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
}

/** Starts a stroke on an image layer. Returns false if the layer's images aren't loaded yet. */
export function beginStroke(l: ImageLayer, p: { x: number; y: number }): boolean {
  const lv = prepare(l);
  if (!lv) return false;
  lv.active = true;
  lv.last = null;
  strokeTo(l, p);
  return true;
}

export function strokeTo(l: ImageLayer, p: { x: number; y: number }) {
  const lv = live;
  if (!lv?.active || lv.layerId !== l.id) return;
  const { x, y, r } = toMask(l, lv, p);
  const g = lv.mask.getContext('2d')!;
  g.globalCompositeOperation = settings.mode === 'erase' ? 'destination-out' : 'source-over';
  const from = lv.last ?? { x, y };
  // Space dabs a quarter of the radius apart so fast strokes stay continuous.
  const step = Math.max(0.5, r * 0.25);
  const n = Math.max(1, Math.ceil(Math.hypot(x - from.x, y - from.y) / step));
  for (let i = lv.last ? 1 : 0; i <= n; i++) dab(g, from.x + ((x - from.x) * i) / n, from.y + ((y - from.y) * i) / n, r);
  lv.last = { x, y };
  recompose(lv);
}

/** Ends the stroke and commits it as one undo step. Commits run in order even if strokes overlap. */
export function endStroke(): Promise<void> {
  const lv = live;
  if (!lv?.active || !lv.last) return commitChain;
  lv.last = null;
  pendingCommits++;
  // Snapshot now: later strokes keep painting into the same working canvas.
  const blob = new Promise<Blob | null>((r) => lv.mask.toBlob(r, 'image/png'));
  commitChain = commitChain.then(async () => {
    try {
      const b = await blob;
      if (!b) throw new Error('Could not encode the mask.');
      const asset = await assets.addImage(new Uint8Array(await b.arrayBuffer()), 'image/png');
      if (editor.design.layers.some((x) => x.id === lv.layerId)) {
        // Keep the layer's refinement settings; only the painted matte changes.
        editor.updateLayer(lv.layerId, (x) => ({ ...x, mask: { ...(x as ImageLayer).mask, assetId: asset.id, enabled: true } }) as ImageLayer);
      }
      lv.assetId = asset.id;
    } finally {
      if (--pendingCommits === 0) lv.active = false;
      assets.bump();
    }
  });
  return commitChain;
}

/** Areas the mask removes, tinted red over the original pixels (a "quick mask" view). Cached per mask version. */
let overlayCache: { key: unknown; version: number; canvas: HTMLCanvasElement } | null = null;
export function removedOverlay(l: ImageLayer): HTMLCanvasElement | null {
  const lvActive = live?.active && live.layerId === l.id ? live : null;
  if (!lvActive && !l.mask) return null;
  const key = lvActive ?? l.mask!.assetId;
  const version = lvActive?.version ?? 0;
  if (overlayCache && overlayCache.key === key && overlayCache.version === version) return overlayCache.canvas;
  const img = assets.image(l.assetId);
  const mask = lvActive?.mask ?? assets.image(l.mask!.assetId);
  if (!img || !mask) return null;
  const w = mask instanceof HTMLImageElement ? mask.naturalWidth : mask.width;
  const h = mask instanceof HTMLImageElement ? mask.naturalHeight : mask.height;
  const c = overlayCache?.canvas.width === w && overlayCache.canvas.height === h ? overlayCache.canvas : canvas(w, h);
  const g = c.getContext('2d')!;
  g.globalCompositeOperation = 'copy';
  g.drawImage(lvActive?.small ?? img, 0, 0, w, h);
  g.globalCompositeOperation = 'destination-out';
  g.drawImage(mask, 0, 0, w, h);
  g.globalCompositeOperation = 'source-atop';
  g.fillStyle = 'rgba(255, 30, 70, 0.55)';
  g.fillRect(0, 0, w, h);
  overlayCache = { key, version, canvas: c };
  return c;
}
