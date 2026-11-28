/** Messages between the UI and the background-removal worker. */
export type Dtype = 'fp16' | 'fp32';

/** `modelBase` is a same-origin path (web) or an absolute URL served by the desktop app. */
export type ToWorker = { id: number; image: ImageBitmap; dtype: Dtype; modelBase: string };

export type FromWorker =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'running' }
  | { type: 'done'; id: number; matte: Uint8Array; width: number; height: number; ms: number }
  | { type: 'error'; id: number; message: string };
