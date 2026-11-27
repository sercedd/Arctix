// End-to-end check for background removal (needs WebGPU and the models from `npm run models`).
//   npm run dev   then   npm run e2e:bg
import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arctix-bg-'));
const URL_ = process.env.URL ?? 'http://localhost:5173/';
const BROWSER = process.env.BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const errors = [];
const log = (...a) => console.log(...a);
const check = (cond, msg) => { log(cond ? 'PASS' : 'FAIL', msg); if (!cond) process.exitCode = 1; };
log('artifacts:', tmp);

const ctx = await chromium.launchPersistentContext(path.join(os.tmpdir(), 'arctix-e2e-profile'), {
  executablePath: BROWSER, viewport: { width: 1440, height: 900 }, acceptDownloads: true,
  args: (process.env.BROWSER_ARGS ?? '').split(' ').filter(Boolean),
});
await ctx.addInitScript(() => { window.showSaveFilePicker = undefined; });
const page = ctx.pages()[0] ?? await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); if (m.type() === 'warning') log('  [warn]', m.text().slice(0, 200)); });
page.on('pageerror', (e) => errors.push(String(e)));
page.on('dialog', (d) => d.accept());

await page.goto(URL_);
await page.waitForTimeout(1000);
if (await page.$('.banner')) await page.click('.banner .btn:has-text("Discard")');
const env = await page.evaluate(async () => ({
  isolated: crossOriginIsolated, threads: navigator.hardwareConcurrency,
  gpu: !!navigator.gpu && !!(await navigator.gpu.requestAdapter().catch(() => null)),
}));
log('environment:', JSON.stringify(env));
check(env.isolated, 'page is cross-origin isolated (multi-threaded WASM available)');

const exportPng = async (name) => {
  await page.keyboard.press('Control+e');
  await page.selectOption('.modal .form label:has-text("Format") select', 'image/png');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('.modal .btn.primary')]);
  await dl.saveAs(path.join(tmp, name));
};

// Samples RGB at document points from an exported PNG.
const sample = (name, pts) => page.evaluate(async ({ b64, pts }) => {
  const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
  const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  return pts.map(([x, y]) => [...g.getImageData(x, y, 1, 1).data.slice(0, 3)]);
}, { b64: fs.readFileSync(path.join(tmp, name)).toString('base64'), pts });
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
// photo.jpg (1200×900) is fitted at 0.72 and centred, so photo (x, y) -> doc (640 + (x-600)*0.72, 360 + (y-450)*0.72).
const P = { bg: [280, 108], bg2: [1000, 140], body: [640, 504], face: [640, 239] };

await page.setInputFiles('input[type=file]', path.join(here, 'photo.jpg'));
await page.waitForTimeout(500);
await exportPng('before.png');

const t0 = Date.now();
await page.click('.cutout-btn');
let last = '';
while (true) {
  const toast = await page.textContent('.toasts');
  const err = await page.$('.error-box');
  if (/Background removed in/.test(toast)) { log('result:', toast.trim()); break; }
  if (err) { check(false, `removal error: ${await err.textContent()}`); break; }
  const status = await page.textContent('.cutout-btn');
  if (status.replace(/\d+ s$/, '') !== last) { log(`  ${((Date.now() - t0) / 1000).toFixed(0)}s`, status); last = status.replace(/\d+ s$/, ''); }
  if (Date.now() - t0 > 5 * 60_000) { check(false, 'background removal finished within 5 minutes'); break; }
  await page.waitForTimeout(500);
}
log(`total wall time ${((Date.now() - t0) / 1000).toFixed(1)} s`);
check(await page.isChecked('label:has-text("Background removed") input'), 'image layer now has an enabled mask');
await exportPng('after.png');
const pts = Object.values(P);
const [before, after] = [await sample('before.png', pts), await sample('after.png', pts)];
log('before', JSON.stringify(before), 'after', JSON.stringify(after));
check(dist(before[0], after[0]) > 40 && dist(before[1], after[1]) > 40, 'photo background is gone (template shows through)');
check(dist(before[2], after[2]) < 12 && dist(before[3], after[3]) < 12, 'subject (body and face) is kept');

// Toggle the mask off and back via undo.
await page.click('label:has-text("Background removed") input');
await exportPng('mask-off.png');
const off = await sample('mask-off.png', pts);
check(off.every((c, i) => dist(c, before[i]) < 6), 'turning the mask off restores the original pixels');
await page.evaluate(() => document.activeElement.blur());
await page.keyboard.press('Control+z');
check(await page.isChecked('label:has-text("Background removed") input'), 'undo re-enables the mask');

// Save, reload, reopen: the mask must survive the project file.
const [save] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
await save.saveAs(path.join(tmp, 'cutout.arctix'));
await page.reload();
await page.waitForTimeout(800);
await page.setInputFiles('input[type=file]', path.join(tmp, 'cutout.arctix'));
await page.waitForTimeout(800);
await exportPng('reopened.png');
const reopened = await sample('reopened.png', pts);
check(reopened.every((c, i) => dist(c, after[i]) < 6), 'mask survives save and reopen');

// Refine the AI mask by hand: a Restore stroke over removed background brings it back.
await page.locator('.layer .name', { hasText: /^photo$/ }).click(); // reopening clears the selection
await page.evaluate(() => document.activeElement?.blur());
await page.keyboard.press('b');
await page.click('.brush-mode button:has-text("Restore")');
const box = await page.locator('.viewport canvas').boundingBox();
const zoom = parseInt(await page.textContent('.btn.zoom')) / 100;
const screen = (x, y) => [box.x + (box.width - 1280 * zoom) / 2 + x * zoom, box.y + (box.height - 720 * zoom) / 2 + y * zoom];
const [sx, sy] = screen(P.bg[0] - 40, P.bg[1]);
await page.mouse.move(sx, sy);
await page.mouse.down();
for (let i = 1; i <= 8; i++) await page.mouse.move(sx + i * 10 * zoom, sy);
await page.mouse.up();
await page.waitForTimeout(500);
await exportPng('refined.png');
const refined = await sample('refined.png', pts);
check(dist(refined[0], before[0]) < 8 && dist(refined[1], after[1]) < 6, 'Restore brush on the AI mask brings back only the painted area');

check(errors.length === 0, `console errors: ${JSON.stringify(errors)}`);
await ctx.close();
