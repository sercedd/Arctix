/// <reference lib="webworker" />
/**
 * Background-removal worker: runs BiRefNet-lite (MIT) on WebGPU through transformers.js, off the UI thread.
 *
 * The model is served by this app (built by tools/birefnet/build.py; in the desktop app, downloaded once
 * from the project's GitHub release and verified), and images never leave the device. The graph is a WebGPU-patched export: the stock export can't run
 * at 1024×1024 in a browser (its CPU fallback exhausts the 4 GB WASM heap), and this one is verified
 * bit-identical to it.
 */
import { AutoModel, AutoProcessor, RawImage, env, type PreTrainedModel, type Processor, type Tensor } from '@huggingface/transformers';
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import ortMjs from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url';
import type { Dtype, FromWorker, ToWorker } from './protocol';

const MODEL_ID = 'birefnet-lite-1024';

/** Points transformers.js at the app's own model files: a local path on the web, a URL in the desktop app. */
function configure(modelBase: string) {
  const absolute = /^[a-z][a-z0-9+.-]*:/i.test(modelBase);
  env.allowLocalModels = !absolute;
  env.allowRemoteModels = absolute;
  env.localModelPath = modelBase;
  env.remoteHost = modelBase;
  env.remotePathTemplate = '{model}/';
  // The desktop app caches the files on disk itself; a second copy in Cache Storage would waste ~224 MB.
  env.useBrowserCache = !absolute;
}
// ONNX Runtime's WASM core still runs the non-GPU parts; serve it from our build, not a CDN.
env.backends.onnx.wasm!.wasmPaths = { wasm: ortWasm, mjs: ortMjs };

const post = (m: FromWorker, transfer: Transferable[] = []) => (self as DedicatedWorkerGlobalScope).postMessage(m, transfer);

type Loaded = { model: PreTrainedModel; processor: Processor };
let loading: Promise<Loaded> | null = null;

async function load(dtype: Dtype): Promise<Loaded> {
  const [model, processor] = await Promise.all([
    AutoModel.from_pretrained(MODEL_ID, {
      device: 'webgpu',
      dtype,
      progress_callback: (p) => { if (p.status === 'progress_total') post({ type: 'progress', loaded: p.loaded, total: p.total }); },
    }),
    AutoProcessor.from_pretrained(MODEL_ID),
  ]);
  return { model, processor };
}

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const { id, image, dtype, modelBase } = e.data;
  const canvas = new OffscreenCanvas(image.width, image.height);
  canvas.getContext('2d')!.drawImage(image, 0, 0);
  image.close();
  try {
    configure(modelBase);
    loading ??= load(dtype);
    const { model, processor } = await loading;
    post({ type: 'running' });
    const t0 = performance.now();
    const { pixel_values } = await processor(RawImage.fromCanvas(canvas));
    const { output_image } = (await model({ input_image: pixel_values })) as { output_image: Tensor };
    // output_image is [1, 1, H, W] logits; sigmoid gives the 0..1 alpha matte.
    const matte = output_image.squeeze().sigmoid().mul(255).to('uint8');
    const [h, w] = matte.dims;
    const data = new Uint8Array(matte.data as Uint8Array);
    pixel_values.dispose();
    output_image.dispose();
    post({ type: 'done', id, matte: data, width: w, height: h, ms: Math.round(performance.now() - t0) }, [data.buffer]);
  } catch (err) {
    loading = null;
    post({ type: 'error', id, message: err instanceof Error ? err.message : String(err) });
  }
};
