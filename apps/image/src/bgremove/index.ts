import { isDesktop, modelBase } from '../desktop';
import type { Dtype, FromWorker } from './protocol';

/**
 * Main-thread side of background removal. Runs one job at a time in a lazily started worker
 * and turns the model's matte into a PNG mask (alpha = subject) sized for the source image.
 */

/** Download size of each model variant (see tools/birefnet/build.py). */
export const MODEL_MB: Record<Dtype, number> = { fp16: 115, fp32: 224 };
const MODEL_SIZE = 1024;
const MAX_MASK_SIDE = 2048;

export interface BgState {
  phase: 'idle' | 'downloading' | 'running' | 'error';
  loaded: number;
  total: number;
  layerId: string | null;
  /** When inference started (performance.now()), for the elapsed-time readout. */
  startedAt: number;
  dtype: Dtype | null;
  lastMs: number | null;
  error: string | null;
}

let state: BgState = { phase: 'idle', loaded: 0, total: 0, layerId: null, startedAt: 0, dtype: null, lastMs: null, error: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<BgState>) => { state = { ...state, ...patch }; listeners.forEach((f) => f()); };
export const bgState = {
  get: () => state,
  subscribe: (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; },
};

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (m: Extract<FromWorker, { type: 'done' }>) => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<FromWorker>) => {
    const m = e.data;
    if (m.type === 'progress') { set({ phase: 'downloading', loaded: m.loaded, total: m.total }); return; }
    if (m.type === 'running') { set({ phase: 'running', startedAt: performance.now() }); return; }
    const p = pending.get(m.id);
    pending.delete(m.id);
    if (m.type === 'done') p?.resolve(m);
    else p?.reject(new Error(m.message));
  };
  if (isDesktop) {
    // The desktop app downloads model files in Rust (first use only) and reports progress as events.
    void import('@tauri-apps/api/event').then(({ listen }) =>
      listen<{ file: string; loaded: number; total: number }>('model-download', ({ payload }) => {
        if (payload.file.endsWith('.onnx')) set({ phase: 'downloading', loaded: payload.loaded, total: payload.total });
      }));
  }
  worker.onerror = (e) => {
    // A crashed worker (e.g. GPU device lost) rejects everything in flight; the next call starts a fresh one.
    pending.forEach((p) => p.reject(new Error(e.message || 'The background-removal worker crashed.')));
    pending.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

type GpuAdapter = { features: { has(f: string): boolean } };

/** BiRefNet at 1024×1024 needs WebGPU; fp16 weights need the shader-f16 feature, otherwise use fp32. */
export async function gpuSupport(): Promise<Dtype | null> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<GpuAdapter | null> } }).gpu;
  try {
    const adapter = await gpu?.requestAdapter();
    if (!adapter) return null;
    return adapter.features.has('shader-f16') ? 'fp16' : 'fp32';
  } catch {
    return null;
  }
}

/** Returns PNG bytes of a mask matching the image's aspect ratio. Throws a readable Error on failure. */
export async function removeBackground(img: HTMLImageElement, layerId: string): Promise<Uint8Array> {
  if (state.phase === 'downloading' || state.phase === 'running') throw new Error('Background removal is already running.');
  set({ phase: 'running', layerId, error: null, startedAt: performance.now() });
  try {
    const dtype = await gpuSupport();
    if (!dtype) {
      throw new Error('This needs WebGPU, which this browser or graphics driver does not provide. Try a current version of Chrome or Edge with hardware acceleration on.');
    }
    set({ dtype });
    // Missing files would otherwise come back as the app's HTML page and fail with a confusing parse error.
    const cfg = await fetch(`${modelBase}birefnet-lite-1024/config.json`).catch(() => null);
    if (!cfg?.ok || !cfg.headers.get('content-type')?.includes('json')) {
      throw new Error(isDesktop
        ? `Could not get the background-removal model${cfg ? `: ${await cfg.text()}` : ''}. Check your internet connection; it is downloaded once on first use.`
        : 'The background-removal model is not installed on this server (developers: run `npm run models`).');
    }
    // The model takes a fixed 1024×1024 input, so resize here once with good filtering.
    const bitmap = await createImageBitmap(img, { resizeWidth: MODEL_SIZE, resizeHeight: MODEL_SIZE, resizeQuality: 'high' });
    const id = ++seq;
    const done = await new Promise<Extract<FromWorker, { type: 'done' }>>((resolve, reject) => {
      pending.set(id, { resolve, reject });
      getWorker().postMessage({ id, image: bitmap, dtype, modelBase }, [bitmap]);
    });
    set({ lastMs: done.ms });
    const png = await matteToPng(done.matte, done.width, done.height, img.naturalWidth, img.naturalHeight);
    set({ phase: 'idle', layerId: null });
    return png;
  } catch (e) {
    const message = (e as Error).message || String(e);
    set({ phase: 'error', error: message });
    throw new Error(`Background removal failed: ${message}`);
  }
}

async function matteToPng(matte: Uint8Array, w: number, h: number, natW: number, natH: number): Promise<Uint8Array> {
  const src = document.createElement('canvas');
  src.width = w;
  src.height = h;
  const data = new ImageData(w, h);
  for (let i = 0; i < matte.length; i++) {
    const o = i * 4;
    data.data[o] = data.data[o + 1] = data.data[o + 2] = 255;
    data.data[o + 3] = matte[i];
  }
  src.getContext('2d')!.putImageData(data, 0, 0);
  // Store the mask at the image's aspect ratio (capped) so it lines up and stays small.
  const k = Math.min(1, MAX_MASK_SIDE / Math.max(natW, natH));
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(natW * k));
  out.height = Math.max(1, Math.round(natH * k));
  const g = out.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, out.width, out.height);
  const blob = await new Promise<Blob | null>((r) => out.toBlob(r, 'image/png'));
  if (!blob) throw new Error('Could not encode the mask.');
  return new Uint8Array(await blob.arrayBuffer());
}
