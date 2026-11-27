import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';

/**
 * The `.arctix` project container shared by every Arctix app: a zip holding
 * `manifest.json`, `project.json` and binary assets under `assets/`.
 * Assets are stored uncompressed because images and fonts are already compressed.
 */
export const ARCHIVE_FORMAT = 'arctix-project';
export const ARCHIVE_VERSION = 1;

export interface Manifest {
  format: typeof ARCHIVE_FORMAT;
  version: number;
  app: string;
  appVersion: string;
  savedAt: string;
}

export interface ArchiveAsset {
  bytes: Uint8Array;
  mime: string;
}

export interface Archive {
  manifest: Manifest;
  project: unknown;
  assets: Map<string, ArchiveAsset>;
}

export class ArchiveError extends Error {}

const EXT: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif',
  'image/bmp': 'bmp', 'image/svg+xml': 'svg', 'image/avif': 'avif',
  'font/ttf': 'ttf', 'font/otf': 'otf', 'font/woff': 'woff', 'font/woff2': 'woff2',
};
const MIME: Record<string, string> = Object.fromEntries(Object.entries(EXT).map(([m, e]) => [e, m]));
const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/;

export function writeArchive(app: string, appVersion: string, project: unknown, assets: Map<string, ArchiveAsset>): Uint8Array {
  const manifest: Manifest = { format: ARCHIVE_FORMAT, version: ARCHIVE_VERSION, app, appVersion, savedAt: new Date().toISOString() };
  const files: Zippable = {
    'manifest.json': strToU8(JSON.stringify(manifest, null, 2)),
    'project.json': strToU8(JSON.stringify(project)),
  };
  for (const [id, a] of assets) {
    if (!SAFE_ID.test(id)) throw new ArchiveError(`Invalid asset id "${id}"`);
    files[`assets/${id}.${EXT[a.mime] ?? 'bin'}`] = [a.bytes, { level: 0 }];
  }
  return zipSync(files);
}

export function readArchive(bytes: Uint8Array, expectedApp?: string): Archive {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new ArchiveError('This file is not an Arctix project (it is not a valid archive).');
  }
  const manifest = parseJson(files['manifest.json'], 'manifest.json') as Manifest | null;
  if (manifest?.format !== ARCHIVE_FORMAT) throw new ArchiveError('This file is not an Arctix project (missing manifest).');
  if (typeof manifest.version !== 'number' || manifest.version > ARCHIVE_VERSION) {
    throw new ArchiveError(`This project was saved by a newer Arctix (format ${manifest.version}). Update to open it.`);
  }
  if (expectedApp && manifest.app !== expectedApp) {
    throw new ArchiveError(`This is an Arctix ${manifest.app} project, not an Arctix ${expectedApp} project.`);
  }
  const project = parseJson(files['project.json'], 'project.json');
  const assets = new Map<string, ArchiveAsset>();
  for (const [path, data] of Object.entries(files)) {
    const m = /^assets\/([A-Za-z0-9_-]{1,128})\.([a-z0-9]+)$/.exec(path);
    if (m) assets.set(m[1], { bytes: data, mime: MIME[m[2]] ?? 'application/octet-stream' });
  }
  return { manifest, project, assets };
}

function parseJson(data: Uint8Array | undefined, name: string): unknown {
  if (!data) throw new ArchiveError(`The project is damaged: ${name} is missing.`);
  try {
    return JSON.parse(strFromU8(data));
  } catch {
    throw new ArchiveError(`The project is damaged: ${name} is not valid JSON.`);
  }
}

/** Content address for an asset, so identical imports are stored once. */
export async function hashBytes(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return Array.from(new Uint8Array(digest).slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
}
