/**
 * Cut-out refinement on a mask's alpha, as plain arrays so it runs anywhere and is testable.
 * Everything works at mask resolution (at most 2048 px a side); the renderer stretches the result.
 */

type F32 = Float32Array<ArrayBuffer>;

/** Mean over a (2r+1)² window. Windows are clipped at the borders, so a constant stays constant. */
export function boxBlur(src: Float32Array, w: number, h: number, r: number): F32 {
  if (r < 1) return src.slice();
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  pass(src, tmp, w, h, 1, w, r);
  pass(tmp, out, h, w, w, 1, r);
  return out;
}

// One 1-D running-sum pass over `lines` lines of length `len`; `step` walks along a line, `stride` between lines.
function pass(src: Float32Array, dst: Float32Array, len: number, lines: number, step: number, stride: number, r: number) {
  for (let l = 0; l < lines; l++) {
    const o = l * stride;
    let sum = 0;
    for (let i = 0; i < Math.min(r, len); i++) sum += src[o + i * step];
    for (let i = 0; i < len; i++) {
      if (i + r < len) sum += src[o + (i + r) * step];
      if (i - r - 1 >= 0) sum -= src[o + (i - r - 1) * step];
      dst[o + i * step] = sum / (Math.min(len - 1, i + r) - Math.max(0, i - r) + 1);
    }
  }
}

/** Three box passes approximate a Gaussian with sigma ≈ r. */
export function feather(a: Float32Array, w: number, h: number, r: number): F32 {
  const b = Math.max(1, Math.round(r / 1.7));
  return boxBlur(boxBlur(boxBlur(a, w, h, b), w, h, b), w, h, b);
}

/** Grows (r > 0) or shrinks (r < 0) the mask by |r| pixels with a max/min filter. */
// ponytail: square structuring element, so corners grow square; use alternating square/diamond passes if that shows.
export function shiftEdge(a: Float32Array, w: number, h: number, r: number): F32 {
  r = Math.round(r);
  if (r === 0) return a.slice();
  const grow = r > 0, k = Math.abs(r);
  const tmp = new Float32Array(a.length), out = new Float32Array(a.length);
  extreme(a, tmp, w, h, 1, w, k, grow);
  extreme(tmp, out, h, w, w, 1, k, grow);
  return out;
}

// Sliding-window max (or min) with a monotonic deque: O(n) whatever the radius.
function extreme(src: Float32Array, dst: Float32Array, len: number, lines: number, step: number, stride: number, r: number, max: boolean) {
  const q = new Int32Array(len);
  const better = (x: number, y: number) => (max ? x >= y : x <= y);
  for (let l = 0; l < lines; l++) {
    const o = l * stride;
    let head = 0, tail = 0, next = 0;
    for (let i = 0; i < len; i++) {
      for (; next <= Math.min(len - 1, i + r); next++) {
        const v = src[o + next * step];
        while (tail > head && better(v, src[o + q[tail - 1] * step])) tail--;
        q[tail++] = next;
      }
      while (q[head] < i - r) head++;
      dst[o + i * step] = src[o + q[head] * step];
    }
  }
}

/**
 * Guided filter (He, Sun & Tang 2010): smooths the mask but makes its edges follow edges in the
 * guide image, which recovers hair and fur that a coarse matte misses. Guide and mask are 0–1.
 */
// ponytail: greyscale guide; the colour version separates subjects from backgrounds of equal brightness, at ~3× the cost.
export function guidedFilter(guide: Float32Array, p: Float32Array, w: number, h: number, r: number, eps = 1e-3): F32 {
  const n = p.length;
  const ip = new Float32Array(n), ii = new Float32Array(n);
  for (let i = 0; i < n; i++) { ip[i] = guide[i] * p[i]; ii[i] = guide[i] * guide[i]; }
  const mI = boxBlur(guide, w, h, r), mP = boxBlur(p, w, h, r), mIP = boxBlur(ip, w, h, r), mII = boxBlur(ii, w, h, r);
  const a = mIP, b = mII; // reuse buffers
  for (let i = 0; i < n; i++) {
    const ai = (mIP[i] - mI[i] * mP[i]) / (mII[i] - mI[i] * mI[i] + eps);
    a[i] = ai;
    b[i] = mP[i] - ai * mI[i];
  }
  const mA = boxBlur(a, w, h, r), mB = boxBlur(b, w, h, r);
  for (let i = 0; i < n; i++) mA[i] = Math.min(1, Math.max(0, mA[i] * guide[i] + mB[i]));
  return mA;
}

/**
 * Edge colour decontamination. Semi-transparent edge pixels still carry some of the old background
 * colour; this estimates the foreground colour nearby (from almost-opaque pixels) and returns an RGBA
 * "fix" layer: drawn over the image with source-atop it replaces edge colour by that estimate, fully
 * at 50% alpha and below, fading out to none at full opacity. Where little foreground is nearby the
 * estimate is unreliable, so the fix fades out there too instead of stopping at a hard border.
 */
export function decontaminate(rgba: Uint8ClampedArray, a: Float32Array, w: number, h: number, r: number): Uint8ClampedArray<ArrayBuffer> {
  const n = a.length;
  const wt = new Float32Array(n), ch = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i++) {
    const s = a[i] ** 8;
    wt[i] = s;
    for (let c = 0; c < 3; c++) ch[c][i] = rgba[i * 4 + c] * s;
  }
  // Two box passes give a smooth (tent-shaped) estimate instead of a blocky one.
  const smooth = (x: Float32Array) => boxBlur(boxBlur(x, w, h, r), w, h, r);
  const mW = smooth(wt), m = ch.map(smooth);
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    if (mW[i] < 1e-4) continue; // no foreground nearby: leave the pixel alone
    for (let c = 0; c < 3; c++) out[i * 4 + c] = m[c][i] / mW[i];
    out[i * 4 + 3] = Math.min(1, 2 * (1 - a[i])) * Math.min(1, mW[i] / 0.15) * 255;
  }
  return out;
}

export interface RefineParams {
  /** Edge-aware refine radius (guided filter), in mask pixels. */
  edge: number;
  /** Softening radius, in mask pixels. */
  feather: number;
  /** Grow (+) or shrink (−) in mask pixels. */
  shift: number;
}

/** Runs the alpha steps in the same order as common "refine edge" tools: follow edges, soften, then shift. */
export function refineAlpha(a: F32, rgba: Uint8ClampedArray | null, w: number, h: number, p: RefineParams): F32 {
  if (p.edge >= 1 && rgba) {
    const g = new Float32Array(a.length);
    for (let i = 0; i < g.length; i++) g[i] = (0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2]) / 255;
    a = guidedFilter(g, a, w, h, Math.round(p.edge));
  }
  if (p.feather >= 0.5) a = feather(a, w, h, p.feather);
  if (Math.abs(p.shift) >= 0.5) a = shiftEdge(a, w, h, p.shift);
  return a;
}
