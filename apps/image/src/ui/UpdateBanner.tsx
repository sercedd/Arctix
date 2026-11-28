import { useEffect, useState } from 'react';
import type { Update } from '@tauri-apps/plugin-updater';
import { isDesktop } from '../desktop';
import { flushAutosave } from '../io';
import { toast } from './controls';

/**
 * Desktop only: checks GitHub Releases for a newer build on launch, downloads it in the background,
 * then offers a restart. Unsaved work goes to autosave first and is offered for recovery after.
 */
export function UpdateBanner() {
  const [update, setUpdate] = useState<Update | null>(null);
  const [phase, setPhase] = useState<'ready' | 'installing' | 'dismissed'>('ready');

  useEffect(() => {
    if (!isDesktop) return;
    let live = true;
    (async () => {
      const { check } = await import('@tauri-apps/plugin-updater');
      const u = await check();
      if (!u) return;
      await u.download();
      if (live) setUpdate(u);
    })().catch((e) => console.warn('Update check failed', e));
    return () => { live = false; };
  }, []);

  if (!update || phase === 'dismissed') return null;
  const restart = async () => {
    setPhase('installing');
    try {
      await flushAutosave();
      await update.install();
      const { relaunch } = await import('@tauri-apps/plugin-process');
      await relaunch();
    } catch (e) {
      setPhase('ready');
      toast(`Update failed: ${(e as Error).message ?? e}`, 'error');
    }
  };
  return (
    <div className="banner update-banner" role="status">
      Arctix Image {update.version} is ready to install.
      <button className="btn primary sm" disabled={phase === 'installing'} onClick={restart}>
        {phase === 'installing' ? 'Installing…' : 'Restart to update'}
      </button>
      <button className="btn sm" onClick={() => setPhase('dismissed')}>Later</button>
    </div>
  );
}
