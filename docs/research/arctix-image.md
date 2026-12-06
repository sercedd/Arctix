# Arctix Image: research brief

Status: first pass, 2026-11-27. This brief covers the Phase 2–4 deliverables for the first
Arctix app. Each claim is marked with how it was established:

- **[verified]**: checked against a source during this pass (links at the end).
- **[known]**: well-established product behaviour from prior knowledge. It was not re-checked
  in this pass, so confirm it before relying on details.
- **[inference]**: my own judgement.

What this pass did **not** do: watch tutorial videos, test the competing products hands-on, or
read their full documentation. The "study creator workflows" work in the master brief is still
open (see *Next research*).

## 1. Competing products

| Product | Type | Relevance to Arctix Image |
|---|---|---|
| Adobe Photoshop | Desktop raster editor, subscription | The reference for layers, layer styles, masks, smart objects and selection tools **[known]** |
| Affinity Photo | Desktop raster editor | Non-destructive live filters and adjustment layers **[known]** |
| Photopea | Browser editor, free with ads | Closest model: a Photoshop-style workflow in the browser, including PSD support and layer styles **[verified: layer styles]** |
| Canva and similar template tools | Browser design tools | Template-first thumbnail creation, but limited pixel-level control **[known]** |
| miniPaint | Open source (MIT) browser editor | Layers, filters, open/paste/drag-and-drop, all client-side **[verified]** |
| Graphite | Open source (Apache-2.0) node-based 2D editor | Non-destructive node graph as the core, with tools on top **[verified]** |
| GIMP, Krita | Open source desktop editors (GPL) | Feature references only. GPL code can't be reused in a closed product **[known]** |

## 2. Most important capabilities (thumbnail-relevant)

1. Layers with blend modes, opacity, lock and visibility **[known]**.
2. Layer styles that redraw automatically when the layer changes: Stroke, Drop Shadow, Outer
   and Inner Glow, Bevel. Photopea attaches them to normal, text and folder layers **[verified]**.
3. Subject cut-out (AI background removal or select subject) **[known]**.
4. Type tool with tracking, leading and per-layer effects **[known]**.
5. Adjustment layers and colour grading **[known]**.
6. Masks, both pixel and vector **[known]**.
7. Export presets with quality and size control **[known]**.

## 3. Impressive effects and workflows worth matching

- **Sticker or cut-out outline**: a thick white stroke plus a soft shadow on a cut-out subject. It is
  the most common treatment in thumbnails **[inference from common thumbnail styles]**.
- **Stacked text treatments**: stroke, then 3D extrude or long shadow, then drop shadow **[known]**.
- **Neon and glow titles**: outer glow with high intensity **[known]**.
- **Background separation**: blurred or darkened background, a vignette, and rim light on the
  subject **[known]**.

## 4. Interface and usability strengths of the leaders

- Photoshop and Photopea let you double-click a layer to open its styles, and save or load
  styles **[verified: Photopea]**.
- Figma-style canvas navigation (Ctrl+wheel zoom, Space+drag pan) is now expected **[known]**.
- Effects show their result live while you change them **[known]**.

## 5. Where existing tools fall short for thumbnail creators **[inference]**

- General editors don't show how a thumbnail reads at feed size until after upload.
- Comparing variants means juggling separate files or artboards by hand.
- Photoshop-class tools are heavy for a 1280×720 graphic, while template tools cap the ceiling.
- Readability checks (the time badge covering text, contrast at 168 px wide) are manual.

## 6. Features worth implementing (and status)

| Feature | Status in v0.1 |
|---|---|
| Layers (image, text, shape) with blend modes, opacity, lock, hide, reorder | Done |
| Stackable, non-destructive effects: Drop Shadow, Outer Glow, Inner Glow, Stroke, Extrude, Color Adjust, Color Overlay, Gaussian Blur, Directional Blur, RGB Split, Film Grain | Done |
| Effects browser with search, categories, favourites, recent, hover preview, built-in and saved styles | Done |
| Copy and paste effect stacks | Done |
| Gradient fills (linear and radial) for text and shapes | Done |
| Variants plus a side-by-side feed preview at approximate feed sizes with a time badge | Done |
| Export to PNG, JPEG or WebP at scale, with real size measurement and a 2 MB warning | Done |
| `.arctix` project files, autosave and crash recovery, undo and redo | Done |
| Custom font import (TTF, OTF, WOFF, WOFF2), embedded in the project | Done |
| Background removal (BiRefNet-lite, WebGPU, non-destructive mask) | Done in v0.2. See ADR 0002 for the measurements |
| Mask refine brush (erase and restore, soft edges, quick-mask overlay) | Done after v0.2 |
| Cut-out refinement: edge detail (guided filter), feather, shift edge, colour decontamination | Done in v0.3. Non-destructive settings on the layer's mask |
| Selections, layer masks on any layer, clipping masks | Not started |
| Adjustment layers (document-wide grade) | Not started. Vignette is a radial-gradient shape today |
| Before and after split view | Partial. Hovering previews live; there is no split slider yet |
| PSD import | Not started |

