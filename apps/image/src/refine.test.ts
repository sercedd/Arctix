import { describe, expect, it } from 'vitest';
import { boxBlur, decontaminate, guidedFilter, refineAlpha, shiftEdge } from './refine';

// A w×1 row: 1 for x < edge, else 0.
const step = (w: number, edge: number) => Float32Array.from({ length: w }, (_, x) => (x < edge ? 1 : 0));

describe('mask refinement', () => {
  it('box blur keeps constants (border windows are clipped) and matches a brute-force mean', () => {
    const w = 7, h = 5;
    expect([...boxBlur(new Float32Array(w * h).fill(0.4), w, h, 3)].every((v) => Math.abs(v - 0.4) < 1e-6)).toBe(true);
    const src = Float32Array.from({ length: w * h }, (_, i) => (i * 37) % 11);
    const out = boxBlur(src, w, h, 2);
    const at = (x: number, y: number) => {
      let s = 0, n = 0;
      for (let j = Math.max(0, y - 2); j <= Math.min(h - 1, y + 2); j++) for (let i = Math.max(0, x - 2); i <= Math.min(w - 1, x + 2); i++) { s += src[j * w + i]; n++; }
      return s / n;
    };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) expect(out[y * w + x]).toBeCloseTo(at(x, y), 4);
  });

  it('shift edge grows and shrinks a hard edge by whole pixels', () => {
    const a = step(20, 10);
    expect(shiftEdge(a, 20, 1, 3).indexOf(0)).toBe(13);
    expect(shiftEdge(a, 20, 1, -4).indexOf(0)).toBe(6);
    expect([...shiftEdge(a, 20, 1, 0)]).toEqual([...a]);
  });

  it('guided filter snaps a misplaced mask edge onto the edge in the guide', () => {
    // The guide's subject ends at x = 30; the coarse mask ends 3 px early, at x = 27.
    const guide = Float32Array.from(step(60, 30), (v) => 0.2 + 0.6 * v);
    const q = guidedFilter(guide, step(60, 27), 60, 1, 6);
    expect(q[5]).toBeGreaterThan(0.99);  // inside stays solid
    expect(q[55]).toBeLessThan(0.01);    // background stays clear
    expect(q[28]).toBeGreaterThan(0.4);  // the missed strip is partly recovered
    // The cut now sits on the guide's edge: a sharp drop between 29 and 30.
    expect(q[29] - q[30]).toBeGreaterThan(0.4);
  });

  it('refineAlpha with nothing set returns the mask unchanged', () => {
    const a = step(10, 5);
    expect([...refineAlpha(a, null, 10, 1, { edge: 0, feather: 0, shift: 0 })]).toEqual([...a]);
  });

  it('decontaminate pulls edge colour toward the nearby foreground colour', () => {
    // Red subject (x < 5), half-transparent edge pixel at 5 that is contaminated with blue.
    const w = 10, a = Float32Array.from({ length: w }, (_, x) => (x < 5 ? 1 : x === 5 ? 0.5 : 0));
    const rgba = new Uint8ClampedArray(w * 4);
    for (let x = 0; x < w; x++) rgba.set(x < 5 ? [255, 0, 0, 255] : [128, 0, 128, 255], x * 4);
    const fix = decontaminate(rgba, a, w, 1, 3);
    expect([...fix.slice(20, 24)]).toEqual([255, 0, 0, 255]); // edge pixel: replaced fully with red
    expect(fix[3]).toBe(0);                                    // opaque pixels: untouched
  });
});
