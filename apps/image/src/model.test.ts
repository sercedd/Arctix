import { describe, expect, it } from 'vitest';
import { apply, hitBox, imageAssetIds, invert, layerMatrix, makeEffect, makeText, newProject, parseProject, withAlpha, alphaOf } from './model';
import { EFFECT_LIST } from './effects';
import { BUILT_IN_STYLES, TEMPLATES } from './presets';

describe('parseProject', () => {
  it('accepts a project it produced', () => {
    const p = newProject();
    p.designs[0].layers.push({ ...makeText(10, 20), effects: [makeEffect('stroke')] });
    const { project, warnings } = parseProject(JSON.parse(JSON.stringify(p)));
    expect(warnings).toEqual([]);
    expect(project).toEqual(p);
  });

  it('keeps valid image masks, drops malformed ones, and lists mask assets for saving', () => {
    const img = (mask: unknown) => ({ type: 'image', assetId: 'img1', width: 10, height: 10, mask });
    const { project } = parseProject({ designs: [{ layers: [img({ assetId: 'mask1', enabled: false }), img({ assetId: '../evil' }), img('x')] }] });
    const [a, b, c] = project.designs[0].layers;
    expect(a.type === 'image' && a.mask).toEqual({ assetId: 'mask1', enabled: false });
    expect(b.type === 'image' && b.mask).toBeUndefined();
    expect(c.type === 'image' && c.mask).toBeUndefined();
    expect([...imageAssetIds(project)].sort()).toEqual(['img1', 'mask1']);
  });

  it('keeps mask refinement, clamps it, and drops zero or invalid values', () => {
    const img = (mask: unknown) => ({ type: 'image', assetId: 'img1', width: 10, height: 10, mask });
    const { project } = parseProject({ designs: [{ layers: [
      img({ assetId: 'm', enabled: true, edge: 8, feather: 2.5, shift: -3, decontaminate: true }),
      img({ assetId: 'm', enabled: true, edge: 999, feather: 0, shift: 'x', decontaminate: 'yes' }),
    ] }] });
    const [a, b] = project.designs[0].layers;
    expect(a.type === 'image' && a.mask).toEqual({ assetId: 'm', enabled: true, edge: 8, feather: 2.5, shift: -3, decontaminate: true });
    expect(b.type === 'image' && b.mask).toEqual({ assetId: 'm', enabled: true, edge: 40 });
  });

  it('rejects input without designs', () => {
    expect(() => parseProject(null)).toThrow();
    expect(() => parseProject({ designs: [] })).toThrow();
  });

  it('repairs bad values, clamps ranges and drops unknown things with warnings', () => {
    const { project, warnings } = parseProject({
      designs: [{
        width: 99999, height: 'x', background: 'red',
        layers: [
          { type: 'text', opacity: 7, blend: 'nope', text: 5, effects: [{ type: 'stroke', params: { width: -5, color: '#zz' } }, { type: 'warp9000' }] },
          { type: 'image' },
          { type: 'hologram' },
          'garbage',
        ],
      }],
      active: 'missing',
    });
    const d = project.designs[0];
    expect(d.width).toBe(8192);
    expect(d.height).toBe(720);
    expect(d.background).toBe('#000000ff');
    expect(d.layers).toHaveLength(1);
    const t = d.layers[0];
    expect(t.opacity).toBe(1);
    expect(t.blend).toBe('source-over');
    expect(t.type === 'text' && t.text).toBe('');
    expect(t.effects).toHaveLength(1);
    expect(t.effects[0].params).toMatchObject({ width: 0, color: '#000000ff' });
    expect(project.active).toBe(d.id);
    expect(warnings).toHaveLength(3);
  });
});

describe('geometry', () => {
  it('invert undoes the layer matrix', () => {
    const m = layerMatrix({ x: 100, y: 50, rotation: 33, scaleX: 2, scaleY: -0.5 });
    const p = apply(m, 7, -3);
    const back = apply(invert(m), p.x, p.y);
    expect(back.x).toBeCloseTo(7);
    expect(back.y).toBeCloseTo(-3);
  });

  it('hit-tests rotated, scaled boxes', () => {
    const l = { x: 100, y: 100, rotation: 90, scaleX: 2, scaleY: 1 };
    // A 100×10 box scaled 2× along x then rotated 90° spans y 0..200 and x 95..105.
    expect(hitBox(l as never, 100, 10, 100, 190)).toBe(true);
    expect(hitBox(l as never, 100, 10, 150, 100)).toBe(false);
  });
});

describe('content', () => {
  it('colour alpha helpers round-trip', () => {
    expect(withAlpha('#ff0000ff', 0.5)).toBe('#ff000080');
    expect(alphaOf('#ff000080')).toBeCloseTo(0.5, 2);
  });

  it('every preset and template references real effects with valid params', () => {
    const types = new Set(EFFECT_LIST.map((e) => e.type));
    for (const s of BUILT_IN_STYLES) for (const e of s.effects) {
      expect(types.has(e.type)).toBe(true);
      const def = EFFECT_LIST.find((d) => d.type === e.type)!;
      for (const k of Object.keys(e.params)) expect(def.params.some((p) => p.key === k)).toBe(true);
    }
    for (const t of TEMPLATES) {
      const d = t.make(1280, 720);
      const { warnings } = parseProject({ designs: [d], active: d.id });
      expect(warnings).toEqual([]);
    }
  });
});