## 7. Technical feasibility and options

**Rendering.** Canvas 2D was chosen for v0.1. It provides blend modes (`globalCompositeOperation`),
CSS filters on canvas (blur, brightness, contrast, saturation, hue) and `letterSpacing`
(Baseline 2025: Chrome/Edge 99, Firefox 115, Safari 18.4) **[verified: letterSpacing]**. Effects that
Canvas 2D can't do cheaply, such as true distance-field strokes and bevel, should move to WebGL2
shaders. The renderer's per-effect `apply()` boundary makes that a local change **[inference]**.

**Background removal options:**

| Option | License | Notes |
|---|---|---|
| `@imgly/background-removal` | AGPL-3.0 (commercial license available) | Easiest to use. AGPL obligations apply to the whole app if distributed or served **[verified]** |
| BiRefNet via transformers.js (ONNX) | Model MIT, transformers.js Apache-2.0 | Permissive. Stock WebGPU export reportedly falls back to CPU; a community-patched export claims about 3.4 s per image **[verified: single community source, untested]** |
| RMBG-1.4 / 2.0 | Check before use. RMBG models have had non-commercial terms | **[not verified]** |

Outcome (v0.2, measured): the stock BiRefNet-lite export does **not** run at 1024² in the browser
on any backend tested (WASM: `std::bad_alloc`; WebGPU: shader limits). The community-patched graph,
rebuilt locally and verified bit-identical, runs on WebGPU in about 6 s on a GTX 1060. The
community figure of about 3.4 s on fp16-capable GPUs was not verified here. Details are in
`docs/adr/0002-background-removal.md`.

**Desktop packaging.** Done in v0.3: a Tauri 2 Windows app with native file dialogs, a GitHub
Actions release workflow and a signed self-updater. The background-removal models download from a
GitHub release on first use.

**Open-source building blocks in use:** React 19, Vite 8, fflate (MIT) for the project zip, and
Fontsource packages of Anton, Bebas Neue, Montserrat and Inter (OFL-1.1) and Luckiest Guy
(Apache-2.0).

## 8. Prioritised plan

Done so far beyond v0.2: the refine brush, cut-out refinement and the Tauri desktop build.

1. **Adjustment layers:** curves, levels, colour balance and LUT, applied to everything below.
2. **Selection and masks:** layer masks, clipping masks, rectangle and lasso selection.
3. **WebGL effects backend:** bevel and emboss, light rays, lens flare, displacement, faster blur.
4. **Readability tools:** a contrast checker at sidebar size, and a safe-area overlay for the time badge.
5. **Learning Center seed:** walkthroughs that match the shipped features only.

## 9. References

- YouTube: [Add video thumbnails (help, archived copy)](https://webcf.waybackmachine.org/web/20220630092903/https://support.google.com/youtube/answer/72431): 1280×720 recommended, minimum width 640, JPG, GIF or PNG, under 2 MB.
- YouTube Official Blog: [Thumbnails: your video's billboard](https://blog.youtube/news-and-events/thumbnails-your-videos-billboard-on?m=0)
- Banner safe area 1546×423 on 2560×1440 (secondary sources agree; the official page was not checked): [havecamerawilltravel.com](https://havecamerawilltravel.com/youtube-banner-size/), [async.com](https://async.com/blog/youtube-banner-size/)
- Photopea: [Layer Styles](https://www.photopea.com/learn/layer-styles)
- Adobe: [Layer style effects and options overview](https://helpx.adobe.com/photoshop/desktop/create-manage-layers/apply-layer-effects/layer-style-effects-and-options-overview.html)
- MDN: [CanvasRenderingContext2D.letterSpacing](https://developer.mozilla.org/en-US/docs/Web/API/CanvasRenderingContext2D/letterSpacing), [caniuse](https://caniuse.com/mdn-api_canvasrenderingcontext2d_letterspacing)
- [imgly/background-removal-js](https://npmjs.com/package/@imgly/background-removal) (AGPL)
- [onnx-community/BiRefNet_512x512-ONNX](https://huggingface.co/onnx-community/BiRefNet_512x512-ONNX), [birefnet-lite-1024-webgpu](https://huggingface.co/jiabins0303/birefnet-lite-1024-webgpu)
- He, Sun and Tang, [Guided Image Filtering](https://kaiminghe.github.io/publications/pami12guidedfilter.pdf) (ECCV 2010, PAMI 2013): the edge-detail refinement in the cut-out panel.
- [GraphiteEditor/Graphite](https://github.com/GraphiteEditor/Graphite) (Apache-2.0), [miniPaint](https://github.com/viliusle/miniPaint) (MIT)

## Next research (not yet done)

- Process 3–5 professional thumbnail-design tutorials (transcript plus frames) and turn the
  workflows into feature checks.
- Measure the actual feed thumbnail widths at common window sizes. The preview widths
  (360, 390 and 168 px) are approximations.
- Hands-on comparison of Photopea's and Photoshop's layer-style parameters against Arctix's.
