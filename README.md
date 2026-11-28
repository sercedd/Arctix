<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/logo/arctix-logo-dark.png">
  <img src="assets/logo/arctix-logo-light.png" alt="Arctix: creative tools for creators" width="440">
</picture>

A suite of creative applications for creators. The first app is **Arctix Image**, a
layer-based editor built for YouTube thumbnails and graphics.

## Arctix Image

- Layers (image, text, shape) with 16 blend modes, opacity, lock, hide and drag reordering
- 11 stackable, non-destructive effects: Drop Shadow, Outer Glow, Inner Glow, Stroke, Extrude (3D),
  Color Adjust, Color Overlay, Gaussian Blur, Directional Blur, RGB Split, Film Grain
- Effects browser: search, categories, favourites, recent items, live hover preview, built-in
  and saved styles, and copy/paste of effect stacks
- Text with bundled display fonts or imported fonts, gradient fills, tracking, leading and caps
- Variants with a side-by-side **Feed preview** at approximate feed sizes, including the time badge
- Export to PNG, JPEG or WebP at 0.5–3×, with the real file size and a warning above YouTube's 2 MB limit
- `.arctix` project files (a zip with embedded images and fonts), autosave with crash recovery, undo and redo
- Templates, document size presets, keyboard shortcuts (press `?`), and light and dark themes
- Images can be dragged and dropped, pasted or imported from a file
- **Background removal** with BiRefNet-lite on your GPU (WebGPU), stored as a non-destructive mask
  you can toggle, undo or delete. Images are never uploaded.
- **Mask refine brush** (B): Erase and Restore with size, hardness and strength, a red overlay
  showing removed areas, and one undo step per stroke. Works on AI masks or as plain manual masking.

## Develop

Requires Node 24.

```sh
npm install
npm run models     # once: builds the background-removal model (needs Python 3.12 and
                   # `pip install -r tools/birefnet/requirements.txt`; downloads ~340 MB)
npm run dev        # http://localhost:5173
npm test           # unit tests (vitest)
npm run build      # typecheck + production build to apps/image/dist
npm run e2e        # browser smoke test against the running dev server (Edge; set BROWSER=path otherwise)
npm run e2e:bg     # background-removal test (needs WebGPU and the built model)
```

### Desktop app

```sh
npm run desktop:dev     # the app in a native window, with hot reload
npm run desktop:build   # a Windows installer in apps/image/src-tauri/target/release/bundle/nsis
```

Every push to `main` that changes the app builds a signed installer on GitHub Actions and
publishes it as the latest release. Installed copies update themselves on the next launch.
See [docs/desktop.md](docs/desktop.md), including the one-time signing-key setup.

### Deploying

The server must send `Cross-Origin-Opener-Policy: same-origin` and
`Cross-Origin-Embedder-Policy: require-corp` (`vite preview` already does), and serve
`models/` from the build. See `docs/adr/0002-background-removal.md`.

## Layout

```
packages/core   shared: undo history, .arctix project container, autosave store, design tokens
apps/image      Arctix Image: document model, Canvas 2D renderer, effects, React UI
apps/image/src-tauri  desktop shell (Tauri 2): window, auto-updater, model download
assets/logo     brand: mark (SVG, 1024 px PNG) and wordmark lockups
tools/birefnet  builds the patched, verified BiRefNet model that Arctix Image serves
docs/research   competitive and technical research
docs/adr        architecture decisions
```

## Known limitations

- Background removal needs WebGPU. There is no CPU fallback, because BiRefNet at 1024² exceeds
  the WASM memory limit.
- No painted masks, selections, brushes or adjustment layers yet (planned; see
  `docs/research/arctix-image.md`).
- Tested in Chromium (Edge). Canvas `filter`, which blur and colour effects rely on, is not
  available in every Safari version.
- Feed preview widths are approximations, not measured from YouTube.
- Saved styles and favourites are stored per browser and are not yet exportable.
