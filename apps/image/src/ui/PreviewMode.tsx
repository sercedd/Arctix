import { useEffect, useRef, useState } from 'react';
import { assets } from '../assets';
import type { Design } from '../model';
import { renderDesign } from '../render';
import { editor, useEditor } from '../store';

/**
 * Shows every variant at the sizes viewers actually see, side by side.
 * Widths are approximations of current video-feed layouts, which change with window size.
 */
const SIZES = [
  { id: 'home', label: 'Home feed · desktop', w: 360, meta: true },
  { id: 'mobile', label: 'Mobile feed', w: 390, meta: true },
  { id: 'search', label: 'Search results', w: 360, meta: false },
  { id: 'sidebar', label: 'Up next · sidebar', w: 168, meta: false },
] as const;

function Thumb({ design, width }: { design: Design; width: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [v, setV] = useState(assets.version);
  useEffect(() => assets.subscribe(() => setV(assets.version)), []);
  const h = Math.round((width * design.height) / design.width);
  useEffect(() => {
    const c = ref.current!, dpr = window.devicePixelRatio || 1;
    c.width = Math.round(width * dpr);
    c.height = Math.round(h * dpr);
    const g = c.getContext('2d')!;
    // Downscale in halving steps so small sizes don't alias.
    let src: HTMLCanvasElement = renderDesign(design);
    while (src.width / 2 > c.width) {
      const half = document.createElement('canvas');
      half.width = Math.round(src.width / 2);
      half.height = Math.round(src.height / 2);
      const hg = half.getContext('2d')!;
      hg.imageSmoothingQuality = 'high';
      hg.drawImage(src, 0, 0, half.width, half.height);
      src = half;
    }
    g.imageSmoothingQuality = 'high';
    g.drawImage(src, 0, 0, c.width, c.height);
  }, [design, width, h, v]);
  return <canvas ref={ref} style={{ width, height: h }} className="thumb-canvas" />;
}

export function PreviewMode() {
  const project = useEditor((s) => s.project);
  const [size, setSize] = useState<string>('all');
  const [light, setLight] = useState(false);
  const sizes = size === 'all' ? SIZES : SIZES.filter((s) => s.id === size);

  return (
    <div className={`preview-mode ${light ? 'feed-light' : 'feed-dark'}`}>
      <div className="preview-bar">
        <strong>Feed preview</strong>
        <select value={size} onChange={(e) => setSize(e.target.value)} aria-label="Preview size">
          <option value="all">All sizes</option>
          {SIZES.map((s) => <option key={s.id} value={s.id}>{s.label} (~{s.w}px)</option>)}
        </select>
        <label className="check"><input type="checkbox" checked={light} onChange={(e) => setLight(e.target.checked)} /> Light feed</label>
        <span className="muted">Approximate on-screen widths. The time badge shows what it covers.</span>
        <span className="spacer" />
        <button className="btn" onClick={() => editor.setUI({ mode: 'edit' })}>Back to editor</button>
      </div>
      <div className="preview-grid" style={{ gridTemplateColumns: `repeat(${project.designs.length}, max-content)` }}>
        {project.designs.map((d) => (
          <div key={d.id} className="preview-col">
            <div className="preview-col-head">
              <strong>{d.name}</strong>
              <button className="btn xs" onClick={() => { editor.setActive(d.id); editor.setUI({ mode: 'edit' }); }}>Edit</button>
            </div>
            {sizes.map((s) => (
              <figure key={s.id} className="feed-card" style={{ width: s.meta ? s.w : s.w + 220 }}>
                <figcaption className="muted">{s.label} · {s.w}px</figcaption>
                <div className={s.meta ? 'card-v' : 'card-h'}>
                  <div className="thumb-wrap">
                    <Thumb design={d} width={s.w} />
                    <span className="badge">12:34</span>
                  </div>
                  <div className="meta">
                    {s.meta && <span className="avatar" />}
                    <div>
                      <div className="title-line">{project.name || 'Video title'} — the video title goes here</div>
                      <div className="sub-line">Channel name · 12K views · 2 days ago</div>
                    </div>
                  </div>
                </div>
              </figure>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
