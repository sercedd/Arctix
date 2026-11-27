// End-to-end check for the mask refine brush (no GPU needed).
//   npm run dev   then   node apps/image/e2e/brush.mjs   (also part of `npm run e2e`)
import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arctix-brush-'));
const URL_ = process.env.URL ?? 'http://localhost:5173/';
const BROWSER = process.env.BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const errors = [];
const log = (...a) => console.log(...a);
const check = (cond, msg) => { log(cond ? 'PASS' : 'FAIL', msg); if (!cond) process.exitCode = 1; };
log('artifacts:', tmp);

const browser = await chromium.launch({ executablePath: BROWSER });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
await ctx.addInitScript(() => { window.showSaveFilePicker = undefined; });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
page.on('dialog', (d) => d.accept());
await page.goto(URL_);
await page.waitForTimeout(1000);

const exportPng = async (name) => {
  await page.keyboard.press('Control+e');
  await page.selectOption('.modal .form label:has-text("Format") select', 'image/png');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('.modal .btn.primary')]);
  await dl.saveAs(path.join(tmp, name));
};
const sample = (name, pts) => page.evaluate(async ({ b64, pts }) => {
  const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
  const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  return pts.map(([x, y]) => [...g.getImageData(x, y, 1, 1).data.slice(0, 3)]);
}, { b64: fs.readFileSync(path.join(tmp, name)).toString('base64'), pts });
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const blur = () => page.evaluate(() => document.activeElement?.blur());

// photo.jpg (1200×900) is fitted at 0.72 and centred. Points in document pixels:
const P = { stroke: [290, 110], body: [640, 504] };
await page.setInputFiles('input[type=file]', path.join(here, 'photo.jpg'));
await page.waitForTimeout(500);
await exportPng('before.png');
const pts = Object.values(P);
const before = await sample('before.png', pts);

// Screen position of a document point.
const box = await page.locator('.viewport canvas').boundingBox();
const zoom = parseInt(await page.textContent('.btn.zoom')) / 100;
const screen = (x, y) => [box.x + (box.width - 1280 * zoom) / 2 + x * zoom, box.y + (box.height - 720 * zoom) / 2 + y * zoom];
const stroke = async () => {
  const [x0, y] = screen(240, 110), [x1] = screen(340, 110);
  await page.mouse.move(x0, y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(x0 + ((x1 - x0) * i) / 10, y);
  await page.mouse.up();
  await page.waitForTimeout(400); // the stroke is committed asynchronously (PNG encode)
};

await blur();
await page.keyboard.press('b');
check(await page.getAttribute('button[aria-label="Mask brush"]', 'aria-pressed') === 'true', 'B selects the mask brush');
await page.locator('.brush-controls .row:has-text("Size") input[type=number]').fill('60');
await page.locator('.brush-controls .row:has-text("Hardness") input[type=number]').fill('80');
await blur();
await stroke();
await page.screenshot({ path: path.join(tmp, 'overlay.png') });
await exportPng('erased.png');
const erased = await sample('erased.png', pts);
check(dist(before[0], erased[0]) > 40, `erase stroke removes pixels under it (${before[0]} -> ${erased[0]})`);
check(dist(before[1], erased[1]) < 4, 'pixels away from the stroke are untouched');
check(await page.isChecked('label:has-text("Background removed") input'), 'painting created an enabled mask on a layer that had none');

await blur();
await page.keyboard.press('Control+z');
await page.waitForTimeout(200);
await exportPng('undone.png');
check(dist((await sample('undone.png', pts))[0], before[0]) < 4, 'one undo reverts the whole stroke');
await page.keyboard.press('Control+Shift+z');
await page.waitForTimeout(200);
await exportPng('redone.png');
check(dist((await sample('redone.png', pts))[0], erased[0]) < 4, 'redo re-applies it');

await blur();
await page.keyboard.press('x');
check((await page.textContent('.brush-mode [aria-checked="true"]')) === 'Restore', 'X switches to Restore');
await stroke();
await exportPng('restored.png');
check(dist((await sample('restored.png', pts))[0], before[0]) < 6, 'a Restore stroke brings the pixels back');

// Erase again and make sure the edit survives save and reopen.
await page.keyboard.press('x');
await stroke();
await exportPng('final.png');
const final = await sample('final.png', pts);
const [save] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
await save.saveAs(path.join(tmp, 'brush.arctix'));
await page.reload();
await page.waitForTimeout(800);
await page.setInputFiles('input[type=file]', path.join(tmp, 'brush.arctix'));
await page.waitForTimeout(800);
await exportPng('reopened.png');
check(dist((await sample('reopened.png', pts))[0], final[0]) < 4, 'brushed mask survives save and reopen');

check(errors.length === 0, `console errors: ${JSON.stringify(errors)}`);
await browser.close();
