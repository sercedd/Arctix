# ADR 0002: Background removal with a self-hosted, WebGPU-patched BiRefNet-lite

Date: 2026-11-27 · Status: accepted

## Context

Arctix Image needs subject cut-outs for thumbnails. Requirements: no image upload, a permissive
licence, and good edges on hair.

## What was measured

Tested in Edge on Windows 11 with a GTX 1060 (Pascal: WebGPU yes, `shader-f16` no) and
transformers.js 4.3.2 with onnxruntime-web 1.31.0-dev.20260914:

| Model / backend | Result |
|---|---|
| Stock `onnx-community/BiRefNet_lite-ONNX`, WASM, fp16 or fp32 (any threads or arena settings) | `std::bad_alloc` |
| Stock, WebGPU fp32 | ORT shader error (`Split` with 32 outputs exceeds storage-buffer limits) |
| Stock, WebGPU fp16 | Not supported on this adapter (no `shader-f16`) |
| Smaller input (512 or 768) | Rejected: the graph's input is fixed at 1024×1024 |
| Patched graph, WASM | `std::bad_alloc` |
| **Patched graph, WebGPU fp32, in a worker** | **Works: about 6 s per image, clean hair edges** |

The patch comes from the `birefnet-lite-1024-webgpu` model card (MIT). The stock export
emulates deformable convolution with 80 `GatherND` nodes, which fall back to the CPU and
allocate several 392 MB buffers on the 32-bit WASM heap. It also has 59 `Split` nodes too wide
for WebGPU. The patch rewrites both. `verify_patch.py` confirmed the patched fp32 and fp16 graphs
are **bit-identical** to the originals on the CPU here.

## Decision

- Use BiRefNet-lite (MIT) with the structural patch, on WebGPU only, in a Web Worker.
- **Build and self-host the model** (`tools/birefnet/build.py`, `npm run models`). The script
  downloads the upstream files at a pinned revision, checks their SHA-256, applies the vendored
  patch scripts and refuses to install unless the result is bit-identical. Output goes to
  `apps/image/public/models/`, which is gitignored, and ships with the app. At runtime nothing
  is fetched from a third party, and images never leave the device.
- Pick fp16 (115 MB) when the adapter has `shader-f16`, otherwise fp32 (224 MB).
- Serve ONNX Runtime's WASM from the app build instead of its default CDN.
- Store the result as a **non-destructive mask** on the image layer (a PNG asset whose alpha is
  the matte). It can be toggled, deleted, undone and saved in `.arctix`, and later refined with a brush.
- Send COOP/COEP headers (cross-origin isolation) so ORT's CPU parts can use threads.

## Consequences

- Browsers or drivers without WebGPU can't use the feature. The UI says so and disables the
  button. A CPU fallback would need a different or smaller model (for example a 512 export).
- Deployments must ship 340 MB of model files and send the COOP/COEP headers.
- `@imgly/background-removal` was not used because it is AGPL.
