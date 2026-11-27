import { useSyncExternalStore } from 'react';
import { History } from '@arctix/core';
import { cloneDesign, cloneLayer, makeEffect, newProject, type Design, type Effect, type Layer, type Project } from './model';

/** Editor state: the project lives in undo history; view and selection state do not. */

export type Tool = 'move' | 'text' | 'rect' | 'ellipse' | 'hand' | 'mask';

export interface UI {
  selection: string | null;
  tool: Tool;
  zoom: number;
  panX: number;
  panY: number;
  mode: 'edit' | 'preview';
  preview: { layerId: string; effects: Effect[] } | null;
  dirty: boolean;
  dialog: null | 'new' | 'export' | 'shortcuts';
  /** Bumped to ask the viewport to fit the document. */
  fitRequest: number;
}

export interface Snapshot { project: Project; ui: UI; canUndo: boolean; canRedo: boolean }

type LayerPatch = Partial<Layer> | ((l: Layer) => Layer);

class Editor {
  history = new History<Project>(newProject());
  ui: UI = { selection: null, tool: 'move', zoom: 1, panX: 0, panY: 0, mode: 'edit', preview: null, dirty: false, dialog: null, fitRequest: 0 };
  effectClipboard: Effect[] | null = null;
  private listeners = new Set<() => void>();
  private snap: Snapshot = this.makeSnap();
  onChange: (() => void) | null = null;

  private makeSnap(): Snapshot {
    return { project: this.history.present, ui: this.ui, canUndo: this.history.canUndo, canRedo: this.history.canRedo };
  }
  private emit() {
    this.snap = this.makeSnap();
    this.listeners.forEach((f) => f());
  }
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getSnapshot = () => this.snap;

  get project() { return this.history.present; }
  get design(): Design { return this.project.designs.find((d) => d.id === this.project.active) ?? this.project.designs[0]; }
  get selected(): Layer | undefined { return this.design.layers.find((l) => l.id === this.ui.selection); }

  setUI(patch: Partial<UI>) {
    this.ui = { ...this.ui, ...patch };
    this.emit();
  }

  /** Every document edit goes through here: one undo step, or merged with the previous edit sharing `key`. */
  commit(project: Project, key?: string) {
    if (project === this.project) return;
    this.history.push(project, key);
    this.ui = { ...this.ui, dirty: true };
    this.emit();
    this.onChange?.();
  }
  seal() { this.history.seal(); }

  load(project: Project) {
    this.history.reset(project);
    this.ui = { ...this.ui, selection: null, preview: null, dirty: false, mode: 'edit', fitRequest: this.ui.fitRequest + 1 };
    this.emit();
  }
  markSaved() { this.setUI({ dirty: false }); }

  undo() { if (this.history.undo()) { this.ui = { ...this.ui, dirty: true }; this.fixSelection(); this.emit(); this.onChange?.(); } }
  redo() { if (this.history.redo()) { this.ui = { ...this.ui, dirty: true }; this.fixSelection(); this.emit(); this.onChange?.(); } }
  private fixSelection() {
    if (this.ui.selection && !this.selected) this.ui = { ...this.ui, selection: null };
  }

  // ---------- Designs (variants) ----------

  updateDesign(fn: (d: Design) => Design, key?: string) {
    const active = this.design.id;
    this.commit({ ...this.project, designs: this.project.designs.map((d) => (d.id === active ? fn(d) : d)) }, key);
  }
  setActive(id: string) {
    if (id === this.project.active) return;
    // Switching variants is navigation, but it is stored in the project, so it rides along with the next edit's history.
    this.history.present = { ...this.project, active: id };
    this.ui = { ...this.ui, selection: null, preview: null, fitRequest: this.ui.fitRequest + 1 };
    this.emit();
  }
  duplicateDesign() {
    const src = this.design;
    const names = new Set(this.project.designs.map((d) => d.name));
    let i = this.project.designs.length;
    let name = `Variant ${String.fromCharCode(65 + (i % 26))}`;
    while (names.has(name)) name = `Variant ${String.fromCharCode(65 + (++i % 26))}${i >= 26 ? i : ''}`;
    const copy = cloneDesign(src, name);
    const idx = this.project.designs.indexOf(src);
    const designs = [...this.project.designs];
    designs.splice(idx + 1, 0, copy);
    this.commit({ ...this.project, designs, active: copy.id });
    this.ui = { ...this.ui, selection: null };
    this.emit();
  }
  removeDesign(id: string) {
    if (this.project.designs.length < 2) return;
    const designs = this.project.designs.filter((d) => d.id !== id);
    this.commit({ ...this.project, designs, active: this.project.active === id ? designs[0].id : this.project.active });
  }
  renameDesign(id: string, name: string) {
    this.commit({ ...this.project, designs: this.project.designs.map((d) => (d.id === id ? { ...d, name } : d)) });
  }

  // ---------- Layers ----------

  updateLayer(id: string, patch: LayerPatch, key?: string) {
    this.updateDesign((d) => ({
      ...d,
      layers: d.layers.map((l) => (l.id !== id ? l : typeof patch === 'function' ? patch(l) : ({ ...l, ...patch } as Layer))),
    }), key);
  }
  addLayer(layer: Layer) {
    this.updateDesign((d) => {
      const at = d.layers.findIndex((l) => l.id === this.ui.selection);
      const layers = [...d.layers];
      layers.splice(at < 0 ? layers.length : at + 1, 0, layer);
      return { ...d, layers };
    });
    this.setUI({ selection: layer.id });
  }
  removeLayer(id: string) {
    this.updateDesign((d) => ({ ...d, layers: d.layers.filter((l) => l.id !== id) }));
    if (this.ui.selection === id) this.setUI({ selection: null });
  }
  duplicateLayer(id: string) {
    const l = this.design.layers.find((x) => x.id === id);
    if (!l) return;
    this.setUI({ selection: id });
    this.addLayer({ ...cloneLayer(l), name: `${l.name} copy`, x: l.x + 20, y: l.y + 20 });
  }
  /** Moves a layer to an index in the bottom-to-top list. */
  reorder(id: string, to: number) {
    this.updateDesign((d) => {
      const from = d.layers.findIndex((l) => l.id === id);
      if (from < 0) return d;
      const layers = [...d.layers];
      const [l] = layers.splice(from, 1);
      layers.splice(Math.max(0, Math.min(layers.length, to)), 0, l);
      return { ...d, layers };
    });
  }
  step(id: string, delta: number) {
    const i = this.design.layers.findIndex((l) => l.id === id);
    if (i >= 0) this.reorder(id, i + delta);
  }

  // ---------- Effects ----------

  setEffects(layerId: string, fn: (e: Effect[]) => Effect[], key?: string) {
    this.updateLayer(layerId, (l) => ({ ...l, effects: fn(l.effects) }), key);
  }
  addEffect(layerId: string, type: string) {
    this.setEffects(layerId, (e) => [...e, makeEffect(type)]);
  }
  copyEffects() {
    const l = this.selected;
    if (l) this.effectClipboard = structuredClone(l.effects);
  }
  pasteEffects() {
    const l = this.selected;
    const clip = this.effectClipboard;
    if (l && clip) this.setEffects(l.id, (e) => [...e, ...clip.map((x) => makeEffect(x.type, x.params))]);
  }
}

export const editor = new Editor();

export function useEditor<T>(select: (s: Snapshot) => T): T {
  return select(useSyncExternalStore(editor.subscribe, editor.getSnapshot));
}
