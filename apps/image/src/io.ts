import { ArchiveError, kvDel, kvGet, kvSet, readArchive, writeArchive } from '@arctix/core';
import { AssetError, FONT_TYPES, IMAGE_TYPES, assets } from './assets';
import { makeImage, parseProject, ProjectError } from './model';
import { editor } from './store';

/** Project open/save, autosave and file import. */

const APP = 'image';
const VERSION = '0.1.0';
const AUTOSAVE_KEY = 'autosave:image';
const PICKER = { types: [{ description: 'Arctix project', accept: { 'application/x-arctix': ['.arctix'] } }] };

// File System Access API (Chromium); other browsers fall back to downloads.
type Handle = { createWritable(): Promise<{ write(d: BlobPart): Promise<void>; close(): Promise<void> }>; name: string };
type Picker = (o: object) => Promise<Handle>;
const w = window as unknown as { showSaveFilePicker?: Picker };
let fileHandle: Handle | null = null;

export const userError = (e: unknown) =>
  e instanceof ArchiveError || e instanceof ProjectError || e instanceof AssetError ? e.message : `Unexpected error: ${(e as Error)?.message ?? e}`;

function projectBytes(): Uint8Array {
  const p = editor.project;
  return writeArchive(APP, VERSION, p, assets.referenced(p));
}

export function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

const safeName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'Untitled';

/** Returns false if the user cancelled. */
export async function saveProject(saveAs = false): Promise<boolean> {
  const bytes = projectBytes();
  const blob = new Blob([bytes as BlobPart], { type: 'application/x-arctix' });
  if (w.showSaveFilePicker) {
    if (!fileHandle || saveAs) {
      try {
        fileHandle = await w.showSaveFilePicker({ ...PICKER, suggestedName: `${safeName(editor.project.name)}.arctix` });
      } catch (e) {
        if ((e as Error).name === 'AbortError') return false;
        throw e;
      }
    }
    const out = await fileHandle.createWritable();
    await out.write(blob);
    await out.close();
    const name = fileHandle.name.replace(/\.arctix$/i, '');
    if (name !== editor.project.name) editor.history.present = { ...editor.project, name };
  } else {
    download(blob, `${safeName(editor.project.name)}.arctix`);
  }
  editor.markSaved();
  await kvDel(AUTOSAVE_KEY).catch(() => {});
  return true;
}

export async function openProjectBytes(bytes: Uint8Array): Promise<string[]> {
  const archive = readArchive(bytes, APP);
  const { project, warnings } = parseProject(archive.project);
  warnings.push(...(await assets.loadProjectAssets(project, archive.assets)));
  editor.load(project);
  return warnings;
}

export async function openProjectFile(file: File): Promise<string[]> {
  const warnings = await openProjectBytes(new Uint8Array(await file.arrayBuffer()));
  fileHandle = null;
  editor.history.present = { ...editor.project, name: file.name.replace(/\.arctix$/i, '') };
  editor.setUI({ dirty: false });
  return warnings;
}

export function newDocument() { fileHandle = null; }

// ---------- Autosave and recovery ----------

let timer: ReturnType<typeof setTimeout> | undefined;
const writeAutosave = () => kvSet(AUTOSAVE_KEY, { bytes: projectBytes(), savedAt: Date.now(), name: editor.project.name });
export function scheduleAutosave() {
  clearTimeout(timer);
  timer = setTimeout(() => { writeAutosave().catch((e) => console.warn('Autosave failed', e)); }, 1500);
}
/** Writes unsaved work to autosave now (before an app restart), so it is offered for recovery. */
export async function flushAutosave() {
  clearTimeout(timer);
  if (editor.ui.dirty) await writeAutosave();
}

export interface Recovery { bytes: Uint8Array; savedAt: number; name: string }
export const getRecovery = () => kvGet<Recovery>(AUTOSAVE_KEY).catch(() => undefined);
export const discardRecovery = () => kvDel(AUTOSAVE_KEY).catch(() => {});

// ---------- Import ----------

const ext = (name: string) => name.split('.').pop()?.toLowerCase() ?? '';

/** Imports dropped, pasted or picked files. Returns user-facing messages. */
export async function importFiles(files: File[], at?: { x: number; y: number }): Promise<string[]> {
  const messages: string[] = [];
  for (const f of files) {
    try {
      if (ext(f.name) === 'arctix') {
        messages.push(...(await openProjectFile(f)), `Opened ${f.name}`);
      } else if (FONT_TYPES[ext(f.name)]) {
        const family = f.name.replace(/\.[^.]+$/, '').replace(/[^\w -]/g, '').slice(0, 60) || 'Custom Font';
        const asset = await assets.addFont(new Uint8Array(await f.arrayBuffer()), FONT_TYPES[ext(f.name)], family);
        const p = editor.project;
        if (!p.fonts.some((x) => x.family === family)) editor.commit({ ...p, fonts: [...p.fonts, { family, assetId: asset.id }] });
        const sel = editor.selected;
        if (sel?.type === 'text') editor.updateLayer(sel.id, { font: family });
        messages.push(`Font "${family}" added`);
      } else if (IMAGE_TYPES.includes(f.type)) {
        const asset = await assets.addImage(new Uint8Array(await f.arrayBuffer()), f.type);
        const d = editor.design, img = asset.image!;
        const fit = Math.min(1, (d.width * 0.9) / img.naturalWidth, (d.height * 0.9) / img.naturalHeight);
        const name = f.name.replace(/\.[^.]+$/, '').slice(0, 80) || 'Image';
        editor.addLayer(makeImage(asset.id, name, img.naturalWidth, img.naturalHeight, at?.x ?? d.width / 2, at?.y ?? d.height / 2, fit));
      } else {
        messages.push(`${f.name}: unsupported file type.`);
      }
    } catch (e) {
      messages.push(`${f.name}: ${userError(e)}`);
    }
  }
  return messages;
}
