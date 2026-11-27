import { describe, expect, it } from 'vitest';
import { docToMask } from './maskbrush';
import { makeImage } from './model';

describe('docToMask', () => {
  // A 1000×500 image whose mask is stored at half resolution (500×250).
  const base = makeImage('a', 'img', 1000, 500, 640, 360, 0.5);

  it('maps the layer centre and corners onto the mask', () => {
    expect(docToMask(base, 500, 250, 20, { x: 640, y: 360 })).toMatchObject({ x: 250, y: 125 });
    // Top-left corner of the layer on the document: 640 - 1000*0.5/2, 360 - 500*0.5/2.
    const tl = docToMask(base, 500, 250, 20, { x: 390, y: 235 });
    expect(tl.x).toBeCloseTo(0);
    expect(tl.y).toBeCloseTo(0);
  });

  it('converts brush size through layer scale and mask resolution', () => {
    // 20 doc px diameter at layer scale 0.5 = 40 image px = 20 mask px, so radius 10.
    expect(docToMask(base, 500, 250, 20, { x: 640, y: 360 }).r).toBeCloseTo(10);
  });

  it('follows rotation and horizontal flip', () => {
    const rotated = { ...base, rotation: 90 };
    // After a 90° clockwise turn, a point below the centre lies along the image's +x axis.
    const p = docToMask(rotated, 500, 250, 20, { x: 640, y: 360 + 100 });
    expect(p.x).toBeCloseTo(250 + 100);
    expect(p.y).toBeCloseTo(125);
    const flipped = { ...base, scaleX: -0.5 };
    const f = docToMask(flipped, 500, 250, 20, { x: 640 + 100, y: 360 });
    expect(f.x).toBeCloseTo(250 - 100);
    expect(f.r).toBeCloseTo(10);
  });
});
