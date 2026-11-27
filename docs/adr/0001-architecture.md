# ADR 0001: Monorepo with a small shared core and specialised app engines

Date: 2026-11-27 · Status: accepted

## Context

Arctix will be a suite (Image, Video, Studio and more) that shares assets, presets, a project
format and a visual language. Each app also needs its own editing engine: a layer compositor,
a timeline and a 3D scene graph have little in common.

## Decision

- An npm-workspaces monorepo: `packages/*` holds shared code and `apps/*` holds products.
- `@arctix/core` holds only what is genuinely shared today:
  - `History<T>`: snapshot undo and redo over immutable state, with edit coalescing.
  - The `.arctix` container: a zip with `manifest.json` (format, version, app),
    `project.json` and content-addressed `assets/`. Readers reject newer formats and other apps'
    projects with readable errors.
  - An IndexedDB key-value store for autosave and crash recovery.
  - `theme.css`: the shared design tokens for dark and light themes.
- Each app owns its document model, renderer and UI. Arctix Image uses:
  - a plain-JSON, immutably updated document (`model.ts`), validated and repaired on load
    (`parseProject`);
  - a Canvas 2D renderer (`render.ts`) that caches each layer's raster by object identity;
  - effects as data plus an `apply(canvas, params, scale)` function (`effects.ts`), so new
    effects or a WebGL backend are local additions;
  - React 19 for panels, with a `useSyncExternalStore` store instead of a state library.

## Consequences

- Another app adds a folder under `apps/` and reuses the history, project container,
  autosave and tokens.
- Cross-app asset transfer can use the same container and content-hash ids. The transfer
  itself isn't built yet.
- Undo keeps whole-document snapshots. This is cheap because updates share structure and binary
  assets live outside history.
- Known ceilings, marked `ponytail:` in the code: per-layer full-document raster buffers, a ring-stamp
  dilation for strokes, and a running-average directional blur. Revisit each when profiling
  shows a problem.
