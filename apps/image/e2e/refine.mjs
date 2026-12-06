// End-to-end check for cut-out refinement: feather, shift edge, edge detail, decontaminate (no GPU needed).
//   npm run dev   then   node apps/image/e2e/refine.mjs   (also part of `npm run e2e`)
import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arctix-refine-'));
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
const field = (label) => page.locator(`.brush-controls .row:has-text("${label}") input[type=number]`);
const setField = async (label, v) => { await field(label).fill(String(v)); await blur(); await page.waitForTimeout(300); };

// photo.jpg (1200×900) is fitted at 0.72 and centred. A hard 60 px erase stroke along y = 110 (doc px)
// removes the band y ≈ 80–140. Sample points in document pixels:
const P = { inside: [290, 132], outside: [290, 148], edge: [290, 142], body: [640, 504] };
const pts = Object.values(P);
await page.setInputFiles('input[type=file]', path.join(here, 'photo.jpg'));
await page.waitForTimeout(500);
await exportPng('before.png');
const before = await sample('before.png', pts);

const box = await page.locator('.viewport canvas').boundingBox();
const zoom = parseInt(await page.textContent('.btn.zoom')) / 100;
const screen = (x, y) => [box.x + (box.width - 1280 * zoom) / 2 + x * zoom, box.y + (box.height - 720 * zoom) / 2 + y * zoom];
await blur();
await page.keyboard.press('b');
await page.locator('.brush-controls .row:has-text("Size") input[type=number]').fill('60');
await page.locator('.brush-controls .row:has-text("Hardness") input[type=number]').fill('100');
await blur();
const [x0, y] = screen(200, 110), [x1] = screen(380, 110);
await page.mouse.move(x0, y);
await page.mouse.down();
for (let i = 1; i <= 12; i++) await page.mouse.move(x0 + ((x1 - x0) * i) / 12, y);
await page.mouse.up();
await page.waitForTimeout(500);
await page.keyboard.press('b'); // back to the move tool; the refine controls stay
await exportPng('hard.png');
const hard = await sample('hard.png', pts);
check(dist(hard[0], before[0]) > 40 && dist(hard[1], before[1]) < 4, 'hard stroke: inside erased, outside kept');
check(await field('Feather').count() === 1, 'refine controls are shown for a masked layer');

await setField('Shift edge', 15);
await exportPng('grow.png');
check(dist((await sample('grow.png', pts))[0], before[0]) < 8, 'Shift edge +15 grows the cut-out back over the inner edge of the hole');
await setField('Shift edge', -15);
await exportPng('shrink.png');
check(dist((await sample('shrink.png', pts))[1], before[1]) > 40, 'Shift edge −15 shrinks it past the outer edge');
await setField('Shift edge', 0);

await setField('Feather', 20);
await exportPng('feather.png');
const f = await sample('feather.png', pts);
check(dist(f[2], hard[2]) > 4 && dist(f[2], hard[0]) > 4, `Feather softens the edge (${hard[2]} -> ${f[2]})`);
check(dist(f[3], before[3]) < 4, 'feathering leaves the interior untouched');

const t0 = Date.now();
await setField('Edge detail', 12);
await page.locator('label:has-text("Decontaminate") input').check();
await page.waitForTimeout(300);
log(`edge detail + decontaminate re-render: ~${Date.now() - t0 - 600} ms`);
await exportPng('detail.png');
check(dist((await sample('detail.png', pts))[3], before[3]) < 6, 'edge detail + decontaminate keep the interior');

// One undo step per slider: undoing the decontaminate toggle and edge detail restores the feathered render.
await page.keyboard.press('Control+z');
await page.keyboard.press('Control+z');
await page.waitForTimeout(300);
await exportPng('undo.png');
check(dist((await sample('undo.png', pts))[2], f[2]) < 4, 'two undos return to the feathered result');
await page.keyboard.press('Control+Shift+z');
await page.keyboard.press('Control+Shift+z');
await page.waitForTimeout(300);
await exportPng('final.png');
const final = await sample('final.png', pts);

const [save] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
await save.saveAs(path.join(tmp, 'refine.arctix'));
await page.reload();
await page.waitForTimeout(800);
await page.setInputFiles('input[type=file]', path.join(tmp, 'refine.arctix'));
await page.waitForTimeout(1000);
await exportPng('reopened.png');
const re = await sample('reopened.png', pts);
check(re.every((c, i) => dist(c, final[i]) < 4), 'refinement survives save and reopen');

check(errors.length === 0, `console errors: ${JSON.stringify(errors)}`);
await browser.close();
