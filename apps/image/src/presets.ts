import { makeDesign, makeEffect, makeShape, makeText, type Design, type Effect, type ParamValue } from './model';

/** Built-in content: document sizes, effect-stack presets and starter templates. All data, no code paths of their own. */

export const SIZES = [
  { name: 'YouTube thumbnail', w: 1280, h: 720, note: 'YouTube recommends 1280×720, under 2 MB' },
  { name: 'YouTube thumbnail (1080p)', w: 1920, h: 1080, note: 'Same 16:9 ratio, more detail' },
  { name: 'Shorts / vertical', w: 1080, h: 1920, note: '9:16' },
  { name: 'Square post', w: 1080, h: 1080, note: '1:1' },
  { name: 'Channel banner', w: 2560, h: 1440, note: 'Keep text in the centre 1546×423 area' },
];

export interface StylePreset { id: string; name: string; builtIn?: boolean; effects: { type: string; params: Record<string, ParamValue> }[] }

export const BUILT_IN_STYLES: StylePreset[] = [
  { id: 'title', name: 'Thumbnail Title', effects: [
    { type: 'stroke', params: { color: '#000000ff', width: 12 } },
    { type: 'dropShadow', params: { distance: 14, size: 10, opacity: 0.85 } }] },
  { id: 'cutout', name: 'Cutout Pop', effects: [
    { type: 'stroke', params: { color: '#ffffffff', width: 12 } },
    { type: 'dropShadow', params: { distance: 18, size: 30, opacity: 0.7 } }] },
  { id: 'block3d', name: '3D Block', effects: [
    { type: 'stroke', params: { color: '#000000ff', width: 6 } },
    { type: 'extrude', params: { color: '#8a1c00ff', depth: 22, angle: -60 } },
    { type: 'dropShadow', params: { distance: 10, size: 24, opacity: 0.6 } }] },
  { id: 'neon', name: 'Neon Glow', effects: [
    { type: 'stroke', params: { color: '#ffffffff', width: 3 } },
    { type: 'outerGlow', params: { color: '#00e5ffff', size: 34, intensity: 3, spread: 2 } }] },
  { id: 'fire', name: 'Fire Glow', effects: [
    { type: 'innerGlow', params: { color: '#ffd000ff', size: 18, opacity: 0.8 } },
    { type: 'outerGlow', params: { color: '#ff4d00ff', size: 44, intensity: 3, spread: 4 } }] },
  { id: 'glitch', name: 'Glitch', effects: [
    { type: 'rgbSplit', params: { amount: 8 } },
    { type: 'grain', params: { amount: 0.3 } }] },
  { id: 'softbg', name: 'Soft Background', effects: [
    { type: 'gaussianBlur', params: { radius: 10 } },
    { type: 'adjust', params: { brightness: 80, saturation: 120 } }] },
  { id: 'speed', name: 'Speed Streak', effects: [{ type: 'motionBlur', params: { distance: 70 } }] },
];

export const presetEffects = (p: StylePreset): Effect[] => p.effects.map((e) => makeEffect(e.type, e.params));

const withStyle = <T extends { effects: Effect[] }>(layer: T, id: string): T =>
  ({ ...layer, effects: presetEffects(BUILT_IN_STYLES.find((s) => s.id === id)!) });

export interface Template { id: string; name: string; description: string; make(w: number, h: number): Design }

const vignette = (w: number, h: number) => ({
  ...makeShape('rect', w / 2, h / 2, w, h), name: 'Vignette', locked: true,
  fill: { kind: 'radial' as const, from: '#00000000', to: '#000000cc' },
});

export const TEMPLATES: Template[] = [
  {
    id: 'blank', name: 'Blank', description: 'Empty canvas',
    make: (w, h) => makeDesign('Variant A', w, h),
  },
  {
    id: 'bigtitle', name: 'Big Title', description: 'Gradient backdrop, vignette and a stroked headline',
    make(w, h) {
      const d = makeDesign('Variant A', w, h);
      const bg = { ...makeShape('rect', w / 2, h / 2, w, h), name: 'Background', locked: true,
        fill: { kind: 'linear' as const, from: '#1e3a8aff', to: '#7c3aedff', angle: 30 } };
      const title = withStyle({ ...makeText(w * 0.5, h * 0.42, 'YOUR BIG\nHEADLINE'), name: 'Title', size: Math.round(h * 0.2), rotation: -4 }, 'title');
      const tag = withStyle({ ...makeText(w * 0.5, h * 0.8, 'SUBTITLE HERE'), name: 'Subtitle', font: 'Montserrat', weight: 900,
        size: Math.round(h * 0.075), fill: { kind: 'solid' as const, color: '#ffd400ff' } }, 'title');
      return { ...d, layers: [bg, vignette(w, h), title, tag] };
    },
  },
  {
    id: 'versus', name: 'Versus', description: 'Split red/blue background with a 3D “VS”',
    make(w, h) {
      const d = makeDesign('Variant A', w, h);
      const left = { ...makeShape('rect', w / 4, h / 2, w / 2, h), name: 'Left side', fill: { kind: 'linear' as const, from: '#ef4444ff', to: '#7f1d1dff', angle: 0 } };
      const right = { ...makeShape('rect', (w * 3) / 4, h / 2, w / 2, h), name: 'Right side', fill: { kind: 'linear' as const, from: '#1e3a8aff', to: '#3b82f6ff', angle: 0 } };
      const vs = withStyle({ ...makeText(w / 2, h / 2, 'VS'), name: 'VS', font: 'Luckiest Guy', size: Math.round(h * 0.32),
        fill: { kind: 'linear' as const, from: '#fff7aeff', to: '#ffb800ff', angle: -90 } }, 'block3d');
      return { ...d, layers: [left, right, vignette(w, h), vs] };
    },
  },
  {
    id: 'neon', name: 'Neon Gaming', description: 'Dark backdrop with a glowing title and glitch accent',
    make(w, h) {
      const d = makeDesign('Variant A', w, h, '#07060dff');
      const glow = { ...makeShape('ellipse', w * 0.5, h * 0.55, w * 0.9, h * 0.7), name: 'Glow', locked: true,
        fill: { kind: 'radial' as const, from: '#7c3aed99', to: '#7c3aed00' } };
      const title = withStyle({ ...makeText(w / 2, h * 0.45, 'NEW RECORD'), name: 'Title', font: 'Bebas Neue', size: Math.round(h * 0.26) }, 'neon');
      const sub = withStyle({ ...makeText(w / 2, h * 0.75, 'INSANE CLUTCH'), name: 'Accent', font: 'Montserrat', weight: 900,
        size: Math.round(h * 0.08), fill: { kind: 'solid' as const, color: '#ff2d95ff' } }, 'glitch');
      return { ...d, layers: [glow, title, sub] };
    },
  },
];

export const FONTS = ['Anton', 'Bebas Neue', 'Luckiest Guy', 'Montserrat', 'Inter', 'Impact', 'Arial Black', 'Arial', 'Georgia', 'Verdana', 'Courier New'];
