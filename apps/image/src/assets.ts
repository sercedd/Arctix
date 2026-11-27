import { hashBytes, type ArchiveAsset } from '@arctix/core';
import { imageAssetIds, type Project } from './model';

/** Binary assets (images, fonts) keyed by content hash. Kept out of undo history: they never change. */

export interface Asset {
  id: string;
  bytes: Uint8Array;
  mime: string;
  image?: HTMLImageElement;
}

export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp', 'image/avif', 'image/svg+xml'];
export const FONT_TYPES: Record<string, string> = { ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2' };
const MAX_PIXELS = 120_000_000;

export class AssetError extends Error {}

class AssetStore {
  private map = new Map<string, Asset>();
  /** Bumped whenever something that affects rendering finishes loading (image decode, font). */
  version = 0;
  private listeners = new Set<() => void>();

  subscribe(fn: () => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  bump() { this.version++; this.listeners.forEach((f) => f()); }

  get(id: string) { return this.map.get(id); }
  image(id: string) { return this.map.get(id)?.image; }

  async addImage(bytes: Uint8Array, mime: string): Promise<Asset> {
    if (!IMAGE_TYPES.includes(mime)) throw new AssetError(`Unsupported image type ${mime || '(unknown)'}.`);
    const id = await hashBytes(bytes);
    const existing = this.map.get(id);
    if (existing?.image) return existing;
    const image = await decode(bytes, mime);
    const asset = { id, bytes, mime, image };
    this.map.set(id, asset);
    this.bump();
    return asset;
  }

  async addFont(bytes: Uint8Array, mime: string, family: string): Promise<Asset> {
    const id = await hashBytes(bytes);
    const face = new FontFace(family, bytes as BufferSource);
    try {
      await face.load();
    } catch {
      throw new AssetError(`"${family}" could not be loaded as a font.`);
    }
    document.fonts.add(face);
    const asset = { id, bytes, mime };
    this.map.set(id, asset);
    this.bump();
    return asset;
  }

  /** Loads everything a project needs. Missing or broken assets become warnings, not failures. */
  async loadProjectAssets(project: Project, files: Map<string, ArchiveAsset>): Promise<string[]> {
    const warnings: string[] = [];
    const needed = imageAssetIds(project);
    for (const id of needed) {
      const f = files.get(id);
      if (!f) { warnings.push(`An image (${id.slice(0, 8)}) is missing from the project file.`); continue; }
      try { await this.addImage(f.bytes, f.mime); } catch { warnings.push(`An image (${id.slice(0, 8)}) could not be decoded.`); }
    }
    for (const font of project.fonts) {
      const f = files.get(font.assetId);
      if (!f) { warnings.push(`Font "${font.family}" is missing from the project file.`); continue; }
      try { await this.addFont(f.bytes, f.mime, font.family); } catch { warnings.push(`Font "${font.family}" could not be loaded.`); }
    }
    return warnings;
  }

  /** Only the assets the project still references, for saving. */
  referenced(project: Project): Map<string, ArchiveAsset> {
    const ids = new Set([
      ...imageAssetIds(project),
      ...project.fonts.map((f) => f.assetId),
    ]);
    const out = new Map<string, ArchiveAsset>();
    for (const id of ids) {
      const a = this.map.get(id);
      if (a) out.set(id, { bytes: a.bytes, mime: a.mime });
    }
    return out;
  }
}

async function decode(bytes: Uint8Array, mime: string): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch {
    throw new AssetError('The image could not be decoded. The file may be damaged.');
  } finally {
    // Keep the URL alive for SVGs, which some browsers re-read on draw.
    if (mime !== 'image/svg+xml') URL.revokeObjectURL(url);
  }
  if (!img.naturalWidth || !img.naturalHeight) throw new AssetError('The image has no size (SVGs need width and height attributes).');
  if (img.naturalWidth * img.naturalHeight > MAX_PIXELS) throw new AssetError(`The image is too large (${img.naturalWidth}×${img.naturalHeight}).`);
  return img;
}

export const assets = new AssetStore();
