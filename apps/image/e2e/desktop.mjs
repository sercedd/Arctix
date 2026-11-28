// Drives the built desktop app (not the browser build) over WebView2's DevTools protocol.
//   npm run desktop:build   then   node apps/image/e2e/desktop.mjs
// Set SEED_MODELS=1 to copy apps/image/public/models into the app's model cache first, which
// tests background removal without the GitHub models release.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const exe = path.resolve(here, '../src-tauri/target/release/arctix-image.exe');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arctix-desktop-'));
const cache = path.join(process.env.LOCALAPPDATA ?? '', 'com.arctix.image', 'models');
const log = (...a) => console.log(...a);
const check = (cond, msg) => { log(cond ? 'PASS' : 'FAIL', msg); if (!cond) process.exitCode = 1; };
log('artifacts:', tmp);

if (process.env.SEED_MODELS) {
  fs.cpSync(path.resolve(here, '../public/models'), cache, { recursive: true });
  log('seeded model cache:', cache);
}

const app = spawn(exe, [], { env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9333' }, stdio: 'ignore' });
let browser;
try {
  for (let i = 0; i < 40 && !browser; i++) {
    await new Promise((r) => setTimeout(r, 500));
    browser = await chromium.connectOverCDP('http://127.0.0.1:9333').catch(() => null);
  }
  check(!!browser, 'desktop app started and exposed its WebView');
  const page = browser.contexts()[0].pages()[0];
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.waitForSelector('.viewport canvas', { timeout: 15000 });
  await page.waitForTimeout(800);
  if (await page.$('.banner .btn:has-text("Discard")')) await page.click('.banner .btn:has-text("Discard")');

  const env = await page.evaluate(() => ({
    url: location.href, title: document.title, isolated: crossOriginIsolated,
    tauri: '__TAURI_INTERNALS__' in window, gpu: 'gpu' in navigator,
  }));
  log('environment:', JSON.stringify(env));
  check(env.tauri && env.title === 'Arctix Image', 'runs as the Tauri desktop app');
  check(env.isolated, 'cross-origin isolated (COOP/COEP headers from tauri.conf.json)');
  await page.screenshot({ path: path.join(tmp, 'desktop.png') });

  const probe = await page.evaluate(async () => {
    const base = window.__TAURI_INTERNALS__.convertFileSrc('', 'arctix-model');
    const r = await fetch(`${base}birefnet-lite-1024/config.json`);
    return { base, status: r.status, type: r.headers.get('content-type'), body: (await r.text()).slice(0, 160) };
  });
  log('model protocol:', JSON.stringify(probe));
  check(probe.status === 200 ? probe.type.includes('json') : /download/i.test(probe.body),
    probe.status === 200 ? 'model protocol serves verified files' : 'model protocol reports download errors readably');

  if (probe.status === 200) {
    await page.setInputFiles('input[type=file]', path.join(here, 'photo.jpg'));
    await page.waitForTimeout(500);
    await page.click('.cutout-btn');
    const t0 = Date.now();
    await page.waitForFunction(() => /Background removed in|failed/.test(document.querySelector('.toasts')?.textContent ?? '')
      || document.querySelector('.error-box'), null, { timeout: 300000 });
    const result = (await page.textContent('.toasts')) || (await page.textContent('.error-box'));
    log(`result after ${((Date.now() - t0) / 1000).toFixed(1)} s:`, result.trim());
    check(/Background removed in/.test(result), 'background removal works in the desktop app');
    await page.screenshot({ path: path.join(tmp, 'desktop-cutout.png') });
  }
  check(errors.length === 0, `page errors: ${JSON.stringify(errors)}`);
} finally {
  await browser?.close().catch(() => {});
  app.kill();
}
