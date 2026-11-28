import { convertFileSrc, isTauri } from '@tauri-apps/api/core';

/** True inside the Tauri desktop app, false in a browser. */
export const isDesktop = isTauri();

/**
 * Where the background-removal model is served from. The web build serves it from `/models/`;
 * the desktop app serves it through its `arctix-model` protocol, which downloads and verifies
 * the files on first use (see src-tauri/src/models.rs).
 */
export const modelBase = isDesktop ? convertFileSrc('', 'arctix-model') : `${import.meta.env.BASE_URL}models/`;

export async function appVersion(): Promise<string> {
  if (!isDesktop) return `${__APP_VERSION__} (web)`;
  const { getVersion } = await import('@tauri-apps/api/app');
  return getVersion();
}
