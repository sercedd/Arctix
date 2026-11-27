import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { History } from './history';
import { ArchiveError, hashBytes, readArchive, writeArchive } from './archive';

describe('History', () => {
  it('undoes and redoes', () => {
    const h = new History(0);
    h.push(1); h.push(2);
    expect(h.undo()).toBe(true); expect(h.present).toBe(1);
    expect(h.redo()).toBe(true); expect(h.present).toBe(2);
    expect(h.redo()).toBe(false);
  });

  it('coalesces edits with the same key inside the window', () => {
    const h = new History(0);
    h.push(1, 'drag', 0); h.push(2, 'drag', 100); h.push(3, 'drag', 200);
    h.undo();
    expect(h.present).toBe(0);
  });

  it('does not coalesce across keys, time gaps, or after undo', () => {
    const h = new History(0);
    h.push(1, 'a', 0); h.push(2, 'b', 10); h.push(3, 'b', 5000);
    expect([h.undo(), h.present]).toEqual([true, 2]);
    h.push(4, 'b', 5001);
    h.undo();
    expect(h.present).toBe(2);
  });

  it('a new edit clears redo and the limit drops the oldest step', () => {
    const h = new History(0, 2);
    h.push(1); h.push(2); h.push(3);
    h.undo(); h.undo();
    expect(h.canUndo).toBe(false);
    expect(h.present).toBe(1);
    h.push(9);
    expect(h.canRedo).toBe(false);
  });
});

describe('archive', () => {
  const manifest = (v: number, app = 'image') => strToU8(JSON.stringify({ format: 'arctix-project', version: v, app }));

  it('round-trips project JSON and assets', () => {
    const assets = new Map([['abc123', { bytes: new Uint8Array([1, 2, 3]), mime: 'image/png' }]]);
    const out = readArchive(writeArchive('image', '0.1.0', { hello: 'world' }, assets), 'image');
    expect(out.project).toEqual({ hello: 'world' });
    expect(out.manifest.app).toBe('image');
    expect(out.assets.get('abc123')).toEqual({ bytes: new Uint8Array([1, 2, 3]), mime: 'image/png' });
  });

  it('rejects garbage, wrong apps, newer formats and broken JSON with readable errors', () => {
    expect(() => readArchive(new Uint8Array([1, 2, 3]))).toThrow(ArchiveError);
    expect(() => readArchive(writeArchive('video', '0.1.0', {}, new Map()), 'image')).toThrow(/Arctix video project/);
    expect(() => readArchive(zipSync({ 'manifest.json': manifest(99), 'project.json': strToU8('{}') }))).toThrow(/newer Arctix/);
    expect(() => readArchive(zipSync({ 'manifest.json': manifest(1), 'project.json': strToU8('{oops') }))).toThrow(/not valid JSON/);
    expect(() => readArchive(zipSync({ 'project.json': strToU8('{}') }))).toThrow(/manifest.json is missing/);
  });

  it('refuses unsafe asset ids', () => {
    const bad = new Map([['../x', { bytes: new Uint8Array(), mime: 'image/png' }]]);
    expect(() => writeArchive('image', '0', {}, bad)).toThrow(ArchiveError);
  });

  it('hashes deterministically', async () => {
    const a = await hashBytes(new Uint8Array([1, 2, 3]));
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(await hashBytes(new Uint8Array([1, 2, 3]))).toBe(a);
  });
});
